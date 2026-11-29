# Claude Code Desktop Hook Probe (2026-11-28)

Findings from a logging-only probe hook installed in `~/.claude/settings.json`
on Claude desktop app 6.28899.6 / Claude Code 2.1.330. Scope: Claude desktop
app (Code tab) sessions only.

## Session identity

- Desktop sessions load user hooks (`claude --setting-sources=user,project,local`).
  Hook changes take effect in running sessions without restart.
- Hook stdin `session_id` is the CLI session id, not the desktop `local_…` id.
- The hook process env carries:
  - `CLAUDE_CODE_HOST_SESSION_ID=local_<uuid>` — desktop session id.
  - `CLAUDE_CODE_ENTRYPOINT=claude-desktop`, `__CFBundleIdentifier=com.anthropic.claudefordesktop`.
- Deep link: `claude://claude.ai/epitaxy/local_<uuid>`.
- Title and archive state: `~/Library/Application Support/Claude/claude-code-sessions/<account>/<org>/local_<uuid>.json`
  holds `sessionId`, `cliSessionId`, `title`, `isArchived`, `lastActivityAt`.
  This is an undocumented internal format.
- `UserPromptSubmit` and `SessionStart` payloads include `session_title`.

## Follow-up Static Process Inspection (2026-11-29)

Read-only `ps -ww -o pid=,ppid=,comm=` on running desktop sessions confirmed:

```text
Claude.app/Contents/MacOS/Claude
  → Claude.app/Contents/Helpers/disclaimer
    → …/claude-code/2.1.330/…/claude.app/Contents/MacOS/claude
```

New-session metadata can lack `cliSessionId` during the first turn. In that
window, the nearest CLI's immediate parent is the fallback source evidence.
Hook-to-CLI sh/zsh layers are supported; the user chose static inspection over
a new live hook probe. The regression replay uses temporary executable paths
and real process reads, without changing user hooks or launching Claude.

## Event sequence by state

| State | Signal |
|---|---|
| Session opened | `SessionStart` `source: startup` |
| Thinking | `UserPromptSubmit` (has `prompt`, `prompt_id`) |
| Running tool | `PreToolUse` → `PostToolUse` / `PostToolUseFailure` (`tool_name`, `tool_input`) |
| Awaiting permission | `PermissionRequest` (`tool_name`); `Notification` `notification_type: permission_prompt` follows ~6 s later. No event on approval; the next `PostToolUse` ends the wait. |
| Needs input | `PreToolUse` + `PermissionRequest` with `tool_name: AskUserQuestion`; answered → `PostToolUse` |
| Subagent | `SubagentStart` (`agent_id`, `agent_type`) → tool events carrying the same `agent_id` → `SubagentStop` |
| Compacting | `PreCompact` (`trigger: manual|auto`) → `SessionStart` `source: compact`. No `UserPromptSubmit` or `Stop` around `/compact`. |
| Done | `Stop` (`last_assistant_message`, `background_tasks`) |
| Session closed / archived | `SessionEnd` `reason: other` |

## Pitfalls

- `SubagentStop` with empty `agent_type` and no matching `SubagentStart` fires
  after `Stop` and during compaction (internal helper agents). Ignore unmatched stops.
- `permission_mode` changes mid-turn (e.g. `default` → `acceptEdits` after the user
  picks an "always allow" option); read it per event.
- `Stop.background_tasks` can be non-empty while background agents still run.
