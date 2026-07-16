import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import type { SerializeAddon as SerializeAddonType } from '@xterm/addon-serialize'
import type { Terminal as HeadlessTerminal } from '@xterm/headless'
import type {
  StreamCursor,
  TerminalBaseline,
  TerminalDataEvent,
  TerminalGeometry,
} from '../shared/contracts'
import { NUMEND_MAX_MESSAGE_BYTES } from '../shared/runtimeProtocol'
import { ReplayBuffer } from './ReplayBuffer'

const OUTPUT_BATCH_MS = 16
const MAX_BATCH_CHARS = 256_000
const SNAPSHOT_SCROLLBACK = 1000
const MAX_SNAPSHOT_JSON_BYTES = Math.floor(NUMEND_MAX_MESSAGE_BYTES / 2)
const require = createRequire(import.meta.url)
const { SerializeAddon } = require('@xterm/addon-serialize') as typeof import('@xterm/addon-serialize')
const { Terminal } = require('@xterm/headless') as typeof import('@xterm/headless')

export class TerminalStream {
  readonly streamId = randomUUID()
  private readonly terminal: HeadlessTerminal
  private readonly serializer: SerializeAddonType = new SerializeAddon()
  private readonly replay = new ReplayBuffer()
  private seq = 0
  private batch = ''
  private batchTimer: ReturnType<typeof setTimeout> | null = null
  private disposed = false

  constructor(
    private geometry: TerminalGeometry,
    private readonly sessionId: string,
    private readonly publish: (event: TerminalDataEvent) => void,
  ) {
    this.terminal = new Terminal({
      allowProposedApi: true,
      cols: geometry.cols,
      rows: geometry.rows,
      scrollback: SNAPSHOT_SCROLLBACK,
      convertEol: false,
    })
    this.terminal.loadAddon(this.serializer)
  }

  ingest(data: string): void {
    if (this.disposed || !data) return
    if (data.length >= MAX_BATCH_CHARS) {
      this.flush()
      this.apply(data)
      return
    }
    if (this.batch.length + data.length > MAX_BATCH_CHARS) this.flush()
    this.batch += data
    if (!this.batchTimer) this.batchTimer = setTimeout(() => this.flush(), OUTPUT_BATCH_MS)
  }

  resize(geometry: TerminalGeometry): void {
    if (this.disposed) return
    if (this.geometry.cols === geometry.cols && this.geometry.rows === geometry.rows) return
    this.geometry = geometry
    this.terminal.resize(geometry.cols, geometry.rows)
  }

  baseline(cursor?: StreamCursor): TerminalBaseline {
    if (cursor?.streamId === this.streamId) {
      const events = this.replay.replayAfter(cursor, this.seq)
      if (events) {
        return {
          kind: 'replay',
          cursor: this.cursor,
          events,
        }
      }
    }
    return {
      kind: 'snapshot',
      cursor: this.cursor,
      geometry: { ...this.geometry },
      data: this.serializeSnapshot(),
    }
  }

  dispose(): void {
    this.disposed = true
    if (this.batchTimer) clearTimeout(this.batchTimer)
    this.batchTimer = null
    this.batch = ''
    this.replay.clear()
    this.serializer.dispose()
    this.terminal.dispose()
  }

  get cursor(): StreamCursor {
    return { streamId: this.streamId, seq: this.seq }
  }

  private flush(): void {
    if (this.batchTimer) clearTimeout(this.batchTimer)
    this.batchTimer = null
    const data = this.batch
    this.batch = ''
    if (data) this.apply(data)
  }

  private apply(data: string): void {
    this.terminal.write(data, () => {
      if (this.disposed) return
      const event: TerminalDataEvent = {
        sessionId: this.sessionId,
        streamId: this.streamId,
        seq: ++this.seq,
        data,
      }
      this.replay.push(event)
      this.publish(event)
    })
  }

  private serializeSnapshot(): string {
    const full = this.serializer.serialize({
      scrollback: SNAPSHOT_SCROLLBACK,
      excludeAltBuffer: false,
      excludeModes: false,
    })
    if (snapshotFits(full)) return full

    const viewport = this.serializer.serialize({
      scrollback: 0,
      excludeAltBuffer: false,
      excludeModes: false,
    })
    if (snapshotFits(viewport)) return viewport

    // Pathological per-cell styling or combining marks can make even a visible
    // viewport enormous. Preserve bounded visible text and cursor position so
    // attach remains recoverable instead of failing the protocol wholesale.
    const buffer = this.terminal.buffer.active
    const lines: string[] = []
    for (let row = 0; row < this.geometry.rows; row += 1) {
      const line = buffer.getLine(buffer.viewportY + row)
      lines.push((line?.translateToString(true, 0, this.geometry.cols) ?? '').slice(0, this.geometry.cols * 4))
    }
    const cursorRow = Math.max(1, Math.min(this.geometry.rows, buffer.cursorY + 1))
    const cursorColumn = Math.max(1, Math.min(this.geometry.cols, buffer.cursorX + 1))
    return `\x1b[2J\x1b[H${lines.join('\r\n')}\x1b[${cursorRow};${cursorColumn}H`
  }
}

function snapshotFits(data: string): boolean {
  return Buffer.byteLength(JSON.stringify(data), 'utf8') <= MAX_SNAPSHOT_JSON_BYTES
}
