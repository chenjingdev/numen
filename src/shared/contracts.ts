export type SessionStatus = 'working' | 'idle' | 'attention' | 'exited'

export interface TerminalSession {
  id: string
  title: string
  cwd: string
  command: string
  status: SessionStatus
  attachedClients: number
  createdAt: number
}

export interface CreateTerminalOptions {
  cwd?: string
  title?: string
}

export interface TerminalAttachResult {
  session: TerminalSession
  baseline: TerminalBaseline
}

export interface TerminalGeometry {
  cols: number
  rows: number
}

export interface StreamCursor {
  streamId: string
  seq: number
}

export interface TerminalDataEvent {
  sessionId: string
  streamId: string
  seq: number
  data: string
}

export interface TerminalSnapshotBaseline {
  kind: 'snapshot'
  cursor: StreamCursor
  geometry: TerminalGeometry
  data: string
}

export interface TerminalReplayBaseline {
  kind: 'replay'
  cursor: StreamCursor
  events: TerminalDataEvent[]
}

export type TerminalBaseline = TerminalSnapshotBaseline | TerminalReplayBaseline

export interface TerminalResetEvent {
  sessionIds: string[]
  reason: 'runtime-restarted' | 'stream-changed' | 'sequence-gap' | 'replay-evicted'
}

export type AgentProvider = 'claude' | 'codex'
export type AgentActivityKind = 'started' | 'working' | 'attention' | 'idle' | 'error'

export interface AgentActivity {
  version: 1
  eventId: string
  sessionId: string
  provider: AgentProvider
  eventName: string
  kind: AgentActivityKind
  status: Exclude<SessionStatus, 'exited'>
  summary: string
  occurredAt: number
  sequence: number
}

export interface NumenBridge {
  platform: NodeJS.Platform
  terminal: {
    available: () => Promise<boolean>
    list: () => Promise<TerminalSession[]>
    create: (options?: CreateTerminalOptions) => Promise<TerminalSession>
    attach: (
      sessionId: string,
      geometry: TerminalGeometry,
      cursor?: StreamCursor,
    ) => Promise<TerminalAttachResult>
    detach: (sessionId: string) => void
    write: (sessionId: string, data: string) => void
    resize: (sessionId: string, cols: number, rows: number) => void
    rename: (sessionId: string, title: string) => Promise<TerminalSession>
    close: (sessionId: string) => Promise<boolean>
    onData: (listener: (event: TerminalDataEvent) => void) => () => void
    onReset: (listener: (event: TerminalResetEvent) => void) => () => void
  }
  activity: {
    list: () => Promise<AgentActivity[]>
    acknowledge: (sessionId: string) => Promise<AgentActivity | null>
    onEvent: (listener: (event: AgentActivity) => void) => () => void
  }
  dialog: {
    pickDirectory: () => Promise<string | null>
  }
}

export const IPC = {
  terminalAvailable: 'terminal:available',
  terminalList: 'terminal:list',
  terminalCreate: 'terminal:create',
  terminalAttach: 'terminal:attach',
  terminalDetach: 'terminal:detach',
  terminalWrite: 'terminal:write',
  terminalResize: 'terminal:resize',
  terminalRename: 'terminal:rename',
  terminalClose: 'terminal:close',
  terminalData: 'terminal:data',
  terminalReset: 'terminal:reset',
  activityList: 'activity:list',
  activityAcknowledge: 'activity:acknowledge',
  activityEvent: 'activity:event',
  pickDirectory: 'dialog:pick-directory',
} as const
