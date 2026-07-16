import type { SessionStatus } from '../../shared/contracts'

const labels: Record<SessionStatus, string> = {
  working: '연결됨',
  idle: '셸 대기',
  attention: '내 확인 필요',
  exited: '종료됨',
}

export function statusLabel(status: SessionStatus): string {
  return labels[status]
}

export function StatusDot({ status }: { status: SessionStatus }) {
  return <span className="status-dot" data-status={status} role="img" aria-label={labels[status]} />
}
