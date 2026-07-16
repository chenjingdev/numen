#!/usr/bin/env node

import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createConnection } from 'node:net'

const MAX_INPUT_BYTES = 512 * 1024
const mode = process.argv[2]
const provider = mode === 'claude' ? 'claude' : mode === 'codex' || mode === 'codex-notify' ? 'codex' : null

if (!provider) process.exit(0)
const numenSessionId = process.env.NUMEN_SESSION_ID
if (!numenSessionId || !/^[a-z0-9-]{4,64}$/.test(numenSessionId)) process.exit(0)

try {
  const raw = mode === 'codex-notify'
    ? process.argv.at(-1) || ''
    : await readStdin()
  const payload = parseObject(raw)
  if (!payload) process.exit(0)

  const eventName = stringValue(payload.hook_event_name)
    || stringValue(payload.type)
    || 'Unknown'
  const request = {
    v: 1,
    t: 'req',
    id: randomUUID(),
    method: 'activity.ingest',
    params: {
      version: 1,
      provider,
      transport: mode === 'codex-notify' ? 'legacy-notify-argv' : 'lifecycle-stdin',
      eventId: randomUUID(),
      sessionId: numenSessionId,
      eventName,
      occurredAt: Date.now(),
      // Numen intentionally excludes prompts, tool inputs/responses, transcripts,
      // and assistant messages. Hooks supply state, not a second conversation log.
      payload: selectMetadata(payload),
    },
  }
  await send(request)
} catch (error) {
  if (process.env.NUMEN_HOOK_DEBUG === '1') process.stderr.write(`${String(error)}\n`)
}

// Hooks are observability-only and must never block or alter the agent flow.
process.exit(0)

async function readStdin() {
  const chunks = []
  let size = 0
  for await (const chunk of process.stdin) {
    size += chunk.length
    if (size > MAX_INPUT_BYTES) throw new Error('Numen hook input is too large')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks).toString('utf8')
}

function parseObject(value) {
  try {
    const parsed = JSON.parse(value)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null
  } catch {
    return null
  }
}

function selectMetadata(payload) {
  const allowed = [
    'hook_event_name',
    'type',
    'source',
    'reason',
    'tool_name',
    'tool_use_id',
    'turn_id',
    'agent_id',
    'agent_type',
    'notification_type',
    'permission_mode',
    'trigger',
    'model',
    'client',
  ]
  return Object.fromEntries(allowed.flatMap((key) => {
    const value = payload[key]
    return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
      ? [[key, value]]
      : []
  }))
}

function send(request) {
  const configuredSocket = process.env.NUMEN_HOOK_SOCKET
  const socketPath = configuredSocket?.endsWith('numend-hook.sock')
    ? configuredSocket
    : defaultSocketPath()
  if (!socketPath) return Promise.resolve()
  return new Promise((resolve) => {
    const socket = createConnection(socketPath)
    let settled = false
    const finish = () => {
      if (settled) return
      settled = true
      socket.destroy()
      resolve()
    }
    socket.once('connect', () => socket.end(`${JSON.stringify(request)}\n`))
    socket.once('data', finish)
    socket.once('error', finish)
    socket.once('close', finish)
    socket.setTimeout(250, finish)
  })
}

function defaultSocketPath() {
  if (process.platform === 'darwin') {
    return join(homedir(), 'Library', 'Application Support', 'numen', 'runtime-v1', 'numend-hook.sock')
  }
  if (process.platform === 'linux') {
    return join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'numen', 'runtime-v1', 'numend-hook.sock')
  }
  return null
}

function stringValue(value) {
  return typeof value === 'string' && value.length > 0 ? value : ''
}
