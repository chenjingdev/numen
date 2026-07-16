import type { TerminalDataEvent, TerminalResetEvent } from '../../shared/contracts'

type Listener = (event: TerminalDataEvent) => void
type ResetListener = (event: TerminalResetEvent) => void

const listeners = new Set<Listener>()
const resetListeners = new Set<ResetListener>()
let stopBridge: (() => void) | null = null
let stopResetBridge: (() => void) | null = null

export function startTerminalEvents(): () => void {
  if (!stopBridge) {
    stopBridge = window.numen.terminal.onData((event) => {
      for (const listener of listeners) listener(event)
    })
  }
  if (!stopResetBridge) {
    stopResetBridge = window.numen.terminal.onReset((event) => {
      for (const listener of resetListeners) listener(event)
    })
  }
  return () => {
    if (listeners.size === 0 && resetListeners.size === 0 && stopBridge) {
      stopBridge()
      stopBridge = null
    }
    if (listeners.size === 0 && resetListeners.size === 0 && stopResetBridge) {
      stopResetBridge()
      stopResetBridge = null
    }
  }
}

export function subscribeTerminalEvents(listener: Listener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function subscribeTerminalResets(listener: ResetListener): () => void {
  resetListeners.add(listener)
  return () => resetListeners.delete(listener)
}
