// @vitest-environment node

import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { HookIngestParams } from '../shared/runtimeProtocol'
import { ActivityRegistry } from './ActivityRegistry'

const directories: string[] = []

afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true })
})

function fixture(overrides: Partial<HookIngestParams> = {}): HookIngestParams {
  return {
    version: 1,
    provider: 'claude',
    transport: 'lifecycle-stdin',
    eventId: 'event-1',
    sessionId: 'session-1',
    agentSessionId: 'agent-private-id',
    eventName: 'PermissionRequest',
    cwd: '/tmp/work',
    occurredAt: Date.now(),
    payload: {
      tool_name: 'Bash',
      prompt: 'must not persist',
      tool_input: 'must not persist',
    },
    ...overrides,
  }
}

function registry(): { statePath: string; value: ActivityRegistry } {
  const directory = mkdtempSync(join(tmpdir(), 'numen-activity-'))
  directories.push(directory)
  const statePath = join(directory, 'activity.json')
  return { statePath, value: new ActivityRegistry(statePath) }
}

describe('ActivityRegistry', () => {
  it('maps permission requests to attention and deduplicates event ids', () => {
    const { value } = registry()
    const first = value.ingest('session-1', fixture())

    expect(first).toMatchObject({ status: 'attention', summary: 'Bash 권한 확인 필요', sequence: 1 })
    expect(value.ingest('session-1', fixture())).toBeNull()
  })

  it('persists only compact metadata and restores attention', () => {
    const { statePath, value } = registry()
    value.ingest('session-1', fixture())

    const serialized = readFileSync(statePath, 'utf8')
    expect(serialized).not.toContain('must not persist')
    expect(new ActivityRegistry(statePath).statusFor('session-1')).toBe('attention')
  })

  it('acknowledges attention without changing process truth', () => {
    const { value } = registry()
    value.ingest('session-1', fixture())

    expect(value.acknowledge('session-1')).toMatchObject({ status: 'idle', summary: '확인됨', sequence: 2 })
  })

  it('does not restore a stale working claim after the runtime was offline', () => {
    const { statePath, value } = registry()
    value.ingest('session-1', fixture({ eventName: 'PreToolUse' }))

    expect(new ActivityRegistry(statePath).list()[0]).toMatchObject({
      eventName: 'RuntimeRecovered',
      status: 'idle',
      summary: '연결 복구 · 현재 상태 확인 중',
      sequence: 2,
    })
  })

  it('keeps attention when an unknown or stale event arrives', () => {
    const { value } = registry()
    const attention = value.ingest('session-1', fixture())!

    expect(value.ingest('session-1', fixture({
      eventId: 'event-unknown',
      eventName: 'Unknown',
      occurredAt: attention.occurredAt + 1,
    }))).toBeNull()
    expect(value.ingest('session-1', fixture({
      eventId: 'event-stale',
      eventName: 'PreToolUse',
      occurredAt: attention.occurredAt - 1,
    }))).toBeNull()
    expect(value.ingest('session-1', fixture({
      eventId: 'event-out-of-range',
      eventName: 'PreToolUse',
      occurredAt: 0,
    }))).toBeNull()
    expect(value.statusFor('session-1')).toBe('attention')
  })
})
