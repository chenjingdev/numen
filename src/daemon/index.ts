import { chmodSync, existsSync, mkdirSync, unlinkSync } from 'node:fs'
import { createConnection, createServer, type Server } from 'node:net'
import { dirname, isAbsolute } from 'node:path'
import { randomUUID, timingSafeEqual } from 'node:crypto'
import type { AgentActivity, TerminalDataEvent } from '../shared/contracts'
import {
  NUMEND_PROTOCOL_VERSION,
  isNumendRequest,
  isRecord,
  type HookIngestParams,
  type NumendErrorResponse,
  type NumendEvent,
  type NumendMethod,
  type NumendRequest,
  type NumendSuccessResponse,
  type RuntimeHelloResult,
  type TerminalAttachParams,
  type TerminalReplayParams,
} from '../shared/runtimeProtocol'
import { JsonLinePeer } from '../runtime/JsonLinePeer'
import { TerminalRuntime } from './TerminalRuntime'
const socketPath = requiredArgument('--socket')
const hookSocketPath = requiredArgument('--hook-socket')
const activityStatePath = requiredArgument('--activity-state')
const controlToken = requiredEnvironment('NUMEND_CONTROL_TOKEN')
delete process.env.NUMEND_CONTROL_TOKEN
const runtimeId = randomUUID()
const controlPeers = new Set<JsonLinePeer>()
const hookPeers = new Set<JsonLinePeer>()
let shuttingDown = false

process.env.NUMEN_HOOK_SOCKET = hookSocketPath
mkdirSync(dirname(socketPath), { recursive: true, mode: 0o700 })
chmodSync(dirname(socketPath), 0o700)

const runtime = new TerminalRuntime(
  activityStatePath,
  (event) => broadcast('terminal.output', event),
  (event) => broadcast('activity.changed', event),
)

const controlServer = createServer((socket) => {
  socket.setNoDelay(true)
  let peer: JsonLinePeer
  let authenticated = false
  peer = new JsonLinePeer(
    socket,
    (frame) => {
      if (!isNumendRequest(frame)) {
        peer.send(errorResponse('unknown', 'INVALID_REQUEST', 'Invalid Numend request', false))
        peer.close()
        return
      }
      if (!matchesControlToken(frame.auth)) {
        peer.send(errorResponse(frame.id, 'UNAUTHORIZED', 'Invalid control credentials', false))
        peer.close()
        return
      }
      if (!authenticated) {
        authenticated = true
        controlPeers.add(peer)
      }
      void dispatch(peer, frame)
    },
    () => controlPeers.delete(peer),
  )
})
controlServer.maxConnections = 16

const hookServer = createServer((socket) => {
  socket.setNoDelay(true)
  let peer: JsonLinePeer
  peer = new JsonLinePeer(
    socket,
    (frame) => {
      if (!isNumendRequest(frame) || frame.method !== 'activity.ingest') {
        const id = isNumendRequest(frame) ? frame.id : 'unknown'
        peer.send(errorResponse(id, 'HOOK_OBSERVE_ONLY', 'Hook socket accepts activity events only', false))
        peer.close()
        return
      }
      void dispatch(peer, frame)
    },
    () => hookPeers.delete(peer),
  )
  hookPeers.add(peer)
})
hookServer.maxConnections = 64

void startServers().catch((error) => {
  console.error('[numend] failed to listen', error)
  process.exitCode = 1
  shutdown()
})

async function dispatch(peer: JsonLinePeer, request: NumendRequest): Promise<void> {
  try {
    const result = handle(request.method, request.params)
    const response: NumendSuccessResponse = {
      v: NUMEND_PROTOCOL_VERSION,
      t: 'res',
      id: request.id,
      ok: true,
      result,
    }
    peer.send(response)
    if (request.method === 'runtime.shutdown') setImmediate(shutdown)
  } catch (error) {
    peer.send(errorResponse(
      request.id,
      error instanceof ProtocolError ? error.code : 'METHOD_FAILED',
      error instanceof Error ? error.message : String(error),
      false,
    ))
  }
}

function handle(method: NumendMethod, rawParams: unknown): unknown {
  const params = isRecord(rawParams) ? rawParams : {}
  switch (method) {
    case 'runtime.hello': {
      const versions = Array.isArray(params.supportedVersions) ? params.supportedVersions : []
      if (!versions.includes(NUMEND_PROTOCOL_VERSION)) throw new ProtocolError('VERSION_MISMATCH', 'No compatible Numend protocol version')
      const result: RuntimeHelloResult = {
        selectedVersion: NUMEND_PROTOCOL_VERSION,
        runtimeId,
        pid: process.pid,
        capabilities: ['terminal-sequence', 'terminal-replay', 'terminal-snapshot', 'agent-hooks-v1'],
      }
      return result
    }
    case 'runtime.shutdown':
      return { accepted: true }
    case 'terminal.available':
      return runtime.available()
    case 'terminal.list':
      return runtime.list()
    case 'terminal.create':
      return runtime.create(validateCreateParams(params))
    case 'terminal.attach': {
      const attach = validateAttachParams(params)
      return runtime.attach(attach.sessionId, attach.geometry, attach.cursor)
    }
    case 'terminal.detach':
      runtime.detach(requiredSessionId(params))
      return { accepted: true }
    case 'terminal.replay': {
      const replay = validateReplayParams(params)
      return runtime.replay(replay.cursors)
    }
    case 'terminal.write':
      runtime.write(requiredSessionId(params), requiredString(params.data, 'terminal input', 1_000_000))
      return { accepted: true }
    case 'terminal.resize':
      runtime.resize(requiredSessionId(params), validateGeometry(params))
      return { accepted: true }
    case 'terminal.rename':
      return runtime.rename(requiredSessionId(params), requiredString(params.title, 'terminal title', 80))
    case 'terminal.kill':
      runtime.kill(requiredSessionId(params))
      return { killed: true }
    case 'activity.list':
      return runtime.listActivity()
    case 'activity.ingest':
      return runtime.ingestActivity(validateHookParams(params))
    case 'activity.acknowledge':
      return runtime.acknowledgeActivity(requiredSessionId(params))
  }
}

function broadcast(event: 'terminal.output', payload: TerminalDataEvent): void
function broadcast(event: 'activity.changed', payload: AgentActivity): void
function broadcast(event: NumendEvent['event'], payload: NumendEvent['payload']): void {
  const frame: NumendEvent = { v: NUMEND_PROTOCOL_VERSION, t: 'evt', event, payload }
  for (const peer of controlPeers) {
    try {
      if (!peer.send(frame)) peer.close()
    } catch {
      peer.close()
    }
  }
}

function validateCreateParams(params: Record<string, unknown>): { cwd?: string; title?: string } {
  const result: { cwd?: string; title?: string } = {}
  if (params.cwd !== undefined) {
    const cwd = requiredString(params.cwd, 'working directory', 4096)
    if (!isAbsolute(cwd) || cwd.includes('\0')) throw new ProtocolError('INVALID_PARAMS', 'Working directory must be absolute')
    result.cwd = cwd
  }
  if (params.title !== undefined) result.title = requiredString(params.title, 'terminal title', 80)
  return result
}

function validateAttachParams(params: Record<string, unknown>): TerminalAttachParams {
  return {
    sessionId: requiredSessionId(params),
    geometry: validateGeometry(isRecord(params.geometry) ? params.geometry : {}),
    cursor: params.cursor === undefined ? undefined : validateCursor(params.cursor),
  }
}

function validateReplayParams(params: Record<string, unknown>): TerminalReplayParams {
  if (!Array.isArray(params.cursors) || params.cursors.length > 1) {
    throw new ProtocolError('INVALID_PARAMS', 'Invalid replay cursor list')
  }
  return {
    cursors: params.cursors.map((entry) => {
      if (!isRecord(entry)) throw new ProtocolError('INVALID_PARAMS', 'Invalid replay cursor')
      return { sessionId: requiredSessionId(entry), cursor: validateCursor(entry.cursor) }
    }),
  }
}

function validateHookParams(params: Record<string, unknown>): HookIngestParams {
  if (params.version !== 1) throw new ProtocolError('INVALID_PARAMS', 'Unsupported hook envelope version')
  if (params.provider !== 'claude' && params.provider !== 'codex') throw new ProtocolError('INVALID_PARAMS', 'Invalid hook provider')
  if (params.transport !== 'lifecycle-stdin' && params.transport !== 'legacy-notify-argv') {
    throw new ProtocolError('INVALID_PARAMS', 'Invalid hook transport')
  }
  if (!isRecord(params.payload)) throw new ProtocolError('INVALID_PARAMS', 'Invalid hook payload')
  if (typeof params.occurredAt !== 'number' || !Number.isFinite(params.occurredAt)) {
    throw new ProtocolError('INVALID_PARAMS', 'Invalid hook timestamp')
  }
  return {
    version: 1,
    provider: params.provider,
    transport: params.transport,
    eventId: requiredString(params.eventId, 'hook event id', 120),
    sessionId: optionalString(params.sessionId, 64),
    agentSessionId: optionalString(params.agentSessionId, 160),
    eventName: requiredString(params.eventName, 'hook event name', 80),
    cwd: optionalString(params.cwd, 4096),
    occurredAt: params.occurredAt,
    payload: params.payload,
  }
}

function validateGeometry(params: Record<string, unknown>): { cols: number; rows: number } {
  if (typeof params.cols !== 'number' || typeof params.rows !== 'number') {
    throw new ProtocolError('INVALID_PARAMS', 'Invalid terminal geometry')
  }
  return { cols: params.cols, rows: params.rows }
}

function validateCursor(value: unknown): { streamId: string; seq: number } {
  if (!isRecord(value) || typeof value.streamId !== 'string' || typeof value.seq !== 'number' || !Number.isSafeInteger(value.seq) || value.seq < 0) {
    throw new ProtocolError('INVALID_PARAMS', 'Invalid stream cursor')
  }
  return { streamId: value.streamId.slice(0, 100), seq: value.seq }
}

function requiredSessionId(params: Record<string, unknown>): string {
  const id = requiredString(params.sessionId, 'session id', 64)
  if (!/^[a-z0-9-]{4,64}$/.test(id)) throw new ProtocolError('INVALID_PARAMS', 'Invalid session id')
  return id
}

function requiredString(value: unknown, name: string, max: number): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > max || value.includes('\0')) {
    throw new ProtocolError('INVALID_PARAMS', `Invalid ${name}`)
  }
  return value
}

function optionalString(value: unknown, max: number): string | undefined {
  return value === undefined ? undefined : requiredString(value, 'optional string', max)
}

function errorResponse(id: string, code: string, message: string, retryable: boolean): NumendErrorResponse {
  return {
    v: NUMEND_PROTOCOL_VERSION,
    t: 'res',
    id,
    ok: false,
    error: { code, message: message.slice(0, 500), retryable },
  }
}

async function startServers(): Promise<void> {
  await listenSafely(controlServer, socketPath)
  try {
    await listenSafely(hookServer, hookSocketPath)
  } catch (error) {
    closeServer(controlServer, socketPath)
    throw error
  }
}

async function listenSafely(server: Server, path: string): Promise<void> {
  if (existsSync(path)) {
    const active = await canConnect(path)
    if (active) throw new Error('Another Numend runtime is already listening')
    unlinkSync(path)
  }
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(path, () => {
      server.off('error', reject)
      chmodSync(path, 0o600)
      resolve()
    })
  })
}

async function canConnect(path: string): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = createConnection(path)
    const finish = (active: boolean) => {
      probe.destroy()
      resolve(active)
    }
    probe.once('connect', () => finish(true))
    probe.once('error', () => finish(false))
    probe.setTimeout(200, () => finish(false))
  })
}

function shutdown(): void {
  if (shuttingDown) return
  shuttingDown = true
  runtime.shutdown()
  for (const peer of [...controlPeers, ...hookPeers]) peer.close()
  controlPeers.clear()
  hookPeers.clear()
  closeServer(controlServer, socketPath)
  closeServer(hookServer, hookSocketPath)
}

function closeServer(server: Server, path: string): void {
  const cleanup = () => {
    try {
      if (existsSync(path)) unlinkSync(path)
    } catch {
      // The process is already exiting; stale-socket recovery is connect-first.
    }
  }
  if (server.listening) server.close(cleanup)
  else cleanup()
}

function matchesControlToken(value: unknown): boolean {
  if (typeof value !== 'string') return false
  const expected = Buffer.from(controlToken)
  const received = Buffer.from(value)
  return expected.length === received.length && timingSafeEqual(expected, received)
}

function requiredArgument(name: string): string {
  const index = process.argv.indexOf(name)
  const value = index >= 0 ? process.argv[index + 1] : undefined
  if (!value || !isAbsolute(value)) throw new Error(`Missing ${name}`)
  return value
}

function requiredEnvironment(name: string): string {
  const value = process.env[name]
  if (!value || value.length < 32 || value.length > 256) throw new Error(`Missing ${name}`)
  return value
}

class ProtocolError extends Error {
  constructor(readonly code: string, message: string) {
    super(message)
  }
}

process.on('SIGTERM', shutdown)
process.on('SIGINT', shutdown)
