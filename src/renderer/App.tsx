import { CircleNotch, FolderOpen, Sparkle } from '@phosphor-icons/react'
import { useCallback, useEffect, useState } from 'react'
import { CanvasWorkspace } from './components/CanvasWorkspace'
import { Sidebar } from './components/Sidebar'
import { basename } from './lib/path'
import { startTerminalEvents, subscribeTerminalEvents } from './lib/terminalEvents'
import {
  applyAgentActivity,
  forgetTerminalActivity,
  hydrateAgentActivity,
  queueTerminalActivity,
} from './store/activityStore'
import { useWorkspaceStore } from './store/workspaceStore'
import { IconButton } from './ui/IconButton'

export default function App() {
  const sessions = useWorkspaceStore((state) => state.sessions)
  const workspaceCwd = useWorkspaceStore((state) => state.workspaceCwd)
  const representation = useWorkspaceStore((state) => state.representation)
  const syncSessions = useWorkspaceStore((state) => state.syncSessions)
  const addSession = useWorkspaceStore((state) => state.addSession)
  const updateSession = useWorkspaceStore((state) => state.updateSession)
  const removeSession = useWorkspaceStore((state) => state.removeSession)
  const setWorkspaceCwd = useWorkspaceStore((state) => state.setWorkspaceCwd)
  const setRepresentation = useWorkspaceStore((state) => state.setRepresentation)
  const [booting, setBooting] = useState(true)
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const stopBridgeIfIdle = startTerminalEvents()
    const stopOutput = subscribeTerminalEvents((event) => queueTerminalActivity(event.sessionId, event.data))
    return () => {
      stopOutput()
      stopBridgeIfIdle()
    }
  }, [])

  useEffect(() => {
    const apply = (activity: Awaited<ReturnType<typeof window.numen.activity.list>>[number]) => {
      applyAgentActivity(activity)
      const session = useWorkspaceStore.getState().sessions.find((item) => item.id === activity.sessionId)
      if (session && session.status !== 'exited') updateSession({ ...session, status: activity.status })
    }
    const stop = window.numen.activity.onEvent(apply)
    void window.numen.activity.list().then((activities) => {
      hydrateAgentActivity(activities)
      for (const activity of activities) apply(activity)
    }).catch(() => {
      // Terminal availability remains independently visible if hooks are offline.
    })
    return stop
  }, [updateSession])

  const refreshSessions = useCallback(async () => {
    try {
      const available = await window.numen.terminal.available()
      if (!available) throw new Error('tmux를 찾을 수 없습니다. tmux를 설치한 뒤 Numen을 다시 열어주세요.')
      syncSessions(await window.numen.terminal.list())
      setError(null)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setBooting(false)
    }
  }, [syncSessions])

  useEffect(() => {
    void refreshSessions()
    const timer = window.setInterval(() => void refreshSessions(), 3000)
    return () => window.clearInterval(timer)
  }, [refreshSessions])

  const createTerminal = useCallback(async (point?: { x: number; y: number }) => {
    if (creating) return
    setCreating(true)
    setError(null)
    try {
      const session = await window.numen.terminal.create({ cwd: workspaceCwd || undefined })
      addSession(session, point)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setCreating(false)
    }
  }, [addSession, creating, workspaceCwd])

  const openFolder = useCallback(async () => {
    const path = await window.numen.dialog.pickDirectory()
    if (path) setWorkspaceCwd(path)
  }, [setWorkspaceCwd])

  const terminate = useCallback(async (id: string) => {
    if (!sessions.some((item) => item.id === id)) return
    try {
      const killed = await window.numen.terminal.close(id)
      if (!killed) return
      removeSession(id)
      forgetTerminalActivity(id)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    }
  }, [removeSession, sessions])

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey)) return
      if (event.key.toLowerCase() === 't') {
        event.preventDefault()
        void createTerminal()
      } else if (event.shiftKey && event.key.toLowerCase() === 'm') {
        event.preventDefault()
        setRepresentation(representation === 'terminal' ? 'node' : 'terminal')
      }
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [createTerminal, representation, setRepresentation])

  if (booting) {
    return (
      <div className="boot-screen">
        <div className="boot-mark"><CircleNotch size={15} className="spin" /> 살아 있는 세션을 찾는 중…</div>
      </div>
    )
  }

  const alive = sessions.filter((session) => session.status !== 'exited').length

  return (
    <div className="app-shell">
      <header className="titlebar">
        <div className="brand">
          <span className="brand-mark"><Sparkle size={11} weight="fill" /></span>
          <span>NUMEN</span>
        </div>
        <div className="window-title">{workspaceCwd ? basename(workspaceCwd) : 'Spatial Workspace'}</div>
        <div className="titlebar-actions" data-no-drag>
          {alive > 0 && <span style={{ color: 'var(--text-muted)', fontSize: 10 }}>{alive}개 살아 있음</span>}
          <IconButton label="작업 폴더 열기" onClick={() => void openFolder()}>
            <FolderOpen size={15} />
          </IconButton>
        </div>
      </header>
      <div className="workspace-shell">
        <Sidebar onCreateTerminal={() => void createTerminal()} onOpenFolder={() => void openFolder()} onTerminate={(id) => void terminate(id)} />
        <CanvasWorkspace onCreateTerminal={(point) => void createTerminal(point)} error={error} />
      </div>
    </div>
  )
}
