import type { TerminalDataEvent } from '../../shared/contracts'

type Listener = (event: TerminalDataEvent) => void

const listeners = new Set<Listener>()
let stopBridge: (() => void) | null = null

export function startTerminalEvents(): () => void {
  if (!stopBridge) {
    stopBridge = window.numen.terminal.onData((event) => {
      for (const listener of listeners) listener(event)
    })
  }
  return () => {
    if (listeners.size === 0 && stopBridge) {
      stopBridge()
      stopBridge = null
    }
  }
}

export function subscribeTerminalEvents(listener: Listener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
