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
  snapshot: string
}

export interface TerminalDataEvent {
  sessionId: string
  data: string
}

export interface NumenBridge {
  platform: NodeJS.Platform
  terminal: {
    available: () => Promise<boolean>
    list: () => Promise<TerminalSession[]>
    create: (options?: CreateTerminalOptions) => Promise<TerminalSession>
    attach: (sessionId: string) => Promise<TerminalAttachResult>
    write: (sessionId: string, data: string) => void
    resize: (sessionId: string, cols: number, rows: number) => void
    rename: (sessionId: string, title: string) => Promise<TerminalSession>
    close: (sessionId: string) => Promise<void>
    onData: (listener: (event: TerminalDataEvent) => void) => () => void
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
  terminalWrite: 'terminal:write',
  terminalResize: 'terminal:resize',
  terminalRename: 'terminal:rename',
  terminalClose: 'terminal:close',
  terminalData: 'terminal:data',
  pickDirectory: 'dialog:pick-directory',
} as const
