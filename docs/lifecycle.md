# Lifecycle And Self-Repair

Codex Status Bar is a hook-launched local tool instead of a manually managed
menu bar app. Codex hooks can start it after visible activity, and the app can
repair its own hook configuration on startup.

## Startup Hook Repair

On app startup, Swift schedules a background hook repair. The repair runs the bundled installer:

```text
CodexStatusBar.app/Contents/Resources/install-codex-statusbar.js
```

The installer is idempotent and only removes hooks whose command contains Codex Status Bar marker scripts:

- `codex-status-writer.js`
- `codex-lifecycle-writer.js`
- `codex-hook-logger.js`

Unrelated user Codex hooks are preserved. Swift does not maintain a separate install-signature state file; the bundled installer is the single source of truth for hook generation and repair.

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

After `SessionStart` or any visible activity event writes a session state file, the hook writer calls the shared app launcher. The launcher opens:

```text
CodexStatusBar.app
```

The path is resolved from `CODEX_STATUSBAR_APP_PATH`, from bundled resources, or from the local `build/CodexStatusBar.app` development path. Before inspecting processes, the launcher verifies the app directory, `Contents/Info.plist`, and the expected executable. It then compares canonical executable paths against `CodexStatusBar.app/Contents/MacOS/CodexStatusBar`. Only an exact path match suppresses launch; an old same-name process, a prefix-similar path, or another app bundle does not suppress the target. Canonical comparison also treats a symbolic link to the same bundle as the same running app and preserves paths containing spaces.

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

## Auto Exit

The app exits after a delay when all conditions are true:

- no Codex Desktop app is running
- no live session exists
- no `permission`, `needs_input`, `tool`, `thinking`, `compacting`, or `waiting` session is visible

The delay prevents short gaps between hook writes from causing premature exit. Active CLI sessions, permission prompts, input requests, and running tool/thinking/compacting sessions keep the status bar process alive.

## Uninstall Boundary

`scripts/uninstall-codex-statusbar.js` uses the same marker filtering as install/repair. It removes only Codex Status Bar hook commands and does not modify unrelated user hooks.

## Hook Trust Boundary

Codex owns command hook trust and review. Codex Status Bar can write the hook
configuration and observe whether hook events arrive, but it cannot reliably
read Codex's private trust state. If hooks are installed but status updates do
not appear, review them from Codex with `/hooks`.
