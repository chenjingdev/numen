import {
  CornersOut,
  Minus,
  Plus,
  SquaresFour,
  TerminalWindow,
} from '@phosphor-icons/react'
import type { RepresentationMode } from '../store/workspaceStore'
import { IconButton } from '../ui/IconButton'

interface CanvasToolbarProps {
  mode: RepresentationMode
  zoom: number
  onModeChange: (mode: RepresentationMode) => void
  onCreate: () => void
  onZoom: (next: number) => void
  onFit: () => void
}

export function CanvasToolbar({ mode, zoom, onModeChange, onCreate, onZoom, onFit }: CanvasToolbarProps) {
  return (
    <div className="floating-bar">
      <IconButton label="새 터미널 (⌘T)" size="large" onClick={onCreate}>
        <Plus size={17} />
      </IconButton>
      <div className="toolbar-divider" />
      <div className="segmented-control" aria-label="세션 표현 모드">
        <button className="segment" data-active={mode === 'terminal'} onClick={() => onModeChange('terminal')}>
          <TerminalWindow size={13} /> Terminal
        </button>
        <button className="segment" data-active={mode === 'node'} onClick={() => onModeChange('node')}>
          <SquaresFour size={13} /> Nodes
        </button>
      </div>
      <div className="toolbar-divider" />
      <IconButton label="축소" onClick={() => onZoom(zoom - 0.1)}>
        <Minus size={14} />
      </IconButton>
      <button type="button" className="zoom-label" onClick={() => onZoom(1)} title="100%로 초기화">
        {Math.round(zoom * 100)}%
      </button>
      <IconButton label="확대" onClick={() => onZoom(zoom + 0.1)}>
        <Plus size={14} />
      </IconButton>
      <IconButton label="모두 보기 (⌘1)" onClick={onFit}>
        <CornersOut size={15} />
      </IconButton>
    </div>
  )
}
