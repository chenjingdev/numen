# Numen

Numen is a spatial command center for persistent human-and-agent work.

The first vertical slice intentionally starts with real terminals. Every card is
an attached tmux session, so changing views, reloading the UI, or quitting Numen
does not stop healthy work. Terminal and Node modes are two projections of the
same session; neither owns the process.

## Run

Validated alpha requirements: macOS, Node 22.12+, Bun, and tmux.

```bash
bun install
bun run dev
```

Linux is an intended target but has not yet been validated. Until prebuilt
`node-pty` artifacts are bundled, Linux installation also needs Python, make,
and a C/C++ build toolchain.

## Product invariants

- A healthy process is stopped only by an explicit user action.
- View mode never changes process lifetime.
- Terminal is the truthful default; summaries are derived views.
- The canvas remains useful with one session and legible with many.
- Runtime state and UI layout are persisted independently.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and
[docs/DESIGN_SYSTEM.md](docs/DESIGN_SYSTEM.md).
