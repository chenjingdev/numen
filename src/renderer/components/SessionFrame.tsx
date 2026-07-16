import { EyeSlash, PencilSimple } from '@phosphor-icons/react'
import { memo } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import type { TerminalSession } from '../../shared/contracts'
import { useActivityStore } from '../store/activityStore'
import {
  currentCardPosition,
  useWorkspaceStore,
  type RepresentationMode,
  type SessionLayout,
} from '../store/workspaceStore'
import { IconButton } from '../ui/IconButton'
import { StatusDot } from '../ui/StatusDot'
import { TerminalSurface } from './TerminalSurface'
import { NodeView } from './NodeView'

interface SessionFrameProps {
  session: TerminalSession
  layout: SessionLayout
  mode: RepresentationMode
  zoom: number
  selected: boolean
}

export const SessionFrame = memo(function SessionFrame({ session, layout, mode, zoom, selected }: SessionFrameProps) {
  const moveSession = useWorkspaceStore((state) => state.moveSession)
  const resizeSession = useWorkspaceStore((state) => state.resizeSession)
  const setSelected = useWorkspaceStore((state) => state.setSelected)
  const setHidden = useWorkspaceStore((state) => state.setHidden)
  const updateSession = useWorkspaceStore((state) => state.updateSession)
  const setRepresentation = useWorkspaceStore((state) => state.setRepresentation)
  const lastOutput = useActivityStore((state) => state.lastOutput[session.id])
  const lastActivity = useActivityStore((state) => state.lastActivity[session.id])
  const agentActivity = useActivityStore((state) => state.agentActivity[session.id])
  const width = mode === 'terminal' ? layout.terminalWidth : layout.nodeWidth
  const height = mode === 'terminal' ? layout.terminalHeight : layout.nodeHeight
  const position = currentCardPosition(layout, mode)

  const startDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()
    setSelected(session.id)
    const start = { x: event.clientX, y: event.clientY, left: layout.x, top: layout.y }

    const onMove = (move: PointerEvent) => {
      moveSession(
        session.id,
        start.left + (move.clientX - start.x) / zoom,
        start.top + (move.clientY - start.y) / zoom,
      )
    }
    const onUp = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  const startResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()
    const start = { x: event.clientX, y: event.clientY, width, height }
    const onMove = (move: PointerEvent) => {
      resizeSession(
        session.id,
        mode,
        start.width + (move.clientX - start.x) / zoom,
        start.height + (move.clientY - start.y) / zoom,
      )
    }
    const onUp = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  const rename = async () => {
    const title = window.prompt('세션 이름', session.title)
    if (!title || title.trim() === session.title) return
    updateSession(await window.numen.terminal.rename(session.id, title))
  }

  const selectSession = () => {
    setSelected(session.id)
    if (session.status === 'attention') {
      void window.numen.activity.acknowledge(session.id)
    }
  }

  return (
    <article
      className="session-frame"
      data-selected={selected}
      data-status={session.status}
      data-representation={mode}
      style={{ left: position.x, top: position.y, width, height }}
      onPointerDown={selectSession}
      onDoubleClick={() => {
        if (mode === 'node') setRepresentation('terminal')
      }}
    >
      <div className="session-header" onPointerDown={startDrag}>
        <StatusDot status={session.status} />
        <span className="session-title">{session.title}</span>
        <span className="session-command">{session.command}</span>
        <span className="header-actions" onPointerDown={(event) => event.stopPropagation()}>
          <IconButton label="이름 바꾸기" size="small" onClick={() => void rename()}>
            <PencilSimple size={12} />
          </IconButton>
          <IconButton label="캔버스에서 숨기기" size="small" onClick={() => setHidden(session.id, true)}>
            <EyeSlash size={12} />
          </IconButton>
        </span>
      </div>
      {mode === 'terminal' && (
        <TerminalSurface
          sessionId={session.id}
          label={session.title}
          active
          selected={selected}
          onSelect={() => setSelected(session.id)}
        />
      )}
      {mode === 'node' && (
        <NodeView
          session={session}
          lastOutput={agentActivity?.summary || lastOutput}
          lastActivity={agentActivity?.occurredAt || lastActivity}
          activityIsHook={Boolean(agentActivity)}
        />
      )}
      <div className="resize-handle" onPointerDown={startResize} />
    </article>
  )
})
