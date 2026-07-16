// @vitest-environment node

import { describe, expect, it } from 'vitest'
import type { TerminalDataEvent } from '../shared/contracts'
import { TerminalStream } from './TerminalStream'

describe('TerminalStream', () => {
  it('assigns monotonic cursors and replays only the missing suffix', async () => {
    const events: TerminalDataEvent[] = []
    let resolveFirst: (() => void) | null = null
    const first = new Promise<void>((resolve) => { resolveFirst = resolve })
    const stream = new TerminalStream({ cols: 80, rows: 24 }, 'session-1', (event) => {
      events.push(event)
      resolveFirst?.()
    })

    stream.ingest('hello\r\n')
    await first

    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({ sessionId: 'session-1', seq: 1, data: 'hello\r\n' })
    expect(stream.baseline({ streamId: stream.streamId, seq: 0 })).toEqual({
      kind: 'replay',
      cursor: { streamId: stream.streamId, seq: 1 },
      events,
    })
    stream.dispose()
  })

  it('serializes a headless snapshot when the stream identity changed', async () => {
    let resolveOutput: (() => void) | null = null
    const output = new Promise<void>((resolve) => { resolveOutput = resolve })
    const stream = new TerminalStream({ cols: 40, rows: 12 }, 'session-1', () => resolveOutput?.())
    stream.ingest('snapshot marker')
    await output

    const baseline = stream.baseline({ streamId: 'old-runtime-stream', seq: 9 })
    expect(baseline.kind).toBe('snapshot')
    if (baseline.kind === 'snapshot') {
      expect(baseline.geometry).toEqual({ cols: 40, rows: 12 })
      expect(baseline.data).toContain('snapshot marker')
    }
    stream.dispose()
  })
})
