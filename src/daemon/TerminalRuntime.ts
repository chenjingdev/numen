import type {
  AgentActivity,
  CreateTerminalOptions,
  StreamCursor,
  TerminalAttachResult,
  TerminalDataEvent,
  TerminalGeometry,
  TerminalSession,
} from '../shared/contracts'
import type { HookIngestParams, TerminalReplayResult } from '../shared/runtimeProtocol'
import { TerminalBroker } from '../main/TerminalBroker'
import { ActivityRegistry } from './ActivityRegistry'
import { TerminalStream } from './TerminalStream'

export class TerminalRuntime {
  private readonly streams = new Map<string, TerminalStream>()
  private readonly broker: TerminalBroker
  private readonly activity: ActivityRegistry

  constructor(
    activityStatePath: string,
    private readonly publishOutput: (event: TerminalDataEvent) => void,
    private readonly publishActivity: (event: AgentActivity) => void,
  ) {
    this.activity = new ActivityRegistry(activityStatePath)
    this.broker = new TerminalBroker((chunk) => this.streams.get(chunk.sessionId)?.ingest(chunk.data))
  }

  available(): boolean {
    return this.broker.available()
  }

  list(): TerminalSession[] {
    return this.broker.list().map((session) => ({
      ...session,
      status: session.status === 'exited' ? 'exited' : this.activity.statusFor(session.id) ?? session.status,
    }))
  }

  create(options: CreateTerminalOptions): TerminalSession {
    return this.broker.create(options)
  }

  attach(sessionId: string, geometry: TerminalGeometry, cursor?: StreamCursor): TerminalAttachResult {
    const safeGeometry = normalizeGeometry(geometry)
    const stream = this.ensureStream(sessionId, safeGeometry)
    stream.resize(safeGeometry)
    const session = this.broker.attach(sessionId)
    this.broker.resize(sessionId, safeGeometry.cols, safeGeometry.rows)
    return { session: this.withActivity(session), baseline: stream.baseline(cursor) }
  }

  replay(cursors: Array<{ sessionId: string; cursor: StreamCursor }>): TerminalReplayResult {
    return {
      baselines: cursors.flatMap(({ sessionId, cursor }) => {
        const stream = this.streams.get(sessionId)
        return stream ? [{ sessionId, baseline: stream.baseline(cursor) }] : []
      }),
    }
  }

  detach(sessionId: string): void {
    this.broker.detach(sessionId)
    this.streams.get(sessionId)?.dispose()
    this.streams.delete(sessionId)
  }

  write(sessionId: string, data: string): void {
    this.ensureStream(sessionId, { cols: 120, rows: 34 })
    this.broker.write(sessionId, data)
  }

  resize(sessionId: string, geometry: TerminalGeometry): void {
    const safe = normalizeGeometry(geometry)
    this.ensureStream(sessionId, safe).resize(safe)
    this.broker.resize(sessionId, safe.cols, safe.rows)
  }

  rename(sessionId: string, title: string): TerminalSession {
    return this.withActivity(this.broker.rename(sessionId, title))
  }

  kill(sessionId: string): void {
    this.broker.close(sessionId)
    this.streams.get(sessionId)?.dispose()
    this.streams.delete(sessionId)
    this.activity.remove(sessionId)
  }

  listActivity(): AgentActivity[] {
    return this.activity.list()
  }

  ingestActivity(input: HookIngestParams): AgentActivity | null {
    const sessionId = this.resolveHookSession(input)
    if (!sessionId) throw new Error('Hook could not be matched to a live Numen session')
    const event = this.activity.ingest(sessionId, input)
    if (event) this.publishActivity(event)
    return event
  }

  acknowledgeActivity(sessionId: string): AgentActivity | null {
    const event = this.activity.acknowledge(sessionId)
    if (event) this.publishActivity(event)
    return event
  }

  shutdown(): void {
    this.broker.detachAll()
    for (const stream of this.streams.values()) stream.dispose()
    this.streams.clear()
  }

  private ensureStream(sessionId: string, geometry: TerminalGeometry): TerminalStream {
    const existing = this.streams.get(sessionId)
    if (existing) return existing
    const stream = new TerminalStream(geometry, sessionId, this.publishOutput)
    this.streams.set(sessionId, stream)
    return stream
  }

  private withActivity(session: TerminalSession): TerminalSession {
    return session.status === 'exited'
      ? session
      : { ...session, status: this.activity.statusFor(session.id) ?? session.status }
  }

  private resolveHookSession(input: HookIngestParams): string | null {
    if (!input.sessionId) return null
    const sessions = this.broker.list()
    return sessions.some((session) => session.id === input.sessionId) ? input.sessionId : null
  }
}

function normalizeGeometry(geometry: TerminalGeometry): TerminalGeometry {
  if (!geometry || !Number.isFinite(geometry.cols) || !Number.isFinite(geometry.rows)) {
    throw new Error('Invalid terminal geometry')
  }
  return {
    cols: Math.max(20, Math.min(500, Math.floor(geometry.cols))),
    rows: Math.max(6, Math.min(240, Math.floor(geometry.rows))),
  }
}
