import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { join } from 'node:path'
import { IPC, type CreateTerminalOptions } from '../shared/contracts'
import { TerminalBroker } from './TerminalBroker'

let mainWindow: BrowserWindow | null = null

const broker = new TerminalBroker((event) => {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) window.webContents.send(IPC.terminalData, event)
  }
})

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1480,
    height: 940,
    minWidth: 980,
    minHeight: 640,
    show: false,
    backgroundColor: '#12110f',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 18, y: 17 },
    webPreferences: {
      preload: join(__dirname, '../preload/index.mjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  })

  mainWindow.on('ready-to-show', () => mainWindow?.show())
  mainWindow.on('closed', () => { mainWindow = null })
  mainWindow.webContents.on('console-message', (details) => {
    if (details.level === 'warning' || details.level === 'error') {
      console.error(`[renderer:${details.level}] ${details.message}`)
    }
  })
  mainWindow.webContents.on('did-fail-load', (_event, code, description) => {
    console.error(`[renderer] load failed ${code}: ${description}`)
  })
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url)
    return { action: 'deny' }
  })

  if (process.env.ELECTRON_RENDERER_URL) {
    void mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

function registerIpc(): void {
  ipcMain.handle(IPC.terminalAvailable, () => broker.available())
  ipcMain.handle(IPC.terminalList, () => broker.list())
  ipcMain.handle(IPC.terminalCreate, (_event, options?: CreateTerminalOptions) => {
    try {
      return broker.create(options)
    } catch (error) {
      console.error('[terminal:create]', error)
      throw error
    }
  })
  ipcMain.handle(IPC.terminalAttach, (_event, id: string) => broker.attach(id))
  ipcMain.on(IPC.terminalWrite, (_event, id: string, data: string) => {
    try {
      broker.write(id, data)
    } catch (error) {
      // A session may disappear between renderer polling ticks. Input from its
      // stale view must not escape the event handler and destabilize Electron.
      console.warn('[terminal:write]', error)
    }
  })
  ipcMain.on(IPC.terminalResize, (_event, id: string, cols: number, rows: number) => {
    try {
      broker.resize(id, cols, rows)
    } catch (error) {
      console.warn('[terminal:resize]', error)
    }
  })
  ipcMain.handle(IPC.terminalRename, (_event, id: string, title: string) => broker.rename(id, title))
  ipcMain.handle(IPC.terminalClose, (_event, id: string) => broker.close(id))
  ipcMain.handle(IPC.pickDirectory, async () => {
    const options: Electron.OpenDialogOptions = { properties: ['openDirectory', 'createDirectory'] }
    const result = mainWindow
      ? await dialog.showOpenDialog(mainWindow, options)
      : await dialog.showOpenDialog(options)
    return result.canceled ? null : result.filePaths[0] ?? null
  })
}

app.whenReady().then(() => {
  registerIpc()
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('before-quit', () => broker.detachAll())
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
