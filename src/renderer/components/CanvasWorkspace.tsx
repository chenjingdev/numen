import { Sparkle, TerminalWindow } from '@phosphor-icons/react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { currentCardPosition, currentCardSize, useWorkspaceStore } from '../store/workspaceStore'
import { CanvasToolbar } from './CanvasToolbar'
import { MiniMap } from './MiniMap'
import { SessionFrame } from './SessionFrame'

interface CanvasWorkspaceProps {
  onCreateTerminal: (point?: { x: number; y: number }) => void
  error: string | null
}

export function CanvasWorkspace({ onCreateTerminal, error }: CanvasWorkspaceProps) {
  const hostRef = useRef<HTMLDivElement>(null)
  const surfaceRef = useRef<HTMLDivElement>(null)
  const wheelHandlerRef = useRef<(event: WheelEvent) => void>(() => undefined)
  const sessions = useWorkspaceStore((state) => state.sessions)
  const layouts = useWorkspaceStore((state) => state.layouts)
  const selectedId = useWorkspaceStore((state) => state.selectedId)
  const mode = useWorkspaceStore((state) => state.representation)
  const viewport = useWorkspaceStore((state) => state.viewport)
  const setSelected = useWorkspaceStore((state) => state.setSelected)
  const setMode = useWorkspaceStore((state) => state.setRepresentation)
  const setViewport = useWorkspaceStore((state) => state.setViewport)
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [panning, setPanning] = useState(false)
  const visibleSessions = useMemo(
    () => sessions.filter((session) => layouts[session.id] && !layouts[session.id].hidden),
    [layouts, sessions],
  )

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    const observer = new ResizeObserver(() => setSize({ width: host.clientWidth, height: host.clientHeight }))
    observer.observe(host)
    setSize({ width: host.clientWidth, height: host.clientHeight })
    return () => observer.disconnect()
  }, [])

  const clampZoom = (zoom: number) => Math.max(0.28, Math.min(1.7, zoom))

  const zoomAround = useCallback((nextZoom: number, clientPoint?: { x: number; y: number }) => {
    const host = hostRef.current
    if (!host) return
    const zoom = clampZoom(nextZoom)
    const rect = host.getBoundingClientRect()
    const point = clientPoint || { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
    const localX = point.x - rect.left
    const localY = point.y - rect.top
    const current = useWorkspaceStore.getState().viewport
    const worldX = (localX - current.x) / current.zoom
    const worldY = (localY - current.y) / current.zoom
    setViewport({
      zoom,
      x: localX - worldX * zoom,
      y: localY - worldY * zoom,
    })
  }, [setViewport])

  const fitAll = useCallback(() => {
    if (visibleSessions.length === 0 || size.width === 0 || size.height === 0) {
      setViewport({ x: 40, y: 34, zoom: 0.9 })
      return
    }
    const bounds = visibleSessions.reduce(
      (acc, session) => {
        const layout = layouts[session.id]
        const card = currentCardSize(layout, mode)
        const position = currentCardPosition(layout, mode)
        return {
          left: Math.min(acc.left, position.x),
          top: Math.min(acc.top, position.y),
          right: Math.max(acc.right, position.x + card.width),
          bottom: Math.max(acc.bottom, position.y + card.height),
        }
      },
      { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity },
    )
    const padding = 84
    const contentWidth = Math.max(1, bounds.right - bounds.left)
    const contentHeight = Math.max(1, bounds.bottom - bounds.top)
    const zoom = clampZoom(Math.min((size.width - padding * 2) / contentWidth, (size.height - padding * 2) / contentHeight, 1))
    setViewport({
      zoom,
      x: (size.width - contentWidth * zoom) / 2 - bounds.left * zoom,
      y: (size.height - contentHeight * zoom) / 2 - bounds.top * zoom,
    })
  }, [layouts, mode, setViewport, size, visibleSessions])

  const startPan = (event: React.PointerEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement
    if (target.closest('.session-frame') || target.closest('.floating-bar') || target.closest('.minimap')) return
    if (event.button !== 0 && event.button !== 1) return
    event.preventDefault()
    setSelected(null)
    setPanning(true)
    const start = { x: event.clientX, y: event.clientY, viewport }
    const onMove = (move: PointerEvent) => {
      setViewport({
        ...start.viewport,
        x: start.viewport.x + move.clientX - start.x,
        y: start.viewport.y + move.clientY - start.y,
      })
    }
    const onUp = () => {
      setPanning(false)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  const handleWheel = useCallback((event: WheelEvent) => {
    const target = event.target as Element | null
    // Let xterm own ordinary scrolling. Modified wheel gestures still zoom the
    // spatial canvas around the pointer, even when it is over a terminal.
    if (target?.closest('.terminal-host') && !event.metaKey && !event.ctrlKey) return
    event.preventDefault()
    const current = useWorkspaceStore.getState().viewport
    if (event.metaKey || event.ctrlKey) {
      const factor = Math.exp(-event.deltaY * 0.006)
      zoomAround(current.zoom * factor, { x: event.clientX, y: event.clientY })
      return
    }
    setViewport({ ...current, x: current.x - event.deltaX, y: current.y - event.deltaY })
  }, [setViewport, zoomAround])
  wheelHandlerRef.current = handleWheel

  useEffect(() => {
    const surface = surfaceRef.current
    if (!surface) return
    const listener = (event: WheelEvent) => wheelHandlerRef.current(event)
    surface.addEventListener('wheel', listener, { passive: false })
    return () => surface.removeEventListener('wheel', listener)
  }, [])

  const handleDoubleClick = (event: React.MouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement
    if (target.closest('.session-frame') || target.closest('.floating-bar')) return
    const rect = event.currentTarget.getBoundingClientRect()
    const current = useWorkspaceStore.getState().viewport
    onCreateTerminal({
      x: (event.clientX - rect.left - current.x) / current.zoom - 280,
      y: (event.clientY - rect.top - current.y) / current.zoom - 170,
    })
  }

  return (
    <main className="canvas-area" ref={hostRef}>
      <div
        ref={surfaceRef}
        className="canvas-surface"
        data-panning={panning}
        data-mode={mode}
        style={{
          backgroundSize: `${24 * viewport.zoom}px ${24 * viewport.zoom}px`,
          backgroundPosition: `${viewport.x}px ${viewport.y}px`,
        }}
        onPointerDown={startPan}
        onDoubleClick={handleDoubleClick}
      >
        <div
          className="canvas-world"
          style={{ transform: `translate(${viewport.x}px, ${viewport.y}px) scale(${viewport.zoom})` }}
        >
          {visibleSessions.map((session) => (
            <SessionFrame
              key={session.id}
              session={session}
              layout={layouts[session.id]}
              mode={mode}
              zoom={viewport.zoom}
              selected={selectedId === session.id}
            />
          ))}
        </div>
      </div>

      {sessions.length === 0 && !error && (
        <div className="empty-state">
          <div className="empty-orbit"><Sparkle size={23} weight="duotone" /></div>
          <h2 className="empty-title">첫 번째 살아 있는 공간을 만드세요</h2>
          <p className="empty-copy">실제 터미널이 캔버스에 놓이고, Nodes 모드로 바꿔도 프로세스는 그대로 실행됩니다.</p>
          <button className="primary-button" onClick={() => onCreateTerminal()}>
            <TerminalWindow size={15} /> 터미널 열기
          </button>
        </div>
      )}

      {error && <div className="toast">{error}</div>}
      <div className="mode-hint"><kbd>⌘ T</kbd> 새 터미널 · <kbd>⌘ ⇧ M</kbd> 모드 전환</div>
      <CanvasToolbar
        mode={mode}
        zoom={viewport.zoom}
        onModeChange={setMode}
        onCreate={() => onCreateTerminal()}
        onZoom={zoomAround}
        onFit={fitAll}
      />
      <MiniMap width={size.width} height={size.height} />
    </main>
  )
}
