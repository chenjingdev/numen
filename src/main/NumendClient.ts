import { randomBytes, randomUUID } from 'node:crypto'
import { createConnection, type Socket } from 'node:net'
import { utilityProcess, type UtilityProcess } from 'electron'
import type {
  AgentActivity,
  StreamCursor,
  TerminalDataEvent,
  TerminalResetEvent,
} from '../shared/contracts'
import {
  NUMEND_PROTOCOL_VERSION,
  isNumendEvent,
  isNumendResponse,
  type NumendMethod,
  type NumendMethodParams,
  type NumendMethodResults,
  type NumendRequest,
  type RuntimeHelloResult,
  type TerminalReplayResult,
} from '../shared/runtimeProtocol'
import { JsonLinePeer } from '../runtime/JsonLinePeer'

interface NumendClientOptions {
  socketPath: string
  hookSocketPath: string
  activityStatePath: string
  daemonEntry: string
  onOutput: (event: TerminalDataEvent) => void
  onActivity: (event: AgentActivity) => void
  onReset: (event: TerminalResetEvent) => void
}

interface PendingRequest {
  resolve: (value: any) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
}

export class NumendClient {
  private peer: JsonLinePeer | null = null
  private child: UtilityProcess | null = null
  private connecting: Promise<void> | null = null
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private readonly pending = new Map<string, PendingRequest>()
  private readonly cursors = new Map<string, StreamCursor>()
  private runtimeId: string | null = null
  private stopping = false
  private readonly controlToken = randomBytes(32).toString('hex')

  constructor(private readonly options: NumendClientOptions) {}

  async start(): Promise<void> {
    this.stopping = false
    await this.ensureConnected()
  }

  async request<M extends NumendMethod>(
    method: M,
    params: NumendMethodParams[M],
  ): Promise<NumendMethodResults[M]> {
    await this.ensureConnected()
    const result = await this.sendRequest(method, params) as NumendMethodResults[M]
    if (method === 'terminal.attach') {
      const attach = result as NumendMethodResults['terminal.attach']
      this.rememberCursor(attach.session.id, attach.baseline.cursor)
    } else if (method === 'terminal.detach') {
      this.cursors.delete((params as NumendMethodParams['terminal.detach']).sessionId)
    } else if (method === 'terminal.replay') {
      this.observeReplay(result as TerminalReplayResult)
    }
    return result
  }

  async stop(): Promise<void> {
    if (this.stopping) return
    this.stopping = true
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer)
    this.reconnectTimer = null
    if (this.peer) {
      await Promise.race([
        this.sendRequest('runtime.shutdown', {}).catch(() => undefined),
        new Promise((resolve) => setTimeout(resolve, 450)),
      ])
    }
    this.closePeer(new Error('Numend client stopped'))
    if (this.child) {
      this.child.kill()
      this.child = null
    }
  }

  private async ensureConnected(): Promise<void> {
    if (this.peer && !this.peer.socket.destroyed) return
    if (this.stopping) throw new Error('Numend is stopping')
    if (!this.connecting) {
      this.connecting = this.connectOrLaunch().finally(() => { this.connecting = null })
    }
    await this.connecting
  }

  private async connectOrLaunch(): Promise<void> {
    let connected = await this.tryConnect(180)
    if (!connected) {
      this.launchChild()
      const deadline = Date.now() + 5000
      while (!connected && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 60))
        connected = await this.tryConnect(250)
      }
    }
    if (!connected) throw new Error('Numend did not start within 5 seconds')

    const previousRuntimeId = this.runtimeId
    const hello = await this.sendRequest('runtime.hello', {
      supportedVersions: [NUMEND_PROTOCOL_VERSION],
    }) as RuntimeHelloResult
    this.runtimeId = hello.runtimeId

    if (previousRuntimeId && previousRuntimeId !== hello.runtimeId) {
      const sessionIds = [...this.cursors.keys()]
      this.cursors.clear()
      if (sessionIds.length > 0) this.options.onReset({ sessionIds, reason: 'runtime-restarted' })
    } else if (previousRuntimeId === hello.runtimeId && this.cursors.size > 0) {
      // A snapshot can legitimately be several MiB. Keep reconnect responses
      // per-session so aggregate recovery can never exceed one logical frame.
      for (const [sessionId, cursor] of this.cursors) {
        const replay = await this.sendRequest('terminal.replay', {
          cursors: [{ sessionId, cursor }],
        }) as TerminalReplayResult
        this.observeReplay(replay)
      }
    }
  }

  private launchChild(): void {
    if (this.child || this.stopping) return
    const child = utilityProcess.fork(
      this.options.daemonEntry,
      [
        '--socket', this.options.socketPath,
        '--hook-socket', this.options.hookSocketPath,
        '--activity-state', this.options.activityStatePath,
      ],
      {
        env: {
          ...process.env,
          NUMEND_CONTROL_TOKEN: this.controlToken,
          NUMEN_HOOK_SOCKET: this.options.hookSocketPath,
        },
        stdio: 'inherit',
        serviceName: 'Numend Runtime',
        allowLoadingUnsignedLibraries: true,
      },
    )
    this.child = child
    child.on('exit', () => {
      if (this.child === child) this.child = null
      if (!this.stopping) this.scheduleReconnect()
    })
  }

  private async tryConnect(timeoutMs: number): Promise<boolean> {
    if (this.peer && !this.peer.socket.destroyed) return true
    const socket = await connectSocket(this.options.socketPath, timeoutMs)
    if (!socket) return false
    socket.setNoDelay(true)
    let peer: JsonLinePeer
    peer = new JsonLinePeer(
      socket,
      (frame) => this.handleFrame(frame),
      () => {
        if (this.peer === peer) {
          this.peer = null
          this.rejectPending(new Error('Numend connection closed'))
          if (!this.stopping) this.scheduleReconnect()
        }
      },
    )
    this.peer = peer
    return true
  }

  private sendRequest<M extends NumendMethod>(
    method: M,
    params: NumendMethodParams[M],
  ): Promise<NumendMethodResults[M]> {
    const peer = this.peer
    if (!peer) return Promise.reject(new Error('Numend is not connected'))
    const id = randomUUID()
    const request: NumendRequest = {
      v: NUMEND_PROTOCOL_VERSION,
      t: 'req',
      id,
      auth: this.controlToken,
      method,
      params,
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`Numend request timed out: ${method}`))
      }, 5000)
      this.pending.set(id, { resolve, reject, timer })
      try {
        if (!peer.send(request)) throw new Error('Numend connection is not writable')
      } catch (error) {
        clearTimeout(timer)
        this.pending.delete(id)
        reject(error instanceof Error ? error : new Error(String(error)))
      }
    })
  }

  private handleFrame(frame: unknown): void {
    if (isNumendResponse(frame)) {
      const pending = this.pending.get(frame.id)
      if (!pending) return
      clearTimeout(pending.timer)
      this.pending.delete(frame.id)
      if (frame.ok) pending.resolve(frame.result)
      else pending.reject(new Error(`${frame.error.code}: ${frame.error.message}`))
      return
    }
    if (!isNumendEvent(frame)) return
    if (frame.event === 'terminal.output') this.observeOutput(frame.payload as TerminalDataEvent)
    else this.options.onActivity(frame.payload as AgentActivity)
  }

  private observeOutput(event: TerminalDataEvent): void {
    if (!isTerminalDataEvent(event)) return
    const previous = this.cursors.get(event.sessionId)
    if (previous?.streamId === event.streamId && event.seq <= previous.seq) return
    if (previous && previous.streamId !== event.streamId) {
      this.options.onReset({ sessionIds: [event.sessionId], reason: 'stream-changed' })
    } else if (previous && event.seq !== previous.seq + 1) {
      this.options.onReset({ sessionIds: [event.sessionId], reason: 'sequence-gap' })
    }
    this.cursors.set(event.sessionId, { streamId: event.streamId, seq: event.seq })
    this.options.onOutput(event)
  }

  private observeReplay(result: TerminalReplayResult): void {
    for (const { sessionId, baseline } of result.baselines) {
      if (baseline.kind === 'snapshot') {
        this.rememberCursor(sessionId, baseline.cursor)
        this.options.onReset({ sessionIds: [sessionId], reason: 'replay-evicted' })
        continue
      }
      for (const event of baseline.events) this.observeOutput(event)
      this.rememberCursor(sessionId, baseline.cursor)
    }
  }

  private rememberCursor(sessionId: string, cursor: StreamCursor): void {
    const previous = this.cursors.get(sessionId)
    if (!previous || previous.streamId !== cursor.streamId || cursor.seq > previous.seq) {
      this.cursors.set(sessionId, cursor)
    }
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer || this.stopping) return
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null
      void this.ensureConnected().catch((error) => {
        console.error('[numend] reconnect failed', error)
        this.scheduleReconnect()
      })
    }, 250)
  }

  private closePeer(reason: Error): void {
    const peer = this.peer
    this.peer = null
    if (peer) peer.close()
    this.rejectPending(reason)
  }

  private rejectPending(reason: Error): void {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer)
      pending.reject(reason)
    }
    this.pending.clear()
  }
}

async function connectSocket(path: string, timeoutMs: number): Promise<Socket | null> {
  return new Promise((resolve) => {
    const socket = createConnection(path)
    let settled = false
    const finish = (value: Socket | null) => {
      if (settled) return
      settled = true
      socket.removeAllListeners('connect')
      socket.removeAllListeners('error')
      socket.removeAllListeners('timeout')
      if (!value) socket.destroy()
      resolve(value)
    }
    socket.once('connect', () => finish(socket))
    socket.once('error', () => finish(null))
    socket.setTimeout(timeoutMs, () => finish(null))
  })
}

function isTerminalDataEvent(value: unknown): value is TerminalDataEvent {
  if (!value || typeof value !== 'object') return false
  const event = value as Partial<TerminalDataEvent>
  return typeof event.sessionId === 'string'
    && typeof event.streamId === 'string'
    && typeof event.seq === 'number'
    && Number.isSafeInteger(event.seq)
    && event.seq > 0
    && typeof event.data === 'string'
}
