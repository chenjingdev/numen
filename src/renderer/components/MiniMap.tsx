import { currentCardPosition, currentCardSize, useWorkspaceStore } from '../store/workspaceStore'

interface MiniMapProps {
  width: number
  height: number
}

export function MiniMap({ width, height }: MiniMapProps) {
  const sessions = useWorkspaceStore((state) => state.sessions)
  const layouts = useWorkspaceStore((state) => state.layouts)
  const representation = useWorkspaceStore((state) => state.representation)
  const selectedId = useWorkspaceStore((state) => state.selectedId)
  const viewport = useWorkspaceStore((state) => state.viewport)
  const visible = sessions.filter((session) => layouts[session.id] && !layouts[session.id].hidden)
  if (visible.length === 0) return null

  const bounds = visible.reduce(
    (acc, session) => {
      const layout = layouts[session.id]
      const size = currentCardSize(layout, representation)
      const position = currentCardPosition(layout, representation)
      return {
        left: Math.min(acc.left, position.x),
        top: Math.min(acc.top, position.y),
        right: Math.max(acc.right, position.x + size.width),
        bottom: Math.max(acc.bottom, position.y + size.height),
      }
    },
    { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity },
  )

  const viewLeft = -viewport.x / viewport.zoom
  const viewTop = -viewport.y / viewport.zoom
  const viewRight = viewLeft + width / viewport.zoom
  const viewBottom = viewTop + height / viewport.zoom
  bounds.left = Math.min(bounds.left - 80, viewLeft)
  bounds.top = Math.min(bounds.top - 80, viewTop)
  bounds.right = Math.max(bounds.right + 80, viewRight)
  bounds.bottom = Math.max(bounds.bottom + 80, viewBottom)

  const mapWidth = 174
  const mapHeight = 108
  const scale = Math.min(mapWidth / (bounds.right - bounds.left), mapHeight / (bounds.bottom - bounds.top))
  const toMap = (x: number, y: number) => ({
    x: (x - bounds.left) * scale,
    y: (y - bounds.top) * scale,
  })

  const view = toMap(viewLeft, viewTop)

  return (
    <div className="minimap" aria-label="캔버스 미니맵">
      {visible.map((session) => {
        const layout = layouts[session.id]
        const size = currentCardSize(layout, representation)
        const position = currentCardPosition(layout, representation)
        const point = toMap(position.x, position.y)
        return (
          <div
            key={session.id}
            className="minimap-node"
            data-selected={session.id === selectedId}
            style={{
              left: point.x,
              top: point.y,
              width: Math.max(3, size.width * scale),
              height: Math.max(2, size.height * scale),
            }}
          />
        )
      })}
      <div
        className="minimap-viewport"
        style={{
          left: view.x,
          top: view.y,
          width: Math.max(8, width / viewport.zoom * scale),
          height: Math.max(6, height / viewport.zoom * scale),
        }}
      />
    </div>
  )
}
