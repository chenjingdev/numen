import { chmodSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  shell,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
} from 'electron'
import {
  IPC,
  type CreateTerminalOptions,
  type StreamCursor,
  type TerminalGeometry,
} from '../shared/contracts'
import { NumendClient } from './NumendClient'

let mainWindow: BrowserWindow | null = null
let runtime: NumendClient | null = null
let quitting = false
let trustedRendererUrl = ''
const terminalSubscriptions = new Map<number, Set<string>>()
const hasSingleInstanceLock = app.requestSingleInstanceLock()

if (!hasSingleInstanceLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.show()
    mainWindow.focus()
  })
}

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
      preload: join(__dirname, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })

  const webContentsId = mainWindow.webContents.id
  mainWindow.on('ready-to-show', () => mainWindow?.show())
  mainWindow.on('closed', () => { mainWindow = null })
  mainWindow.webContents.once('destroyed', () => releaseTerminalSubscriptions(webContentsId))
  mainWindow.webContents.on('console-message', (details) => {
    if (details.level === 'warning' || details.level === 'error') {
      console.error(`[renderer:${details.level}] ${details.message}`)
    }
  })
  mainWindow.webContents.on('did-fail-load', (_event, code, description) => {
    console.error(`[renderer] load failed ${code}: ${description}`)
  })
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (url !== trustedRendererUrl) event.preventDefault()
  })
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url)
    return { action: 'deny' }
  })

  trustedRendererUrl = process.env.ELECTRON_RENDERER_URL
    ? new URL(process.env.ELECTRON_RENDERER_URL).toString()
    : pathToFileURL(join(__dirname, '../renderer/index.html')).toString()
  void mainWindow.loadURL(trustedRendererUrl)
}

function registerIpc(client: NumendClient): void {
  ipcMain.handle(IPC.terminalAvailable, (event) => {
    assertTrustedSender(event)
    return client.request('terminal.available', {})
  })
  ipcMain.handle(IPC.terminalList, (event) => {
    assertTrustedSender(event)
    return client.request('terminal.list', {})
  })
  ipcMain.handle(IPC.terminalCreate, (event, options?: CreateTerminalOptions) => {
    assertTrustedSender(event)
    return client.request('terminal.create', options || {})
  })
  ipcMain.handle(
    IPC.terminalAttach,
    async (event, sessionId: string, geometry: TerminalGeometry, cursor?: StreamCursor) => {
      assertTrustedSender(event)
      assertTerminalId(sessionId)
      const wasSubscribed = isTerminalSubscribed(event.sender.id, sessionId)
      subscribeTerminal(event.sender.id, sessionId)
      try {
        return await client.request('terminal.attach', { sessionId, geometry, cursor })
      } catch (error) {
        if (!wasSubscribed) terminalSubscriptions.get(event.sender.id)?.delete(sessionId)
        void detachIfUnobserved(client, sessionId)
        throw error
      }
    },
  )
  ipcMain.on(IPC.terminalDetach, (event, sessionId: string) => {
    assertTrustedSender(event)
    assertTerminalId(sessionId)
    terminalSubscriptions.get(event.sender.id)?.delete(sessionId)
    void detachIfUnobserved(client, sessionId)
  })
  ipcMain.on(IPC.terminalWrite, (event, sessionId: string, data: string) => {
    assertTrustedSender(event)
    assertTerminalSubscription(event.sender.id, sessionId)
    void client.request('terminal.write', { sessionId, data }).catch((error) => {
      console.warn('[terminal:write]', error)
    })
  })
  ipcMain.on(IPC.terminalResize, (event, sessionId: string, cols: number, rows: number) => {
    assertTrustedSender(event)
    assertTerminalSubscription(event.sender.id, sessionId)
    void client.request('terminal.resize', { sessionId, cols, rows }).catch((error) => {
      console.warn('[terminal:resize]', error)
    })
  })
  ipcMain.handle(IPC.terminalRename, (event, sessionId: string, title: string) => {
    assertTrustedSender(event)
    return client.request('terminal.rename', { sessionId, title })
  })
  ipcMain.handle(IPC.terminalClose, async (event, sessionId: string) => {
    assertTrustedSender(event)
    const session = (await client.request('terminal.list', {})).find((item) => item.id === sessionId)
    if (!session) return false
    const owner = BrowserWindow.fromWebContents(event.sender)
    const options: Electron.MessageBoxOptions = {
      type: 'warning',
      buttons: ['세션 종료', '취소'],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
      message: `“${session.title}” 세션을 종료할까요?`,
      detail: '세션 안에서 실행 중인 프로세스도 함께 종료됩니다. 카드만 숨기려면 취소한 뒤 숨기기 버튼을 사용하세요.',
    }
    const confirmation = owner
      ? await dialog.showMessageBox(owner, options)
      : await dialog.showMessageBox(options)
    if (confirmation.response !== 0) return false
    await client.request('terminal.kill', { sessionId })
    for (const sessionIds of terminalSubscriptions.values()) sessionIds.delete(sessionId)
    return true
  })
  ipcMain.handle(IPC.activityList, (event) => {
    assertTrustedSender(event)
    return client.request('activity.list', {})
  })
  ipcMain.handle(IPC.activityAcknowledge, (event, sessionId: string) => {
    assertTrustedSender(event)
    return client.request('activity.acknowledge', { sessionId })
  })
  ipcMain.handle(IPC.pickDirectory, async (event) => {
    assertTrustedSender(event)
    const options: Electron.OpenDialogOptions = { properties: ['openDirectory', 'createDirectory'] }
    const result = mainWindow
      ? await dialog.showOpenDialog(mainWindow, options)
      : await dialog.showOpenDialog(options)
    return result.canceled ? null : result.filePaths[0] ?? null
  })
}

function assertTrustedSender(event: IpcMainInvokeEvent | IpcMainEvent): void {
  const url = event.senderFrame?.url || event.sender.getURL()
  const trusted = Boolean(mainWindow)
    && event.sender === mainWindow?.webContents
    && event.senderFrame === event.sender.mainFrame
    && url === trustedRendererUrl
  if (!trusted) throw new Error('Rejected IPC from an untrusted renderer')
}

app.whenReady().then(async () => {
  if (!hasSingleInstanceLock) return
  const runtimeDirectory = join(app.getPath('userData'), 'runtime-v1')
  mkdirSync(runtimeDirectory, { recursive: true, mode: 0o700 })
  chmodSync(runtimeDirectory, 0o700)
  runtime = new NumendClient({
    socketPath: join(runtimeDirectory, 'numend.sock'),
    hookSocketPath: join(runtimeDirectory, 'numend-hook.sock'),
    activityStatePath: join(runtimeDirectory, 'activity.json'),
    daemonEntry: join(__dirname, 'numend.js'),
    onOutput: (event) => {
      for (const window of BrowserWindow.getAllWindows()) {
        if (!window.isDestroyed() && isTerminalSubscribed(window.webContents.id, event.sessionId)) {
          window.webContents.send(IPC.terminalData, event)
        }
      }
    },
    onActivity: (event) => {
      for (const window of BrowserWindow.getAllWindows()) {
        if (!window.isDestroyed()) window.webContents.send(IPC.activityEvent, event)
      }
    },
    onReset: (event) => {
      for (const window of BrowserWindow.getAllWindows()) {
        if (window.isDestroyed()) continue
        const sessionIds = event.sessionIds.filter((id) => isTerminalSubscribed(window.webContents.id, id))
        if (sessionIds.length > 0) window.webContents.send(IPC.terminalReset, { ...event, sessionIds })
      }
    },
  })
  registerIpc(runtime)
  try {
    await runtime.start()
  } catch (error) {
    console.error('[numend] initial startup failed', error)
  }
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('before-quit', (event) => {
  if (!runtime || quitting) return
  event.preventDefault()
  quitting = true
  void runtime.stop().finally(() => app.quit())
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

function subscribeTerminal(webContentsId: number, sessionId: string): void {
  const subscriptions = terminalSubscriptions.get(webContentsId) ?? new Set<string>()
  subscriptions.add(sessionId)
  terminalSubscriptions.set(webContentsId, subscriptions)
}

function isTerminalSubscribed(webContentsId: number, sessionId: string): boolean {
  return terminalSubscriptions.get(webContentsId)?.has(sessionId) ?? false
}

function assertTerminalSubscription(webContentsId: number, sessionId: string): void {
  assertTerminalId(sessionId)
  if (!isTerminalSubscribed(webContentsId, sessionId)) {
    throw new Error('Rejected terminal operation without an active attachment')
  }
}

function assertTerminalId(sessionId: string): void {
  if (typeof sessionId !== 'string' || !/^[a-z0-9-]{4,64}$/.test(sessionId)) {
    throw new Error('Rejected invalid terminal session id')
  }
}

function releaseTerminalSubscriptions(webContentsId: number): void {
  const sessionIds = [...(terminalSubscriptions.get(webContentsId) ?? [])]
  terminalSubscriptions.delete(webContentsId)
  if (!runtime) return
  for (const sessionId of sessionIds) void detachIfUnobserved(runtime, sessionId)
}

async function detachIfUnobserved(client: NumendClient, sessionId: string, attempt = 0): Promise<void> {
  if ([...terminalSubscriptions.values()].some((sessionIds) => sessionIds.has(sessionId))) return
  try {
    await client.request('terminal.detach', { sessionId })
  } catch (error) {
    if (quitting) return
    if (attempt < 5) {
      setTimeout(() => {
        void detachIfUnobserved(client, sessionId, attempt + 1)
      }, Math.min(4000, 250 * (2 ** attempt)))
      return
    }
    console.warn('[terminal:detach]', error)
  }
}
