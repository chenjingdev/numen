import type {
  AgentActivity,
  AgentProvider,
  CreateTerminalOptions,
  StreamCursor,
  TerminalAttachResult,
  TerminalDataEvent,
  TerminalGeometry,
  TerminalSession,
} from './contracts'

export const NUMEND_PROTOCOL_VERSION = 1 as const
export const NUMEND_MAX_FRAME_BYTES = 2 * 1024 * 1024
export const NUMEND_MAX_MESSAGE_BYTES = 16 * 1024 * 1024

export type NumendMethod =
  | 'runtime.hello'
  | 'runtime.shutdown'
  | 'terminal.available'
  | 'terminal.list'
  | 'terminal.create'
  | 'terminal.attach'
  | 'terminal.detach'
  | 'terminal.replay'
  | 'terminal.write'
  | 'terminal.resize'
  | 'terminal.rename'
  | 'terminal.kill'
  | 'activity.list'
  | 'activity.ingest'
  | 'activity.acknowledge'

export interface NumendRequest {
  v: typeof NUMEND_PROTOCOL_VERSION
  t: 'req'
  id: string
  auth?: string
  method: NumendMethod
  params: unknown
}

export interface NumendSuccessResponse {
  v: typeof NUMEND_PROTOCOL_VERSION
  t: 'res'
  id: string
  ok: true
  result: unknown
}

export interface NumendErrorResponse {
  v: typeof NUMEND_PROTOCOL_VERSION
  t: 'res'
  id: string
  ok: false
  error: {
    code: string
    message: string
    retryable: boolean
  }
}

export type NumendResponse = NumendSuccessResponse | NumendErrorResponse

export interface NumendEvent {
  v: typeof NUMEND_PROTOCOL_VERSION
  t: 'evt'
  event: 'terminal.output' | 'activity.changed'
  payload: TerminalDataEvent | AgentActivity
}

export type NumendFrame = NumendRequest | NumendResponse | NumendEvent

export interface RuntimeHelloResult {
  selectedVersion: typeof NUMEND_PROTOCOL_VERSION
  runtimeId: string
  pid: number
  capabilities: Array<'terminal-sequence' | 'terminal-replay' | 'terminal-snapshot' | 'agent-hooks-v1'>
}

export interface TerminalAttachParams {
  sessionId: string
  geometry: TerminalGeometry
  cursor?: StreamCursor
}

export interface TerminalReplayParams {
  cursors: Array<{ sessionId: string; cursor: StreamCursor }>
}

export interface TerminalReplayResult {
  baselines: Array<{ sessionId: string; baseline: TerminalAttachResult['baseline'] }>
}

export interface HookIngestParams {
  version: 1
  provider: AgentProvider
  transport: 'lifecycle-stdin' | 'legacy-notify-argv'
  eventId: string
  sessionId?: string
  agentSessionId?: string
  eventName: string
  cwd?: string
  occurredAt: number
  payload: Record<string, unknown>
}

export interface NumendMethodResults {
  'runtime.hello': RuntimeHelloResult
  'runtime.shutdown': { accepted: true }
  'terminal.available': boolean
  'terminal.list': TerminalSession[]
  'terminal.create': TerminalSession
  'terminal.attach': TerminalAttachResult
  'terminal.detach': { accepted: true }
  'terminal.replay': TerminalReplayResult
  'terminal.write': { accepted: true }
  'terminal.resize': { accepted: true }
  'terminal.rename': TerminalSession
  'terminal.kill': { killed: true }
  'activity.list': AgentActivity[]
  'activity.ingest': AgentActivity | null
  'activity.acknowledge': AgentActivity | null
}

export interface NumendMethodParams {
  'runtime.hello': { supportedVersions: number[] }
  'runtime.shutdown': Record<string, never>
  'terminal.available': Record<string, never>
  'terminal.list': Record<string, never>
  'terminal.create': CreateTerminalOptions
  'terminal.attach': TerminalAttachParams
  'terminal.detach': { sessionId: string }
  'terminal.replay': TerminalReplayParams
  'terminal.write': { sessionId: string; data: string }
  'terminal.resize': { sessionId: string } & TerminalGeometry
  'terminal.rename': { sessionId: string; title: string }
  'terminal.kill': { sessionId: string }
  'activity.list': Record<string, never>
  'activity.ingest': HookIngestParams
  'activity.acknowledge': { sessionId: string }
}

export function isNumendResponse(value: unknown): value is NumendResponse {
  if (!isRecord(value)) return false
  return value.v === NUMEND_PROTOCOL_VERSION
    && value.t === 'res'
    && typeof value.id === 'string'
    && typeof value.ok === 'boolean'
}

export function isNumendEvent(value: unknown): value is NumendEvent {
  if (!isRecord(value)) return false
  return value.v === NUMEND_PROTOCOL_VERSION
    && value.t === 'evt'
    && (value.event === 'terminal.output' || value.event === 'activity.changed')
    && isRecord(value.payload)
}

export function isNumendRequest(value: unknown): value is NumendRequest {
  if (!isRecord(value)) return false
  return value.v === NUMEND_PROTOCOL_VERSION
    && value.t === 'req'
    && typeof value.id === 'string'
    && value.id.length > 0
    && value.id.length <= 100
    && typeof value.method === 'string'
    && NUMEND_METHODS.has(value.method as NumendMethod)
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

const NUMEND_METHODS = new Set<NumendMethod>([
  'runtime.hello',
  'runtime.shutdown',
  'terminal.available',
  'terminal.list',
  'terminal.create',
  'terminal.attach',
  'terminal.detach',
  'terminal.replay',
  'terminal.write',
  'terminal.resize',
  'terminal.rename',
  'terminal.kill',
  'activity.list',
  'activity.ingest',
  'activity.acknowledge',
])
