# Agent hooks

Numen's hook adapter is observability-only. It reads lifecycle JSON, sends a
small metadata envelope to the local `numend` socket, prints nothing, and exits
successfully even when Numen is closed. Hook events may change agent activity
and attention state; they never decide whether the underlying process is alive.

The adapter only sends an event when Numen's tmux session supplied a valid
`NUMEN_SESSION_ID`. This makes a user-level hook safe to install globally:
Claude or Codex launched in another terminal exits the adapter immediately and
cannot be matched to a Numen card by directory name.

Hooks connect to an owner-only, ingest-only socket. It rejects terminal input,
termination, runtime shutdown, and every other control method; terminal output
is published only on the independently authenticated control connection.

The development adapter is:

```text
node /Users/chenjing/dev/numen/scripts/numen-hook.mjs <provider>
```

## Claude Code

Claude command hooks send one JSON object on stdin. Add the events needed by the
workspace to `~/.claude/settings.json` or a project settings file. A handler
entry looks like this:

```json
{
  "hooks": {
    "PermissionRequest": [{
      "hooks": [{
        "type": "command",
        "command": "node /Users/chenjing/dev/numen/scripts/numen-hook.mjs claude",
        "timeout": 2,
        "statusMessage": "Updating Numen"
      }]
    }],
    "Stop": [{
      "hooks": [{
        "type": "command",
        "command": "node /Users/chenjing/dev/numen/scripts/numen-hook.mjs claude",
        "timeout": 2
      }]
    }]
  }
}
```

Useful first-slice events are `SessionStart`, `UserPromptSubmit`, `PreToolUse`,
`PermissionRequest`, `PostToolUse`, `PostToolUseFailure`, `Notification`,
`Stop`, `StopFailure`, and `SessionEnd`.

## OpenAI Codex

Codex lifecycle hooks also send JSON on stdin. The command is the same shape in
`~/.codex/hooks.json` or a trusted project's `.codex/hooks.json`:

```json
{
  "hooks": {
    "PermissionRequest": [{
      "hooks": [{
        "type": "command",
        "command": "node /Users/chenjing/dev/numen/scripts/numen-hook.mjs codex",
        "timeout": 2,
        "statusMessage": "Updating Numen"
      }]
    }],
    "Stop": [{
      "hooks": [{
        "type": "command",
        "command": "node /Users/chenjing/dev/numen/scripts/numen-hook.mjs codex",
        "timeout": 2
      }]
    }]
  }
}
```

Codex's older `notify` setting is a fallback for turn completion only. It passes
JSON as the last argv value, not stdin:

```toml
notify = ["node", "/Users/chenjing/dev/numen/scripts/numen-hook.mjs", "codex-notify"]
```

After adding or changing a Codex lifecycle command hook, open `/hooks` in Codex,
review the exact command definition, and trust it. Project trust and command-hook
trust are separate; an untrusted lifecycle hook is skipped. The legacy `notify`
fallback can still report turn completion before that lifecycle hook is trusted.

## Stored data and offline behavior

Numen keeps only provider, event kind, generic summary, timestamp, and a local
sequence. It excludes prompts, tool inputs and responses, transcript paths,
assistant messages, cwd, and provider session IDs. The local state file is
owner-readable only.

The current `numend` utility runs with the Numen app. Events emitted while the
app is fully closed are intentionally dropped and never block the agent. On the
next launch, a previously persisted transient `working` state becomes neutral
until a fresh hook arrives; acknowledged attention remains explicit.

Official references:

- [Claude Code hooks](https://code.claude.com/docs/en/hooks)
- [OpenAI Codex hooks](https://developers.openai.com/codex/hooks)
- [Codex configuration reference](https://developers.openai.com/codex/config-reference)
