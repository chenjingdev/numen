# Numen architecture

## Process ownership

A Numen card is a view of a durable session. It never owns the shell or coding
agent shown inside it.

```text
shell / coding agent
        │ owned by
dedicated tmux session                 survives Numen exit and renderer reload
        │ temporary PTY attachment
numend utility process
        ├── headless xterm             canonical screen snapshot
        ├── (streamId, seq) events     ordered live output
        ├── bounded replay ring        reconnect inside one runtime generation
        └── activity registry          compact hook metadata only
        │ versioned local control + hook sockets
Electron main process                  capability and confirmation boundary
        │ typed, subscribed IPC
React renderer
        ├── Terminal mode              full xterm projection
        └── Node mode                  compact activity projection
```

The current macOS slice starts `numend` as an Electron utility process, so the
runtime service exits with the app. The dedicated tmux server (`tmux -f
/dev/null -L numen`) remains the durable job host. Closing or hiding a card and
switching Terminal/Node modes only change viewers. The only operation that maps
to `tmux kill-session` is the explicit terminate action confirmed by a native
main-process dialog.

tmux windows use manual geometry. Terminal-card resizes explicitly update that
geometry, while entering compact Node mode detaches only the viewer and cannot
shrink the PTY to the Node card's dimensions.

## Stream and recovery contract

Every output batch carries a stable session ID, a runtime-local `streamId`, and
a monotonic `seq`. A renderer applies only the next sequence and requests
recovery when it sees a gap or a different stream.

- Reconnect within the same runtime generation replays the missing suffix while
  it remains in the per-session bounded ring.
- A cursor older than the ring receives an ANSI snapshot serialized from the
  headless xterm at a precise sequence boundary.
- Snapshot transport uses bounded physical frames. If a pathological styled
  scrollback would exceed the logical-message budget, recovery falls back first
  to the visible ANSI viewport and finally to bounded visible text plus cursor,
  so attach cannot fail solely because serialization expanded.
- A `numend` restart creates a new stream. Reattaching to tmux repaints its
  current screen into a new headless terminal, then the renderer restores that
  snapshot before accepting live output.
- Renderer reload, app exit, and daemon failure never send signals to the tmux
  job. Viewer detachment and process termination are separate protocol methods.

This slice guarantees process continuity and current-screen recovery. It does
not claim a byte-perfect log for output produced while `numend` itself is down:
tmux is the durable job host, but the replay ring is currently inside `numend`.
A future per-session host or write-ahead log is required for gap-free raw-output
replay across a daemon crash.

## Agent activity hooks

Claude Code and Codex hooks send observability-only envelopes to the same local
socket. The adapter requires the `NUMEN_SESSION_ID` injected when Numen creates
the tmux session, so an agent launched elsewhere cannot be associated by cwd.
The persisted registry contains provider, event kind, generic summary, time, and
sequence; prompts, transcripts, assistant messages, and tool inputs or outputs
are never stored.

Hook state never determines whether a process is alive. tmux is the source of
truth for lifetime. `working` is transient and is downgraded after a runtime
restart; attention remains visible until the user explicitly selects and
acknowledges the card.

## Local trust boundaries

- Runtime directory: owner-only `0700`; Unix sockets and activity state: `0600`.
- The control socket requires a per-launch 256-bit credential that is removed
  from the daemon environment before any terminal is spawned. The separate hook
  socket accepts only `activity.ingest` and never receives terminal output.
- Protocol: versioned newline-delimited JSON with strict methods, bounded fields,
  a 2 MiB physical-frame cap, 16 MiB logical-message cap, bounded fragmented
  reassembly, fatal UTF-8 decoding, and slow-peer eviction.
- Renderer: Chromium sandbox, context isolation, no Node integration, validated
  sender origin, and a narrow preload bridge.
- Terminal output is delivered only to renderer processes that attached that
  session.
- Destructive termination is confirmed and executed by Electron main, not by
  renderer JavaScript alone.

## Next boundaries

- Move PTY sequencing to a session host or WAL if exact outage replay becomes a
  product requirement.
- Associate sessions with projects and git worktrees.
- Add document, diff, browser, and agent-relationship projections.
- Measure 1/8/24/48-session workloads before introducing terminal
  virtualization or concurrency policy.
