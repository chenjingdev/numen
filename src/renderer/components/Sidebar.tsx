import {
  Eye,
  FolderOpen,
  Plus,
  TerminalWindow,
  Trash,
} from '@phosphor-icons/react'
import { basename } from '../lib/path'
import { useWorkspaceStore } from '../store/workspaceStore'
import { IconButton } from '../ui/IconButton'
import { StatusDot, statusLabel } from '../ui/StatusDot'

interface SidebarProps {
  onCreateTerminal: () => void
  onOpenFolder: () => void
  onTerminate: (id: string) => void
}

export function Sidebar({ onCreateTerminal, onOpenFolder, onTerminate }: SidebarProps) {
  const sessions = useWorkspaceStore((state) => state.sessions)
  const layouts = useWorkspaceStore((state) => state.layouts)
  const selectedId = useWorkspaceStore((state) => state.selectedId)
  const workspaceCwd = useWorkspaceStore((state) => state.workspaceCwd)
  const setSelected = useWorkspaceStore((state) => state.setSelected)
  const setHidden = useWorkspaceStore((state) => state.setHidden)
  const visible = sessions.filter((session) => !layouts[session.id]?.hidden)
  const alive = sessions.filter((session) => session.status !== 'exited').length
  const attention = sessions.filter((session) => session.status === 'attention').length

  return (
    <aside className="sidebar">
      <div className="sidebar-header">
        <p className="eyebrow">Workspace</p>
        <button type="button" className="project-button" onClick={onOpenFolder} title={workspaceCwd || '폴더 열기'}>
          <FolderOpen size={17} weight="duotone" />
          <span className="project-name">{workspaceCwd ? basename(workspaceCwd) : '폴더를 선택하세요'}</span>
        </button>
      </div>

      <div className="summary-strip">
        <div className="summary-card">
          <div className="summary-value">{alive}</div>
          <div className="summary-label">살아 있음</div>
        </div>
        <div className="summary-card">
          <div className="summary-value" style={{ color: attention ? 'var(--attention)' : undefined }}>{attention}</div>
          <div className="summary-label">내 확인 필요</div>
        </div>
      </div>

      <div className="session-list">
        <div className="section-heading">
          <span>Sessions · {sessions.length}</span>
          <IconButton label="새 터미널" size="small" onClick={onCreateTerminal}>
            <Plus size={13} />
          </IconButton>
        </div>

        {sessions.map((session) => {
          const hidden = layouts[session.id]?.hidden ?? false
          return (
            <div
              key={session.id}
              className="session-row"
              data-selected={selectedId === session.id}
              data-hidden={hidden}
              title={`${statusLabel(session.status)} · ${session.cwd}`}
            >
              <button
                type="button"
                className="session-row-main"
                onClick={() => {
                  if (hidden) setHidden(session.id, false)
                  setSelected(session.id)
                  if (session.status === 'attention') void window.numen.activity.acknowledge(session.id)
                }}
              >
                <StatusDot status={session.status} />
                <span className="session-row-copy">
                  <span className="session-row-title">{session.title}</span>
                  <span className="session-row-meta">{session.command} · {basename(session.cwd)}</span>
                </span>
              </button>
              <span className="row-actions">
                {hidden && (
                  <IconButton label="캔버스에 표시" size="small" onClick={() => setHidden(session.id, false)}>
                    <Eye size={12} />
                  </IconButton>
                )}
                <IconButton
                  label="세션과 프로세스 종료"
                  size="small"
                  tone="danger"
                  onClick={() => onTerminate(session.id)}
                >
                  <Trash size={12} />
                </IconButton>
              </span>
            </div>
          )
        })}

        {sessions.length === 0 && (
          <div style={{ padding: '18px 10px', color: 'var(--text-muted)', fontSize: 11, lineHeight: 1.55 }}>
            <TerminalWindow size={18} style={{ marginBottom: 7 }} />
            <div>아직 세션이 없습니다.</div>
            <div>새 터미널을 열면 여기에 계속 남습니다.</div>
          </div>
        )}
      </div>

      <div className="sidebar-footer">
        세션은 tmux가 소유합니다.<br />Numen을 닫아도 실행은 계속됩니다.
      </div>
    </aside>
  )
}
