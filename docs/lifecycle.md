# Lifecycle And Self-Repair

Agent Status Bar is a hook-launched local tool instead of a manually managed
menu bar app. Codex hooks can start it after visible activity, and the app can
repair its own hook configuration on startup.

## Startup Hook Repair

The application is `AgentStatusBar.app` (`gaobo.gl.agent-status-bar`). Its
startup requests a graceful exit from the previous CodexStatusBar application.
It never requests termination of Codex or Claude provider applications.
Supported preferences migrate from the previous bundle identifier through the
allowlisted preference rules, excluding status item position and visibility.

Before loading state, the app copies valid, unexpired JSON files from
`~/.codex/statusbar/state.d/` to `~/.agent-status-bar/state.d/`. Existing
destination files are preserved. The source directory is read-only; completion
is marked under the new root. Failures are contained and can retry next launch.
An explicit state-directory override is respected.

On app startup, Swift schedules a background hook repair. The repair runs the bundled installer:

```text
AgentStatusBar.app/Contents/Resources/install-agent-statusbar.js
```

The installer is idempotent and only removes hooks whose command contains Agent Status Bar marker scripts:

- `agent-status-writer.js`
- `agent-lifecycle-writer.js`
- legacy `codex-status-writer.js` and `codex-lifecycle-writer.js`
- `codex-hook-logger.js`

Unrelated user hooks and settings are preserved. In addition to
`~/.codex/hooks.json`, the installer merges hooks into
`~/.claude/settings.json` when the `.claude` directory exists. It registers
`SessionStart`, `SessionEnd`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse`,
`PostToolUseFailure`, `PermissionRequest`, `PreCompact`, `Stop`, `StopFailure`,
`SubagentStart`, and `SubagentStop`, using the shared scripts with
`--provider claude`, a five-second timeout, and no hook stdout.

Before writing an existing configuration, the installer keeps its first copy
as `.bak-agent-status-bar` and its immediately preceding version as
`.bak-agent-status-bar-latest`. Writes use atomic rename; an identical install
does not rewrite the file. Invalid JSON is reported rather than overwritten.
Swift does not maintain a separate install-signature state file; the bundled
installer is the single source of truth for both providers' repair.

Hook commands point to `~/.agent-status-bar/bin/agent-status-writer.js` and
`agent-lifecycle-writer.js`, with shared `lib/` beside them. Both standalone
installation and startup repair stage a complete runtime, publish an immutable
content-hashed directory under `hook-runtimes/`, then atomically replace the
`bin` symlink. Identical content and symlink targets are not rewritten. Previous
versions remain available until uninstall so in-flight Node hooks resolve all
dependencies within the same version. Configurations are updated only after
the runtime is ready. Commands never include the installing app's path.

## Node Discovery

The shared hook manager resolves Node in this order:

1. current `process.execPath`
2. Volta
3. asdf
4. nvm
5. Homebrew Apple Silicon
6. Homebrew Intel
7. system Node
8. `PATH`

The standalone installer and app-triggered repair both execute the same installer, which uses `scripts/lib/hook-manager.js` for hook generation and repair. Swift only bootstraps enough Node discovery to run the bundled installer in the background.

## Hook App Launch

After `SessionStart` or any visible activity event writes a session state file,
the hook writer calls the shared app launcher. After its running-process check,
the launcher first uses:

```text
open -g -b gaobo.gl.agent-status-bar
```

If bundle lookup fails, it falls back to the installation's `app-path.json` in
`~/.agent-status-bar/`, validating the app directory, Info.plist and executable
before opening it. Explicit development overrides remain available. Canonical
executable path comparison suppresses duplicate launches for the known bundle,
including symlinks and paths with spaces. An app move can leave the fallback
path stale until startup repair runs, while bundle lookup and fixed-path state
writes continue to work. Existing Codex processes that cached pre-upgrade
bundle paths need one restart; the installer cannot replace an in-memory command.

This means a new CLI or Desktop hook can bring the status bar back after crash, force quit, or automatic exit. No LaunchAgent, login item, or background daemon is installed.

## Session Liveness

Swift treats `state.d/<session_id>.json` as recoverable display state with a fixed 7-day retention window.

- A CLI session can use its hook parent `pid` as supporting liveness evidence.
- A Desktop session is not considered live merely because the `Codex.app` or `ChatGPT.app` host is still running.
- A Desktop `SessionEnd` settles a recorded interrupted task to `idle`; other cleanup may settle to `done`. Completion sounds additionally require that turn's normal `task_complete` record. Codex Desktop process exit changes effective liveness but does not delete retained state immediately.
- A corrupt or unparsable session file is removed.
- CLI PID loss changes effective liveness but does not delete retained state immediately.
- Session files older than 7 days are removed independently of the `Hide idle sessions` menu setting.
- `PreToolUse` keeps a session in `tool` until `PostToolUse` writes the next explicit state. After three minutes from `PreToolUse`, Swift changes only the icon tint as a warning and leaves the persisted state, label, and timer semantics unchanged.
- `PreToolUse` for `request_user_input` records a pending request by `tool_use_id`. Pending input outranks ordinary tool activity until its matching `PostToolUse` arrives after the user answers.
- If Codex records a transcript `turn_aborted` event with `reason: "interrupted"`, Swift treats active `thinking`, `tool`, `compacting`, `permission`, `needs_input`, or `waiting` as `idle`. This covers manual termination paths that do not reliably deliver a `Stop` hook.
- Live active sessions are not aged out by a short quiet timeout; `thinking` and `compacting` remain visible until an explicit next-state event, stop/end event, or surface liveness says otherwise. Resting sessions disappear from the menu according to `Hide idle sessions` while their state remains recoverable for 7 days.

This keeps current sessions visible while preventing stale files from accumulating indefinitely.

Claude records use the same retention and idle-menu rules. Their desktop host
is identified only by `com.anthropic.claudefordesktop`; Codex running state
cannot keep a Claude task active. Task timing starts at `UserPromptSubmit`
and survives `PreCompact` followed by `SessionStart source: compact`.
For Claude, neither event can revive an ended main turn. Manual `/compact` in
an idle session is maintenance; it leaves the status and completion/activity
timestamps untouched. Manual and auto compaction during unfinished work retain
the existing task origin and resume normally.
The host id names the state file and `sessionId`; CLI rotation updates only
`cliSessionId`. Hooks verify this CLI id against desktop metadata on every
event. Before the field exists, both writers inspect a bounded PPID chain and
require the nearest claude CLI's immediate parent to be the desktop app's
`Contents/Helpers/disclaimer`. Hook-side sh/zsh layers are allowed; a nested
CLI parented by shell/node/codex is rejected. Process inspection is skipped
when metadata has a CLI ID, and failures reject the event. The first round and
later metadata-backed events write the same host file.
Legacy CLI-named files are merged by host and latest `ts`, with unread and
completion-consumption keys migrated before old files are removed. Cleanup does
not manufacture completion events; a new running turn still clears unread.

Both observed Claude user-interruption messages are recognized from the
transcript, including when no Stop hook arrives. Normal completion is recorded
by `Stop`; `StopFailure`, interruption, archive, and SessionEnd alone do not
authorize completion sounds. A normal completion is consumed once per session
and prompt, including while sounds are muted.

Old versions could accept idle PreCompact solely because the old turn ID still
matched, resetting a completed task's start to the compaction timestamp.
The ordinary Claude transcript reader recognizes interruptions rather than
normal assistant completion and filters records before state `ts`, so the
earlier completed turn could not settle this newer malformed state.

A conservative read-only overlay repairs that exact legacy shape: a Claude
`PreCompact` with compacting main state, a running task whose start was reset
to state `ts`, an earlier recorded Prompt and no pending tools, input or child
agents. The transcript tail must identify the same Prompt, followed by an
assistant `end_turn` and its matching `stop_hook_summary` with
`preventedContinuation: false`, both before the reset start. Later user messages
or API requests invalidate the evidence. Missing, truncated or ambiguous proof
leaves ordinary state handling in place. A genuine running compaction retains
its original task start and cannot satisfy the reset-start condition.

Recovery presents `done`, including after the stale-state timeout, without
rewriting the state file or synthesizing a completed task record. Normal Stop
evidence remains mandatory for sound, unread and completion notices. The
reported 2026-11-29 example was verified by read-only replay; its original
PreCompact trigger was not retained, so whether it was manual or auto is unknown.

Desktop titles and archive flags are read from
`~/Library/Application Support/Claude/claude-code-sessions/<account>/<org>/local_<uuid>.json`,
matched first by `hostSessionId`, with `cliSessionId` as fallback. Deleted UUID
markers remove their state and unread record; an already displayed banner keeps
its remaining eight-second lifetime. Missing metadata
has a ten-minute observation grace period before resting sessions can be hidden;
unreadable directories do not establish absence. Reads occur during metadata refresh, normally at the
five-second maintenance interval and on menu opening or hook changes. This
internal format is undocumented. Missing or malformed files fall back to the
payload title and no known archive flag. Archived Claude tasks are settled and
excluded from the lead session and menu without authorizing a completion sound.

## Auto Exit

There is no launcher command or global shortcut keeping the status bar resident.

The app exits after a delay when all conditions are true:

- no Codex Desktop app is running
- no Claude desktop app is running
- no live session exists
- no `permission`, `needs_input`, `tool`, `thinking`, `compacting`, or `waiting` session is visible

The delay prevents short gaps between hook writes from causing premature exit. Active CLI sessions, permission prompts, input requests, and running tool/thinking/compacting sessions keep the status bar process alive.

## Uninstall Boundary

`scripts/uninstall-agent-statusbar.js` uses the same marker filtering as install/repair. It removes only Agent Status Bar hook commands and does not modify unrelated user hooks.
It also removes `~/.agent-status-bar/bin/`, `hook-runtimes/` and `app-path.json`;
session state, preferences and unread records are retained.

The same boundary applies to Claude settings. Tests use temporary HOME
directories and never install into real user settings. Building the app does
not run its startup repair; launching the built app does.

## Hook Trust Boundary

Codex owns command hook trust and review. Agent Status Bar can write the hook
configuration and observe whether hook events arrive, but it cannot reliably
read Codex's private trust state. If hooks are installed but status updates do
not appear, review them from Codex with `/hooks`.
