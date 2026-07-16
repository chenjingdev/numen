import { useEffect, useRef } from 'react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { WebLinksAddon } from '@xterm/addon-web-links'
import { subscribeTerminalEvents } from '../lib/terminalEvents'

interface TerminalSurfaceProps {
  sessionId: string
  label: string
  active: boolean
  selected: boolean
  onSelect: (sessionId: string) => void
}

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
      // Glass belongs to surrounding chrome; transparent xterm composition is
      // needlessly expensive when many sessions are visible.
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
          // A card may be between layout states. ResizeObserver retries after it
          // settles; duplicate grid sizes are suppressed above.
        }
      }, delay)
    }
    requestFitRef.current = fitAndResize

    const resizeObserver = new ResizeObserver(() => fitAndResize())
    resizeObserver.observe(host)
    const input = terminal.onData((data) => window.numen.terminal.write(sessionId, data))

    // Hold live bytes behind the attach barrier. Otherwise output that arrives
    // during the IPC round-trip can be painted before an older capture snapshot.
    let streamReady = false
    const pending: string[] = []
    const flushPending = () => {
      if (disposed) return
      const batch = pending.splice(0).join('')
      if (batch) terminal.write(batch, flushPending)
      else streamReady = true
    }
    const stopStream = subscribeTerminalEvents((event) => {
      if (event.sessionId !== sessionId) return
      if (streamReady) terminal.write(event.data)
      else pending.push(event.data)
    })

    void window.numen.terminal.attach(sessionId).then(({ snapshot }) => {
      if (disposed) return
      if (snapshot) terminal.write(snapshot, flushPending)
      else flushPending()
      fitAndResize(0)
    }).catch((error: unknown) => {
      if (!disposed) terminal.writeln(`\r\n\x1b[31mNumen could not attach: ${String(error)}\x1b[0m`)
    })

    return () => {
      disposed = true
      if (resizeTimer) clearTimeout(resizeTimer)
      requestFitRef.current = () => undefined
      terminalRef.current = null
      resizeObserver.disconnect()
      input.dispose()
      stopStream()
      terminal.dispose()
    }
  }, [sessionId])

  useEffect(() => {
    if (terminalRef.current) terminalRef.current.options.screenReaderMode = active && selected
    if (!active) return
    // Width/height animate between projections. Fit once after the transition,
    // and focus only the selected session instead of whichever mounts last.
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
      onFocusCapture={() => onSelect(sessionId)}
    />
  )
}
