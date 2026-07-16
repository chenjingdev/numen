# Numen architecture

## Boundary that matters

The session is not a React component and it is not an Electron window. tmux owns
the shell process. Electron owns only a temporary PTY attachment, and the
renderer owns only a view.

```text
shell / coding agent
        │ owned by
      tmux session              survives UI exit
        │ attach/detach
Electron TerminalBroker        16 ms output batches + tmux capture fallback
        │ typed IPC
React session model            identity, position, selection
        ├── Terminal view       full xterm surface
        └── Node view           compact status projection
```

Closing a card hides its view and leaves the session alive. The sidebar's
explicit terminate action, guarded by confirmation, kills its tmux session.
Quitting Electron detaches the temporary viewer client; a renderer reload
recreates its view while reusing the broker attachment.

## First slice

- Discover and reconnect to `numen-*` sessions inside Numen's dedicated,
  config-isolated tmux server (`tmux -L numen`).
- Create, write, resize, rename, and explicitly close sessions.
- Pan and zoom a spatial canvas.
- Switch between Terminal and Node views without touching the session.
- Store layout and view preferences in renderer-local persistence.

## Runtime evolution

The alpha deliberately uses tmux as a production-shaped persistence adapter. It
lets us prove the most important contract immediately on the validated macOS
target: Electron can disappear while the same child PID keeps running.

The product runtime will move behind the same session contract to `numend`, an
Electron-independent bundled Node process:

- Unix socket on macOS/Linux and a named pipe on Windows.
- Stable session IDs with `LIST`, `CREATE`, `ATTACH`, `DETACH`, `INPUT`,
  `RESIZE`, `SNAPSHOT`, and explicit `KILL` messages.
- Monotonic output sequence numbers and a bounded replay buffer.
- A headless xterm presentation snapshot when a viewer falls behind the replay
  window.
- Viewer detachment never maps to a process signal.

This direction combines Cate's cross-platform runtime packaging with the
reconnect model proven by OpenCove, while preserving a tmux adapter for users
who want externally attachable sessions.

## Next boundaries

- Replace shell-command observation with a versioned event protocol and CLI hooks.
- Associate sessions with projects and git worktrees.
- Store durable metadata in a small local service instead of tmux names.
- Add document, diff, browser, and agent relationship projections.
- Introduce terminal virtualization only after representative measurements.
