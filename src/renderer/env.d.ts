import type { NumenBridge } from '../shared/contracts'

declare global {
  interface Window {
    numen: NumenBridge
  }
}

export {}
