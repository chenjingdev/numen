import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import type {
  AgentActivity,
  AgentActivityKind,
  SessionStatus,
} from '../shared/contracts'
import type { HookIngestParams } from '../shared/runtimeProtocol'

interface PersistedActivityState {
  version: 1
  activities: AgentActivity[]
  seenEventIds: string[]
}

const MAX_SEEN_IDS = 2048
const SESSION_ID = /^[a-z0-9-]{4,64}$/

export class ActivityRegistry {
  private readonly activities = new Map<string, AgentActivity>()
  private readonly seenEventIds = new Set<string>()

  constructor(private readonly statePath: string) {
    this.load()
  }

  list(): AgentActivity[] {
    return [...this.activities.values()].sort((a, b) => a.occurredAt - b.occurredAt)
  }

  statusFor(sessionId: string): Exclude<SessionStatus, 'exited'> | null {
    return this.activities.get(sessionId)?.status ?? null
  }

  ingest(sessionId: string, input: HookIngestParams): AgentActivity | null {
    if (!SESSION_ID.test(sessionId)) throw new Error('Invalid hook session id')
    const kind = classify(input)
    if (!kind) return null
    const eventId = clean(input.eventId, 120)
    if (!eventId) throw new Error('Invalid hook event id')
    if (this.seenEventIds.has(eventId)) return null
    this.rememberEventId(eventId)

    const previous = this.activities.get(sessionId)
    const occurredAt = normalizeTimestamp(input.occurredAt)
    if (occurredAt === null) return null
    if (previous && occurredAt < previous.occurredAt) return null
    const activity: AgentActivity = {
      version: 1,
      eventId,
      sessionId,
      provider: input.provider,
      eventName: clean(input.eventName, 80),
      kind,
      status: statusForKind(kind),
      summary: summarize(input, kind),
      occurredAt,
      sequence: (previous?.sequence ?? 0) + 1,
    }
    this.activities.set(sessionId, activity)
    this.persist()
    return activity
  }

  acknowledge(sessionId: string): AgentActivity | null {
    const previous = this.activities.get(sessionId)
    if (!previous || previous.status !== 'attention') return previous ?? null
    const activity: AgentActivity = {
      ...previous,
      eventId: `ack-${Date.now()}`,
      eventName: 'Acknowledged',
      kind: 'idle',
      status: 'idle',
      summary: '확인됨',
      occurredAt: Date.now(),
      sequence: previous.sequence + 1,
    }
    this.activities.set(sessionId, activity)
    this.persist()
    return activity
  }

  remove(sessionId: string): void {
    if (!this.activities.delete(sessionId)) return
    this.persist()
  }

  private rememberEventId(id: string): void {
    this.seenEventIds.add(clean(id, 120))
    while (this.seenEventIds.size > MAX_SEEN_IDS) {
      const oldest = this.seenEventIds.values().next().value as string | undefined
      if (!oldest) break
      this.seenEventIds.delete(oldest)
    }
  }

  private load(): void {
    if (!existsSync(this.statePath)) return
    try {
      const parsed = JSON.parse(readFileSync(this.statePath, 'utf8')) as PersistedActivityState
      if (parsed.version !== 1 || !Array.isArray(parsed.activities)) return
      let recoveredTransientState = false
      for (const activity of parsed.activities) {
        if (activity?.version === 1 && SESSION_ID.test(activity.sessionId)) {
          if (activity.status === 'working') {
            recoveredTransientState = true
            this.activities.set(activity.sessionId, {
              ...activity,
              eventId: `recovered-${Date.now()}`,
              eventName: 'RuntimeRecovered',
              kind: 'idle',
              status: 'idle',
              summary: '연결 복구 · 현재 상태 확인 중',
              occurredAt: Date.now(),
              sequence: activity.sequence + 1,
            })
          } else {
            this.activities.set(activity.sessionId, activity)
          }
        }
      }
      for (const id of parsed.seenEventIds || []) {
        if (typeof id === 'string') this.seenEventIds.add(id)
      }
      if (recoveredTransientState) this.persist()
    } catch {
      // A corrupt optional activity cache must never block terminal recovery.
    }
  }

  private persist(): void {
    const state: PersistedActivityState = {
      version: 1,
      activities: this.list(),
      seenEventIds: [...this.seenEventIds],
    }
    const temporary = `${this.statePath}.tmp`
    writeFileSync(temporary, JSON.stringify(state), { encoding: 'utf8', mode: 0o600 })
    renameSync(temporary, this.statePath)
  }
}

function classify(input: HookIngestParams): AgentActivityKind | null {
  const event = input.eventName
  if (event === 'SessionStart') return 'started'
  if (event === 'SessionEnd') return 'idle'
  if (event === 'Stop' || event === 'agent-turn-complete') return 'attention'
  if (event === 'PermissionRequest' || event === 'Elicitation') return 'attention'
  if (event === 'StopFailure' || event === 'PostToolUseFailure' || event === 'PermissionDenied') return 'error'
  if (event === 'Notification') {
    const notificationType = input.payload.notification_type
    if (notificationType === 'permission_prompt' || notificationType === 'idle_prompt') return 'attention'
    return 'working'
  }
  if (WORKING_EVENTS.has(event)) return 'working'
  return null
}

const WORKING_EVENTS = new Set([
  'UserPromptSubmit',
  'PreToolUse',
  'PostToolUse',
  'SubagentStart',
  'SubagentStop',
  'PreCompact',
  'ConfigChange',
  'WorktreeCreate',
  'WorktreeRemove',
  'TaskCompleted',
])

function statusForKind(kind: AgentActivityKind): Exclude<SessionStatus, 'exited'> {
  if (kind === 'attention' || kind === 'error') return 'attention'
  if (kind === 'idle' || kind === 'started') return 'idle'
  return 'working'
}

function summarize(input: HookIngestParams, kind: AgentActivityKind): string {
  const tool = typeof input.payload.tool_name === 'string' ? clean(input.payload.tool_name, 60) : ''
  if (input.eventName === 'PermissionRequest') return tool ? `${tool} 권한 확인 필요` : '권한 확인 필요'
  if (input.eventName === 'Notification') {
    return kind === 'attention' ? '사용자 확인 필요' : '에이전트 알림'
  }
  if (input.eventName === 'Stop' || input.eventName === 'agent-turn-complete') return '응답 완료 · 확인 가능'
  if (kind === 'error') return tool ? `${tool} 실행 오류` : '에이전트 실행 오류'
  if (input.eventName === 'SessionStart') return '에이전트 세션 연결됨'
  if (input.eventName === 'SessionEnd') return '에이전트 세션 종료됨'
  if (tool) return `${tool} 실행 중`
  return clean(input.eventName, 80) || '에이전트 활동'
}

function clean(value: unknown, maxLength: number): string {
  return typeof value === 'string'
    ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, maxLength)
    : ''
}

function normalizeTimestamp(value: number): number | null {
  const now = Date.now()
  return Number.isFinite(value) && value > now - 86_400_000 && value < now + 60_000 ? value : null
}
