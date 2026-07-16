import { contextBridge, ipcRenderer } from 'electron'
import {
  IPC,
  type AgentActivity,
  type CreateTerminalOptions,
  type NumenBridge,
  type StreamCursor,
  type TerminalDataEvent,
  type TerminalGeometry,
  type TerminalResetEvent,
} from '../shared/contracts'

const bridge: NumenBridge = {
  platform: process.platform,
  terminal: {
    available: () => ipcRenderer.invoke(IPC.terminalAvailable),
    list: () => ipcRenderer.invoke(IPC.terminalList),
    create: (options?: CreateTerminalOptions) => ipcRenderer.invoke(IPC.terminalCreate, options),
    attach: (sessionId: string, geometry: TerminalGeometry, cursor?: StreamCursor) => (
      ipcRenderer.invoke(IPC.terminalAttach, sessionId, geometry, cursor)
    ),
    detach: (sessionId: string) => ipcRenderer.send(IPC.terminalDetach, sessionId),
    write: (sessionId: string, data: string) => ipcRenderer.send(IPC.terminalWrite, sessionId, data),
    resize: (sessionId: string, cols: number, rows: number) => {
      ipcRenderer.send(IPC.terminalResize, sessionId, cols, rows)
    },
    rename: (sessionId: string, title: string) => ipcRenderer.invoke(IPC.terminalRename, sessionId, title),
    close: (sessionId: string) => ipcRenderer.invoke(IPC.terminalClose, sessionId),
    onData: (listener: (event: TerminalDataEvent) => void) => {
      const handler = (_event: Electron.IpcRendererEvent, payload: TerminalDataEvent) => listener(payload)
      ipcRenderer.on(IPC.terminalData, handler)
      return () => ipcRenderer.removeListener(IPC.terminalData, handler)
    },
    onReset: (listener: (event: TerminalResetEvent) => void) => {
      const handler = (_event: Electron.IpcRendererEvent, payload: TerminalResetEvent) => listener(payload)
      ipcRenderer.on(IPC.terminalReset, handler)
      return () => ipcRenderer.removeListener(IPC.terminalReset, handler)
    },
  },
  activity: {
    list: () => ipcRenderer.invoke(IPC.activityList),
    acknowledge: (sessionId: string) => ipcRenderer.invoke(IPC.activityAcknowledge, sessionId),
    onEvent: (listener: (event: AgentActivity) => void) => {
      const handler = (_event: Electron.IpcRendererEvent, payload: AgentActivity) => listener(payload)
      ipcRenderer.on(IPC.activityEvent, handler)
      return () => ipcRenderer.removeListener(IPC.activityEvent, handler)
    },
  },
  dialog: {
    pickDirectory: () => ipcRenderer.invoke(IPC.pickDirectory),
  },
}

contextBridge.exposeInMainWorld('numen', bridge)
