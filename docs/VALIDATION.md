# Alpha validation record

Validated on macOS on 2026-07-16.

## Scenario

1. Created a real terminal through Numen on its dedicated `tmux -L numen`
   server.
2. Entered `echo NUMEN_FINAL_UI_OK` through the rendered xterm surface and
   observed the same bytes in the tmux pane.
3. Started a long-running output process with PID `51977`.
4. Switched Terminal → Nodes → Terminal while output continued.
5. Quit Electron completely. The tmux attachment count changed from `1` to `0`
   while PID `51977` and its output continued.
6. Restarted Numen. The attachment count returned to `1` and xterm resumed on
   the same session, output stream, and PID `51977`.
7. Explicitly removed the test session after validation.

## Automated evidence

- TypeScript strict typecheck passes.
- Five focused unit tests pass.
- Production Electron/Vite build passes.

## Known boundary

The alpha is not yet a representative performance benchmark. Before enabling
automatic renderer virtualization, measure 1/8/24/48 sessions with controlled
visible-terminal counts and idle, agent-like, TUI, and output-flood workloads.
