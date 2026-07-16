import { useEffect, useRef } from 'react'
import { FitAddon } from '@xterm/addon-fit'
import { WebLinksAddon } from '@xterm/addon-web-links'
import { Terminal } from '@xterm/xterm'
import type {
  StreamCursor,
  TerminalBaseline,
  TerminalDataEvent,
  TerminalGeometry,
} from '../../shared/contracts'
import { subscribeTerminalEvents, subscribeTerminalResets } from '../lib/terminalEvents'

interface TerminalSurfaceProps {
  sessionId: string
  label: string
  active: boolean
  selected: boolean
  onSelect: () => void
}

const MAX_PENDING_EVENTS = 2048
const MAX_PENDING_CHARS = 1_000_000
const INITIAL_RETRY_MS = 250
const MAX_RETRY_MS = 4000

export function TerminalSurface({ sessionId, label, active, selected, onSelect }: TerminalSurfaceProps) {
  const hostRef = useRef<HTMLDivElement>(null)
  const terminalRef = useRef<Terminal | null>(null)
  const activeRef = useRef(active)
  const requestFitRef = useRef<(delay?: number) => void>(() => undefined)
  activeRef.current = active

  useEffect(() => {
    const host = hostRef.current
    if (!host) return

    const terminal = new Terminal({
      allowTransparency: false,
      convertEol: false,
      cursorBlink: true,
      cursorStyle: 'bar',
      cursorWidth: 1,
      fontFamily: 'SFMono-Regular, Cascadia Code, Menlo, monospace',
      fontSize: 12.5,
      fontWeight: '400',
      letterSpacing: 0,
      lineHeight: 1.22,
      minimumContrastRatio: 4.5,
      screenReaderMode: active && selected,
      scrollback: 10_000,
      smoothScrollDuration: 80,
      theme: {
        background: '#141310',
        foreground: '#dedbd5',
        cursor: '#d7c8a6',
        cursorAccent: '#141310',
        selectionBackground: 'rgba(119, 174, 254, 0.28)',
        black: '#1a1917',
        red: '#ff6b61',
        green: '#62d58b',
        yellow: '#e7bc62',
        blue: '#77aefe',
        magenta: '#c99bdf',
        cyan: '#68ccd1',
        white: '#d8d5cf',
        brightBlack: '#77736c',
        brightRed: '#ff8a82',
        brightGreen: '#83e0a2',
        brightYellow: '#f0ce82',
        brightBlue: '#9bc4ff',
        brightMagenta: '#ddb6ee',
        brightCyan: '#8ee0e4',
        brightWhite: '#f4f1ec',
      },
    })
    terminalRef.current = terminal
    const fit = new FitAddon()
    terminal.loadAddon(fit)
    terminal.loadAddon(new WebLinksAddon())
    terminal.attachCustomWheelEventHandler((event) => !(event.metaKey || event.ctrlKey))
    terminal.open(host)

    let disposed = false
    let resizeTimer: ReturnType<typeof setTimeout> | null = null
    let lastCols = 0
    let lastRows = 0
    let cursor: StreamCursor | null = null
    let streamReady = false
    let attachGeneration = 0
    let recoveryInFlight = false
    let recoveryRetryTimer: ReturnType<typeof setTimeout> | null = null
    let recoveryRetryMs = INITIAL_RETRY_MS
    let pendingChars = 0
    let pendingOverflowed = false
    const pending: TerminalDataEvent[] = []

    const currentGeometry = (): TerminalGeometry => {
      try {
        fit.fit()
      } catch {
        // The initial card may still be settling; xterm's defaults are valid.
      }
      return {
        cols: Math.max(20, terminal.cols || 80),
        rows: Math.max(6, terminal.rows || 24),
      }
    }

    const fitAndResize = (delay = 55) => {
      if (resizeTimer) clearTimeout(resizeTimer)
      resizeTimer = setTimeout(() => {
        resizeTimer = null
        if (disposed || !activeRef.current || host.clientWidth < 40 || host.clientHeight < 40) return
        try {
          fit.fit()
          if (terminal.cols !== lastCols || terminal.rows !== lastRows) {
            lastCols = terminal.cols
            lastRows = terminal.rows
            window.numen.terminal.resize(sessionId, terminal.cols, terminal.rows)
          }
        } catch {
          // ResizeObserver retries when a representation transition settles.
        }
      }, delay)
    }
    requestFitRef.current = fitAndResize

    const applyEvent = (event: TerminalDataEvent): boolean => {
      if (!cursor || event.streamId !== cursor.streamId || event.seq !== cursor.seq + 1) return false
      cursor = { streamId: event.streamId, seq: event.seq }
      terminal.write(event.data)
      return true
    }

    const queuePending = (event: TerminalDataEvent) => {
      pending.push(event)
      pendingChars += event.data.length
      while (pending.length > MAX_PENDING_EVENTS || pendingChars > MAX_PENDING_CHARS) {
        const removed = pending.shift()
        if (!removed) break
        pendingChars -= removed.data.length
        pendingOverflowed = true
      }
    }

    const drainPending = (): boolean => {
      if (!cursor) return false
      if (pendingOverflowed) {
        pending.length = 0
        pendingChars = 0
        pendingOverflowed = false
        return false
      }
      const relevant = pending
        .splice(0)
        .filter((event) => event.streamId === cursor?.streamId && event.seq > (cursor?.seq ?? 0))
        .sort((a, b) => a.seq - b.seq)
      pendingChars = 0
      for (const event of relevant) {
        if (!applyEvent(event)) return false
      }
      return true
    }

    const finishBaseline = (baseline: TerminalBaseline, generation: number) => {
      if (disposed || generation !== attachGeneration) return
      if (baseline.kind === 'replay') {
        for (const event of baseline.events) {
          if (!cursor || !applyEvent(event)) {
            recoveryInFlight = false
            void recover(undefined)
            return
          }
        }
        cursor = baseline.cursor
        if (!drainPending()) {
          recoveryInFlight = false
          void recover(cursor ?? undefined)
          return
        }
        streamReady = true
        recoveryInFlight = false
        recoveryRetryMs = INITIAL_RETRY_MS
        return
      }

      terminal.reset()
      terminal.resize(baseline.geometry.cols, baseline.geometry.rows)
      cursor = baseline.cursor
      const afterSnapshot = () => {
        if (disposed || generation !== attachGeneration) return
        if (!drainPending()) {
          recoveryInFlight = false
          void recover(cursor ?? undefined)
          return
        }
        streamReady = true
        recoveryInFlight = false
        recoveryRetryMs = INITIAL_RETRY_MS
        fitAndResize(0)
      }
      if (baseline.data) terminal.write(baseline.data, afterSnapshot)
      else afterSnapshot()
    }

    const recover = async (recoveryCursor?: StreamCursor) => {
      if (disposed || recoveryInFlight) return
      if (recoveryRetryTimer) clearTimeout(recoveryRetryTimer)
      recoveryRetryTimer = null
      recoveryInFlight = true
      streamReady = false
      const generation = ++attachGeneration
      try {
        const result = await window.numen.terminal.attach(sessionId, currentGeometry(), recoveryCursor)
        finishBaseline(result.baseline, generation)
      } catch (error) {
        recoveryInFlight = false
        if (!disposed && generation === attachGeneration) {
          console.warn('[terminal:attach]', error)
          const delay = recoveryRetryMs
          recoveryRetryMs = Math.min(MAX_RETRY_MS, recoveryRetryMs * 2)
          recoveryRetryTimer = setTimeout(() => {
            recoveryRetryTimer = null
            void recover(recoveryCursor)
          }, delay)
        }
      }
    }

    const resizeObserver = new ResizeObserver(() => fitAndResize())
    resizeObserver.observe(host)
    const input = terminal.onData((data) => window.numen.terminal.write(sessionId, data))
    const stopStream = subscribeTerminalEvents((event) => {
      if (event.sessionId !== sessionId) return
      if (!streamReady) {
        queuePending(event)
        return
      }
      if (!applyEvent(event)) {
        queuePending(event)
        const sameStream = cursor?.streamId === event.streamId
        void recover(sameStream ? cursor ?? undefined : undefined)
      }
    })
    const stopResets = subscribeTerminalResets((event) => {
      if (!event.sessionIds.includes(sessionId)) return
      pending.length = 0
      pendingChars = 0
      pendingOverflowed = false
      recoveryInFlight = false
      const canReplay = event.reason === 'sequence-gap' ? cursor ?? undefined : undefined
      void recover(canReplay)
    })

    void recover(undefined)

    return () => {
      disposed = true
      if (resizeTimer) clearTimeout(resizeTimer)
      if (recoveryRetryTimer) clearTimeout(recoveryRetryTimer)
      requestFitRef.current = () => undefined
      terminalRef.current = null
      resizeObserver.disconnect()
      input.dispose()
      stopStream()
      stopResets()
      window.numen.terminal.detach(sessionId)
      terminal.dispose()
    }
  }, [sessionId])

  useEffect(() => {
    if (terminalRef.current) terminalRef.current.options.screenReaderMode = active && selected
    if (!active) return
    const timer = setTimeout(() => {
      requestFitRef.current(0)
      if (selected) terminalRef.current?.focus()
    }, 200)
    return () => clearTimeout(timer)
  }, [active, selected])

  return (
    <div
      ref={hostRef}
      className="terminal-host"
      data-active={active}
      data-terminal-session={sessionId}
      role="region"
      aria-label={`${label} terminal`}
      aria-hidden={!active}
      onFocusCapture={onSelect}
    />
  )
}
