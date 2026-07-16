import { execFileSync, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import * as pty from 'node-pty'
import type { IPty } from 'node-pty'
import type {
  CreateTerminalOptions,
  TerminalSession,
} from '../shared/contracts'

const SESSION_PREFIX = 'numen-'
const SESSION_ID = /^[a-z0-9-]{4,64}$/
const TMUX_SERVER = 'numen'
interface AttachedClient {
  process: IPty
}

export interface TerminalOutputChunk {
  sessionId: string
  data: string
}

export class TerminalBroker {
  private readonly clients = new Map<string, AttachedClient>()
  private readonly tmuxPath: string | null

  constructor(private readonly publish: (event: TerminalOutputChunk) => void) {
    this.tmuxPath = resolveTmuxPath()
  }

  available(): boolean {
    return this.tmuxPath !== null
  }

  /** One tmux process returns metadata for every Numen session. */
  list(): TerminalSession[] {
    if (!this.tmuxPath) return []
    const format = [
      '#{session_name}',
      '#{session_attached}',
      '#{session_created}',
      '#{pane_current_path}',
      '#{pane_current_command}',
      '#{pane_dead}',
      '#{@numen_title}',
    ].join('\t')
    const result = spawnSync(
      this.tmuxPath,
      tmuxArgs(['list-panes', '-a', '-F', format]),
      { encoding: 'utf8', env: terminalEnvironment(), timeout: 1500 },
    )
    if (result.status !== 0) return []

    const seen = new Set<string>()
    const sessions: TerminalSession[] = []
    for (const line of result.stdout.split('\n').filter(Boolean)) {
      const [name, attached, created, cwd, command, dead, title] = line.split('\t')
      if (!name?.startsWith(SESSION_PREFIX) || seen.has(name)) continue
      seen.add(name)
      sessions.push({
        id: name.slice(SESSION_PREFIX.length),
        title: title || `Terminal ${name.slice(-4)}`,
        cwd: cwd || homedir(),
        command: command || 'shell',
        status: dead === '1' ? 'exited' : 'working',
        attachedClients: Number(attached) || 0,
        createdAt: (Number(created) || 0) * 1000,
      })
    }
    return sessions.sort((a, b) => a.createdAt - b.createdAt)
  }

  create(options: CreateTerminalOptions = {}): TerminalSession {
    this.assertAvailable()
    assertCreateOptions(options)
    const id = randomUUID().slice(0, 8)
    const cwd = options.cwd?.trim() || homedir()
    const name = sessionName(id)
    const title = cleanTitle(options.title || `Terminal ${this.list().length + 1}`)
    let created = false

    try {
      this.run(['new-session', '-d', '-s', name, '-c', cwd, '-e', `NUMEN_SESSION_ID=${id}`])
      created = true
      this.run(['set-window-option', '-t', name, 'remain-on-exit', 'on'])
      this.run(['set-window-option', '-t', name, 'window-size', 'manual'])
      this.run(['resize-window', '-t', name, '-x', '120', '-y', '34'])
      this.run(['set-option', '-t', name, 'status', 'off'])
      this.run(['set-option', '-t', name, '@numen_title', title])
      return this.describe(id)
    } catch (error) {
      if (created) {
        spawnSync(this.tmuxPath!, tmuxArgs(['kill-session', '-t', name]), {
          env: terminalEnvironment(),
          timeout: 1500,
        })
      }
      throw error
    }
  }

  attach(id: string): TerminalSession {
    this.assertId(id)
    if (!this.sessionExists(id)) throw new Error('Terminal session no longer exists')
    const session = this.describe(id)
    this.ensureClient(id)
    return session
  }

  write(id: string, data: string): void {
    this.assertId(id)
    if (typeof data !== 'string' || data.length > 1_000_000) throw new Error('Invalid terminal input')
    this.ensureClient(id).process.write(data)
  }

  resize(id: string, cols: number, rows: number): void {
    this.assertId(id)
    if (!Number.isFinite(cols) || !Number.isFinite(rows)) throw new Error('Invalid terminal geometry')
    const safeCols = Math.max(20, Math.min(500, Math.floor(cols)))
    const safeRows = Math.max(6, Math.min(240, Math.floor(rows)))
    this.ensureClient(id).process.resize(safeCols, safeRows)
    this.run(['resize-window', '-t', sessionName(id), '-x', String(safeCols), '-y', String(safeRows)])
  }

  /** Drop Numen's viewer PTY without signaling the tmux-owned job. */
  detach(id: string): void {
    this.assertId(id)
    const client = this.clients.get(id)
    if (!client) return
    this.clients.delete(id)
    client.process.kill()
  }

  rename(id: string, title: string): TerminalSession {
    this.assertId(id)
    if (typeof title !== 'string') throw new Error('Invalid terminal title')
    this.run(['set-option', '-t', sessionName(id), '@numen_title', cleanTitle(title)])
    return this.describe(id)
  }

  close(id: string): void {
    this.assertId(id)
    this.assertAvailable()
    const client = this.clients.get(id)
    if (client) {
      this.clients.delete(id)
      client.process.kill()
    }
    const result = spawnSync(this.tmuxPath!, tmuxArgs(['kill-session', '-t', sessionName(id)]), {
      encoding: 'utf8',
      env: terminalEnvironment(),
      timeout: 1500,
    })
    if (result.status !== 0 && !String(result.stderr).includes("can't find session")) {
      throw new Error(String(result.stderr || 'Unable to close terminal session').trim())
    }
  }

  /** Detach viewer clients. The dedicated tmux server and children survive. */
  detachAll(): void {
    for (const id of [...this.clients.keys()]) this.detach(id)
  }

  private describe(id: string): TerminalSession {
    this.assertId(id)
    if (!this.sessionExists(id)) throw new Error('Terminal session no longer exists')
    const format = [
      '#{pane_current_path}',
      '#{pane_current_command}',
      '#{pane_dead}',
      '#{session_attached}',
      '#{session_created}',
      '#{@numen_title}',
    ].join('\t')
    const [cwd, command, dead, attached, created, title] = this.run([
      'list-panes', '-t', sessionName(id), '-F', format,
    ]).trimEnd().split('\n')[0].split('\t')

    return {
      id,
      title: title || `Terminal ${id.slice(0, 4)}`,
      cwd: cwd || homedir(),
      command: command || 'shell',
      // A live shell-looking command may still be running a child script. Until
      // hooks exist, "connected" is the only honest live state.
      status: dead === '1' ? 'exited' : 'working',
      attachedClients: Number(attached) || 0,
      createdAt: (Number(created) || 0) * 1000,
    }
  }

  private ensureClient(id: string): AttachedClient {
    const existing = this.clients.get(id)
    if (existing) return existing
    this.assertAvailable()
    if (!this.sessionExists(id)) throw new Error('Terminal session no longer exists')
    this.run(['set-window-option', '-t', sessionName(id), 'window-size', 'manual'])

    const process = pty.spawn(this.tmuxPath!, tmuxArgs(['attach-session', '-t', sessionName(id)]), {
      name: 'xterm-256color',
      cols: 120,
      rows: 34,
      cwd: homedir(),
      env: terminalEnvironment(),
    })
    const client: AttachedClient = { process }
    this.clients.set(id, client)

    process.onData((data) => this.publish({ sessionId: id, data }))
    process.onExit(() => {
      if (this.clients.get(id)?.process === process) this.clients.delete(id)
      // No tight respawn loop. A renderer attach or input operation reconnects
      // on demand while the tmux-owned process continues independently.
    })
    return client
  }

  private sessionExists(id: string): boolean {
    if (!this.tmuxPath) return false
    return spawnSync(this.tmuxPath, tmuxArgs(['has-session', '-t', sessionName(id)]), {
      env: terminalEnvironment(),
      timeout: 1500,
    }).status === 0
  }

  private run(args: string[]): string {
    this.assertAvailable()
    return execFileSync(this.tmuxPath!, tmuxArgs(args), {
      encoding: 'utf8',
      env: terminalEnvironment(),
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 2000,
      maxBuffer: 2 * 1024 * 1024,
    })
  }

  private assertAvailable(): void {
    if (!this.tmuxPath) {
      throw new Error('Numen needs tmux to keep terminal sessions alive. Install tmux and restart Numen.')
    }
  }

  private assertId(id: string): void {
    if (typeof id !== 'string' || !SESSION_ID.test(id)) throw new Error('Invalid terminal session id')
  }
}

function tmuxArgs(args: string[]): string[] {
  // The dedicated server must not inherit pane/window indices or key policies
  // from the user's interactive tmux configuration.
  return ['-f', '/dev/null', '-L', TMUX_SERVER, ...args]
}

function sessionName(id: string): string {
  return `${SESSION_PREFIX}${id}`
}

function cleanTitle(title: string): string {
  return title.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 80) || 'Terminal'
}

function assertCreateOptions(options: CreateTerminalOptions): void {
  if (!options || typeof options !== 'object') throw new Error('Invalid terminal options')
  if (options.cwd !== undefined && typeof options.cwd !== 'string') throw new Error('Invalid working directory')
  if (options.title !== undefined && typeof options.title !== 'string') throw new Error('Invalid terminal title')
}

function resolveTmuxPath(): string | null {
  const candidates = [
    process.env.NUMEN_TMUX_PATH,
    '/opt/homebrew/bin/tmux',
    '/usr/local/bin/tmux',
    '/usr/bin/tmux',
  ].filter((value): value is string => Boolean(value))
  for (const candidate of candidates) if (existsSync(candidate)) return candidate

  const lookup = spawnSync('/usr/bin/env', ['which', 'tmux'], {
    encoding: 'utf8',
    env: terminalEnvironment(),
  })
  const found = lookup.status === 0 ? lookup.stdout.trim() : ''
  return found && existsSync(found) ? found : null
}

function terminalEnvironment(): Record<string, string> {
  return {
    ...process.env,
    PATH: [
      '/opt/homebrew/bin',
      '/usr/local/bin',
      '/usr/bin',
      '/bin',
      '/usr/sbin',
      '/sbin',
      process.env.PATH,
    ].filter(Boolean).join(':'),
    TERM: 'xterm-256color',
    COLORTERM: 'truecolor',
    NUMEN_SESSION: '1',
  } as Record<string, string>
}
