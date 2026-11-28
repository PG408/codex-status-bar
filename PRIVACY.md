# Privacy

Agent Status Bar is local-first. It has no server component and does not send
status data to the project maintainer.

## Local Data Read By The App

| Path | Purpose |
|---|---|
| `~/.agent-status-bar/state.d/<session_id>.json` | Per-session display state written by this project's hooks. |
| `~/.agent-status-bar/state.json` | Legacy fallback display state when `state.d` is empty. |
| `~/.codex/statusbar/state.d/` | Read-only source for the first-run state migration. |
| `~/.claude/settings.json` | Claude desktop hook installation and repair. |
| `~/Library/Application Support/Claude/claude-code-sessions/` | Current Claude desktop titles and archive flags. |
| Installed Codex / Claude app bundles | Source icons read through NSWorkspace and cached in memory. |
| `~/.codex/session_index.jsonl` | Thread names shown in the Sessions menu. |
| `~/.codex/.codex-global-state.json` | Side Chat detection through local `prompt-history` keys. |
| `~/.codex/state_5.sqlite` | Best-effort archived-thread metadata for Codex Desktop sessions. |
| `~/.codex/hooks.json` | Hook installation and repair. |
| `~/Library/Preferences/gaobo.gl.agent-status-bar.plist` | Current local appearance and behavior preferences. |
| `~/Library/Preferences/gaobo.gl.codex-status-bar.plist` | Previous application preferences read for allowlisted migration. |
| `~/Library/Preferences/io.github.pg408.codexstatusbar.plist` | Legacy preferences consulted during the one-time allowlisted migration. |
| `~/Library/Preferences/com.local.codexstatusbar.plist` | Earlier legacy preferences consulted during the one-time allowlisted migration. |

## Local Data Written By The App

| Path | Purpose |
|---|---|
| `~/.agent-status-bar/state.d/<session_id>.json` | Display state for Codex and Claude desktop sessions. |
| `~/.agent-status-bar/.legacy-state-migration-v1` | Completion marker for the non-destructive state migration. |
| `~/.agent-status-bar/app.log` | Local render log for diagnostics. |
| `~/.agent-status-bar/hooks-discovery.jsonl` | Debug-only hook schema log when `AGENT_STATUSBAR_DEBUG=1`. |
| `~/.codex/hooks.json` | Hook configuration updated by the installer or uninstaller. |
| `~/.claude/settings.json` | Claude desktop hook configuration, preserving other settings and hooks. |
| `~/Library/Preferences/gaobo.gl.agent-status-bar.plist` | Current local appearance and behavior preferences and the migration marker. |

## Data Not Intentionally Stored Or Transmitted

Agent Status Bar does not intentionally store or transmit:

- prompts;
- model responses;
- command output;
- transcript contents;
- API keys or tokens;
- analytics events;
- telemetry to a remote server.

The optional hook discovery log records event names, payload keys, payload value
types, and selected safe identifiers. It is disabled unless
`AGENT_STATUSBAR_DEBUG=1`.

For Side Chat rows, the app checks whether a local prompt-history entry exists
for the session id, but it displays the fixed label `Side Chat` and does not use
the prompt text as the menu title.

## Network Access

The current app does not perform update checks or other network requests.

## Hook Trust

Codex owns command hook trust and authorization. Agent Status Bar can install or
repair hook commands in `~/.codex/hooks.json`, but it cannot bypass Codex's hook
review flow and cannot reliably read Codex's private trust state.
