import type { TerminalSession } from '../../shared/contracts'
import { statusLabel } from '../ui/StatusDot'

interface NodeViewProps {
  session: TerminalSession
  lastOutput?: string
  lastActivity?: number
  activityIsHook?: boolean
}

function relativeTime(timestamp?: number, activityIsHook = false): string {
  if (!timestamp) return '아직 출력 없음'
  const noun = activityIsHook ? '활동' : '출력'
  const seconds = Math.max(0, Math.floor((Date.now() - timestamp) / 1000))
  if (seconds < 5) return `방금 ${noun}`
  if (seconds < 60) return `${seconds}초 전 ${noun}`
  const minutes = Math.floor(seconds / 60)
  return `${minutes}분 전 ${noun}`
}

export function NodeView({ session, lastOutput, lastActivity, activityIsHook }: NodeViewProps) {
  return (
    <div className="node-body">
      <div className="node-path">{session.cwd}</div>
      <div className="node-output">{lastOutput || `${session.command} 세션이 연결되어 있습니다.`}</div>
      <div className="node-footer">
        <span className="node-status-copy">{statusLabel(session.status)}</span>
        <span>{relativeTime(lastActivity, activityIsHook)}</span>
      </div>
    </div>
  )
}
