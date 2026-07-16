import type { StreamCursor, TerminalDataEvent } from '../shared/contracts'

export class ReplayBuffer {
  private readonly events: TerminalDataEvent[] = []
  private byteLength = 0

  constructor(
    private readonly maxEvents = 2048,
    private readonly maxBytes = 1024 * 1024,
  ) {}

  push(event: TerminalDataEvent): void {
    this.events.push(event)
    this.byteLength += Buffer.byteLength(event.data, 'utf8')
    while (this.events.length > this.maxEvents || this.byteLength > this.maxBytes) {
      const removed = this.events.shift()
      if (!removed) break
      this.byteLength -= Buffer.byteLength(removed.data, 'utf8')
    }
  }

  replayAfter(cursor: StreamCursor, latestSeq: number): TerminalDataEvent[] | null {
    const first = this.events[0]
    const oldestSeq = first?.seq ?? latestSeq + 1
    if (cursor.seq > latestSeq || cursor.seq < oldestSeq - 1) return null
    return this.events.filter((event) => event.seq > cursor.seq)
  }

  clear(): void {
    this.events.length = 0
    this.byteLength = 0
  }

  get sizeBytes(): number {
    return this.byteLength
  }
}
