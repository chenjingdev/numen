// @vitest-environment node

import { describe, expect, it } from 'vitest'
import type { TerminalDataEvent } from '../shared/contracts'
import { ReplayBuffer } from './ReplayBuffer'

const event = (seq: number, data = `event-${seq}`): TerminalDataEvent => ({
  sessionId: 'session-1',
  streamId: 'stream-1',
  seq,
  data,
})

describe('ReplayBuffer', () => {
  it('returns a contiguous suffix after a retained cursor', () => {
    const replay = new ReplayBuffer(8, 1024)
    replay.push(event(1))
    replay.push(event(2))
    replay.push(event(3))

    expect(replay.replayAfter({ streamId: 'stream-1', seq: 1 }, 3)).toEqual([event(2), event(3)])
    expect(replay.replayAfter({ streamId: 'stream-1', seq: 3 }, 3)).toEqual([])
  })

  it('requires a snapshot when the cursor fell behind eviction', () => {
    const replay = new ReplayBuffer(2, 1024)
    replay.push(event(1))
    replay.push(event(2))
    replay.push(event(3))

    expect(replay.replayAfter({ streamId: 'stream-1', seq: 0 }, 3)).toBeNull()
    expect(replay.replayAfter({ streamId: 'stream-1', seq: 1 }, 3)).toEqual([event(2), event(3)])
  })

  it('enforces a byte cap without touching the producer', () => {
    const replay = new ReplayBuffer(100, 12)
    replay.push(event(1, '12345678'))
    replay.push(event(2, 'abcdefgh'))

    expect(replay.sizeBytes).toBeLessThanOrEqual(12)
    expect(replay.replayAfter({ streamId: 'stream-1', seq: 0 }, 2)).toBeNull()
  })
})
