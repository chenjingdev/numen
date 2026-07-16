import type { TerminalSession } from '../../shared/contracts'
import { statusLabel } from '../ui/StatusDot'

interface NodeViewProps {
  session: TerminalSession
  lastOutput?: string
  lastActivity?: number
}

function relativeTime(timestamp?: number): string {
  if (!timestamp) return '아직 출력 없음'
  const seconds = Math.max(0, Math.floor((Date.now() - timestamp) / 1000))
  if (seconds < 5) return '방금 출력'
  if (seconds < 60) return `${seconds}초 전 출력`
  const minutes = Math.floor(seconds / 60)
  return `${minutes}분 전 출력`
}

export function NodeView({ session, lastOutput, lastActivity }: NodeViewProps) {
  return (
    <div className="node-body">
      <div className="node-path">{session.cwd}</div>
      <div className="node-output">{lastOutput || `${session.command} 세션이 연결되어 있습니다.`}</div>
      <div className="node-footer">
        <span className="node-status-copy">{statusLabel(session.status)}</span>
        <span>{relativeTime(lastActivity)}</span>
      </div>
    </div>
  )
}
