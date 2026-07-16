import { contextBridge, ipcRenderer } from 'electron'
import {
  IPC,
  type CreateTerminalOptions,
  type NumenBridge,
  type TerminalDataEvent,
} from '../shared/contracts'

const bridge: NumenBridge = {
  platform: process.platform,
  terminal: {
    available: () => ipcRenderer.invoke(IPC.terminalAvailable),
    list: () => ipcRenderer.invoke(IPC.terminalList),
    create: (options?: CreateTerminalOptions) => ipcRenderer.invoke(IPC.terminalCreate, options),
    attach: (sessionId: string) => ipcRenderer.invoke(IPC.terminalAttach, sessionId),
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
  },
  dialog: {
    pickDirectory: () => ipcRenderer.invoke(IPC.pickDirectory),
  },
}

contextBridge.exposeInMainWorld('numen', bridge)
