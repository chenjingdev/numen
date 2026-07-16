# Vertical-slice validation record

Validated on macOS on 2026-07-16.

## Real terminal and app lifecycle

1. Created a terminal through Numen's rendered xterm surface.
2. Entered `echo NUMEND_UI_OK` and observed the same command and output in the
   tmux pane.
3. Quit Electron. The temporary tmux attachment disappeared while the pane PID
   remained alive.
4. Restarted Numen. The same pane PID (`83578`) reattached and the terminal
   screen was reconstructed through the new headless-xterm snapshot path.
5. Switched between Terminal and Node views without changing the process.

## Forced runtime restart

The running `numend` utility process was sent `SIGKILL` while two sessions
were active. Electron started a new runtime within one second:

```text
numend PID:       72944 -> 74873
pane PIDs before: 95613, 83578
pane PIDs after:  95613, 83578
pane size before: 73x16, 73x16
pane size after:  73x16, 73x16
pane_dead after:  0, 0
socket modes:     srw------- (0600)
```

The renderer reconnected through a new runtime generation. No tmux session or
child process was killed, stopped, or replaced.

## Hook and privacy checks

- A Claude `PermissionRequest` event changed the matching Numen session to an
  attention state and produced the generic summary `Bash 권한 확인 필요`.
- Selecting the session acknowledged attention without touching the process.
- The persisted activity file excluded prompts, tool input/output, transcript
  paths, assistant messages, cwd, and external agent session IDs.
- Hooks without Numen's injected `NUMEN_SESSION_ID` exit successfully without
  sending an event, preventing cwd-based cross-association.
- Hooks use a separate ingest-only socket. Control calls require a per-launch
  credential and terminal output is never broadcast to hook connections.
- Unknown and stale hook events are no-ops and cannot clear newer attention.
- Transient `working` state is downgraded after a runtime restart so an event
  missed while the app is closed cannot leave the UI permanently busy.

## View and security boundaries

- Terminal → Node detached both viewer clients (`attached 1 -> 0`) and Node →
  Terminal reattached them (`0 -> 1`), while pane PIDs and the manual `73x16`
  geometry stayed unchanged through the round trip.
- The renderer process was observed with Chromium's `--enable-sandbox` flag.
- A `terminal.kill` frame sent to the hook socket returned
  `HOOK_OBSERVE_ONLY`; the same unauthenticated frame sent to the control socket
  returned `UNAUTHORIZED`. The target tmux session remained alive.
- `NUMEND_CONTROL_TOKEN` was absent from the tmux session environment.
- Starting a second Electron instance exited successfully without starting a
  second runtime or disturbing either pane.

## Automated gate

- TypeScript strict typecheck passes.
- Six focused test files pass with 16 tests, including a multi-frame ANSI/Unicode
  transport round trip larger than the 2 MiB physical-frame limit.
- Production Electron/Vite build passes.

## Honest boundary

This proves process continuity, ordered output during a live runtime, bounded
replay, and current-screen recovery after restart. Output generated while
`numend` is down is repainted from tmux into a new stream, not recovered as an
exact raw-byte log. Gap-free byte replay across daemon failure requires a
long-lived session host or write-ahead log.

This is also not yet a representative performance benchmark. Measure
1/8/24/48-session workloads—idle, agent-like, TUI, and output flood—before
adding renderer virtualization or any concurrency policy.
