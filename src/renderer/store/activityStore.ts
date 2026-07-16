import { create } from 'zustand'
import { lastMeaningfulLine } from '../lib/ansi'

interface ActivityState {
  lastOutput: Record<string, string>
  lastActivity: Record<string, number>
}

interface PendingActivity {
  output: string
  timestamp: number
}

const pending = new Map<string, PendingActivity>()
let flushTimer: ReturnType<typeof setTimeout> | null = null

export const useActivityStore = create<ActivityState>(() => ({
  lastOutput: {},
  lastActivity: {},
}))

/** Terminal output is transient and intentionally never touches localStorage. */
export function queueTerminalActivity(id: string, data: string): void {
  pending.set(id, { output: lastMeaningfulLine(data), timestamp: Date.now() })
  if (flushTimer) return
  flushTimer = setTimeout(flushActivity, 120)
}

export function forgetTerminalActivity(id: string): void {
  pending.delete(id)
  useActivityStore.setState((state) => {
    const lastOutput = { ...state.lastOutput }
    const lastActivity = { ...state.lastActivity }
    delete lastOutput[id]
    delete lastActivity[id]
    return { lastOutput, lastActivity }
  })
}

function flushActivity(): void {
  flushTimer = null
  if (pending.size === 0) return
  const batch = [...pending.entries()]
  pending.clear()
  useActivityStore.setState((state) => {
    const lastOutput = { ...state.lastOutput }
    const lastActivity = { ...state.lastActivity }
    for (const [id, activity] of batch) {
      lastOutput[id] = activity.output
      lastActivity[id] = activity.timestamp
    }
    return { lastOutput, lastActivity }
  })
}
