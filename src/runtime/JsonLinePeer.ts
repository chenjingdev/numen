import { randomUUID } from 'node:crypto'
import type { Socket } from 'node:net'
import {
  NUMEND_MAX_FRAME_BYTES,
  NUMEND_MAX_MESSAGE_BYTES,
} from '../shared/runtimeProtocol'

const CHUNK_BYTES = 192 * 1024
const MAX_CHUNKS = Math.ceil(NUMEND_MAX_MESSAGE_BYTES / CHUNK_BYTES)
const MAX_SOCKET_BACKLOG_BYTES = 24 * 1024 * 1024
const REASSEMBLY_TIMEOUT_MS = 5000
const MAX_CONCURRENT_ASSEMBLIES = 4

interface ChunkFrame {
  $numend: 'chunk-v1'
  id: string
  index: number
  total: number
  data: string
}

interface Assembly {
  chunks: Array<Buffer | undefined>
  received: number
  byteLength: number
  timer: ReturnType<typeof setTimeout>
}

/**
 * A bounded NDJSON peer. Logical messages may be fragmented into independently
 * bounded physical frames so a large terminal snapshot cannot break recovery.
 */
export class JsonLinePeer {
  private buffer: Buffer<ArrayBufferLike> = Buffer.alloc(0)
  private readonly assemblies = new Map<string, Assembly>()
  private reassemblyBytes = 0
  private closed = false

  constructor(
    readonly socket: Socket,
    private readonly onFrame: (frame: unknown) => void,
    private readonly onClose: () => void = () => undefined,
  ) {
    socket.on('data', (chunk: Buffer) => this.consume(chunk))
    socket.on('close', () => {
      if (this.closed) return
      this.closed = true
      this.clearAssemblies()
      this.onClose()
    })
    socket.on('error', () => {
      // Close is the single failure signal consumed by callers.
    })
  }

  send(frame: unknown): boolean {
    if (this.closed || this.socket.destroyed || !this.socket.writable) return false
    const serialized = JSON.stringify(frame)
    if (serialized === undefined) throw new Error('Numend frame is not serializable')
    const encoded = Buffer.from(serialized, 'utf8')
    if (encoded.length + 1 <= NUMEND_MAX_FRAME_BYTES) return this.writeLine(serialized)
    if (encoded.length > NUMEND_MAX_MESSAGE_BYTES) {
      throw new Error('Numend message exceeds the protocol limit')
    }

    const id = randomUUID()
    const total = Math.ceil(encoded.length / CHUNK_BYTES)
    for (let index = 0; index < total; index += 1) {
      const chunk: ChunkFrame = {
        $numend: 'chunk-v1',
        id,
        index,
        total,
        data: encoded.subarray(index * CHUNK_BYTES, (index + 1) * CHUNK_BYTES).toString('base64'),
      }
      if (!this.writeLine(JSON.stringify(chunk))) return false
    }
    return true
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    this.clearAssemblies()
    this.socket.destroy()
    this.onClose()
  }

  private writeLine(encoded: string): boolean {
    const byteLength = Buffer.byteLength(encoded, 'utf8') + 1
    if (byteLength > NUMEND_MAX_FRAME_BYTES) {
      throw new Error('Numend physical frame exceeds the protocol limit')
    }
    if (this.socket.writableLength + byteLength > MAX_SOCKET_BACKLOG_BYTES) {
      this.socket.destroy(new Error('Numend peer is too slow'))
      return false
    }
    this.socket.write(`${encoded}\n`)
    return true
  }

  private consume(chunk: Buffer): void {
    if (this.closed) return
    this.buffer = this.buffer.length === 0 ? chunk : Buffer.concat([this.buffer, chunk])
    if (this.buffer.length > NUMEND_MAX_FRAME_BYTES && this.buffer.indexOf(0x0a) === -1) {
      this.socket.destroy(new Error('Numend frame exceeds the protocol limit'))
      return
    }

    let newline = this.buffer.indexOf(0x0a)
    while (newline !== -1) {
      const line = this.buffer.subarray(0, newline)
      this.buffer = this.buffer.subarray(newline + 1)
      if (line.length > NUMEND_MAX_FRAME_BYTES) {
        this.socket.destroy(new Error('Numend frame exceeds the protocol limit'))
        return
      }
      if (line.length > 0 && !this.decodeLine(line)) return
      newline = this.buffer.indexOf(0x0a)
    }
  }

  private decodeLine(line: Buffer): boolean {
    try {
      const decoded = new TextDecoder('utf-8', { fatal: true }).decode(line)
      const frame: unknown = JSON.parse(decoded)
      if (isChunkFrame(frame)) this.consumeChunk(frame)
      else this.onFrame(frame)
      return true
    } catch {
      this.socket.destroy(new Error('Invalid Numend JSON frame'))
      return false
    }
  }

  private consumeChunk(frame: ChunkFrame): void {
    if (
      frame.id.length > 100
      || frame.total < 1
      || frame.total > MAX_CHUNKS
      || frame.index < 0
      || frame.index >= frame.total
      || !isBase64(frame.data)
    ) {
      throw new Error('Invalid Numend chunk frame')
    }

    let assembly = this.assemblies.get(frame.id)
    if (!assembly) {
      if (this.assemblies.size >= MAX_CONCURRENT_ASSEMBLIES) {
        throw new Error('Too many concurrent Numend chunk assemblies')
      }
      const timer = setTimeout(() => {
        this.socket.destroy(new Error('Numend chunk assembly timed out'))
      }, REASSEMBLY_TIMEOUT_MS)
      timer.unref?.()
      assembly = {
        chunks: new Array<Buffer | undefined>(frame.total),
        received: 0,
        byteLength: 0,
        timer,
      }
      this.assemblies.set(frame.id, assembly)
    }
    if (assembly.chunks.length !== frame.total || assembly.chunks[frame.index]) {
      throw new Error('Inconsistent Numend chunk frame')
    }

    const chunk = Buffer.from(frame.data, 'base64')
    if (chunk.length > CHUNK_BYTES) throw new Error('Numend chunk exceeds the physical chunk limit')
    assembly.chunks[frame.index] = chunk
    assembly.received += 1
    assembly.byteLength += chunk.length
    this.reassemblyBytes += chunk.length
    if (assembly.byteLength > NUMEND_MAX_MESSAGE_BYTES || this.reassemblyBytes > NUMEND_MAX_MESSAGE_BYTES) {
      throw new Error('Numend chunk assembly exceeds the protocol limit')
    }
    if (assembly.received !== frame.total) return

    clearTimeout(assembly.timer)
    this.assemblies.delete(frame.id)
    this.reassemblyBytes -= assembly.byteLength
    const payload = Buffer.concat(assembly.chunks as Buffer[], assembly.byteLength)
    const decoded = new TextDecoder('utf-8', { fatal: true }).decode(payload)
    this.onFrame(JSON.parse(decoded))
  }

  private clearAssemblies(): void {
    for (const assembly of this.assemblies.values()) clearTimeout(assembly.timer)
    this.assemblies.clear()
    this.reassemblyBytes = 0
  }
}

function isChunkFrame(value: unknown): value is ChunkFrame {
  if (!value || typeof value !== 'object') return false
  const frame = value as Partial<ChunkFrame>
  return frame.$numend === 'chunk-v1'
    && typeof frame.id === 'string'
    && Number.isSafeInteger(frame.index)
    && Number.isSafeInteger(frame.total)
    && typeof frame.data === 'string'
}

function isBase64(value: string): boolean {
  return value.length > 0
    && value.length % 4 === 0
    && /^[A-Za-z0-9+/]*={0,2}$/.test(value)
}
