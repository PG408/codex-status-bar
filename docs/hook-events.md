# Hook Event Model

This document defines the Agent Status Bar hook event and state-file contract.
New hook writes go to one file per session. Codex uses:

```text
~/.agent-status-bar/state.d/<session_id>.json
```

Claude desktop Code sessions use `state.d/claude-local_<uuid>.json`. Both
providers share the writers, state aggregation, and lead-session selection.

The Swift app reads `state.d/` and selects one lead session for the menu bar. During migration it can read the old `~/.agent-status-bar/state.json` as a fallback only when `state.d/` is empty. New project scripts should not write the legacy file.

## State Fields

Each session file contains display metadata and writer-owned status facts. Swift reads the
derived display fields; the writer uses `statusFacts` to aggregate main-thread and
subagent activity inside one session before deriving those fields.

| Field | Purpose |
|---|---|
| `provider` | `claude` for Claude desktop Code sessions. Missing means `codex`. |
| `hostSessionId` | Claude desktop `local_<uuid>` identity from `CLAUDE_CODE_HOST_SESSION_ID`; separate from the hook's CLI `session_id`. |
| `state` | One of `idle`, `done`, `thinking`, `tool`, `compacting`, `permission`, `needs_input`, `waiting`, or Claude-only `background`. |
| `label` | Short menu bar label such as `Thinking`, `Running cmd`, or `Awaiting permission`. |
| `tool` | Raw tool name when available. |
| `threadName` | Codex: latest matching `thread_name` from the session index, or `Side Chat` / `Unknown`. Claude: payload `session_title`, preserving the previous title when absent; Swift overlays current desktop metadata. |
| `project` | Basename of `cwd`, `working_directory`, or `current_working_directory`. |
| `sessionId` | Codex uses sanitized `session_id` or `sessionId`; Claude uses its desktop host `local_<uuid>`. Claude filenames add a `claude-` prefix. |
| `cliSessionId` | Claude's underlying hook `session_id`; may change while the host identity stays fixed. |
| `turnId` | Sanitized `turn_id` or `turnId` for stale event protection. Claude maps `prompt_id` to this field. |
| `pid` | Hook parent process id. |
| `entrypoint` | Normalized surface tag such as `cli`, `codex-desktop`, `manual`, `dev`, or `unknown`. |
| `entrypointSource` | Evidence used to resolve the surface: `payload`, `env`, `termProgram`, `process`, `previous`, or `unknown`. |
| `termProgram` | Terminal/editor environment value for CLI sessions, such as `Apple_Terminal`, `iTerm.app`, `WarpTerminal`, `vscode`, or `ghostty`. |
| `focusTarget` | Click-focus target. Desktop sessions use `{ "kind": "url", "url": "codex://threads/<sessionId>", "fallback": { "kind": "bundle", "bundleId": "com.openai.codex" } }`; CLI sessions use `{ "kind": "app", "appName": "..." }`; unknown sessions use `{ "kind": "none" }`. |
| `transcript` | Optional transcript path from `transcript_path`; used for task timing and interruption recovery. |
| `taskRecord` | Codex: cached transcript task lifecycle record matched by main `turnId`. Claude: hook-time `startedAt`, normal-Stop `completedAt`, `state` (`running`, `completed`, `interrupted`, or `failed`), turn identity and transcript path. |
| `started` | `false` for lifecycle-created idle sessions; `true` after visible activity. |
| `startedAt` | Task-record Unix timestamp seconds for timer display; `0` when no timer should be shown. Legacy hooks without task records retain a hook-time fallback. |
| `ts` | Unix timestamp seconds, with millisecond precision, when the session state was written. |
| `visibleUntilMs` | Writer compatibility field for short tool visibility. Swift no longer uses it to downgrade a running tool to `thinking`. |
| `minVisibleUntilMs` | Optional lower bound for tool or permission visibility. |
| `activity` | Optional visible activity owner. `subagent` means the current derived display came from subagent activity. |
| `statusFacts` | Writer-owned internal facts: `main`, `subagents`, pending user-input requests, and (Claude only) `runningMainTools` keyed by `tool_use_id`. This is not a Swift UI contract beyond being safe to ignore. |

The writer does not store prompts, command output, transcript contents, or secrets.

Claude additionally persists the current `permissionMode` from hook payloads.

Side Chat detection reads `~/.codex/.codex-global-state.json` and checks whether
`electron-persisted-atom-state.prompt-history.<sessionId>` exists when no
matching formal thread name is present. It does not use the prompt text as the
display name; Side Chat rows are named `Side Chat`.

## Surface Resolution

Both writers use the same surface resolver. Resolution order is:

1. explicit payload fields: `entrypoint`, `entry_point`, `term_program`, or `termProgram`
2. explicit environment override: `AGENT_STATUSBAR_ENTRYPOINT` or `CODEX_ENTRYPOINT`
3. terminal environment: `TERM_PROGRAM` implies `entrypoint: "cli"`
4. process evidence: a hook parent process under `Codex.app` or `ChatGPT.app` implies `entrypoint: "codex-desktop"`
5. previous state for the same session
6. `unknown`

This keeps CLI sessions working through terminal environment inheritance while allowing Codex Desktop sessions to be identified when the hook payload does not include an entrypoint.

## Writer Split

Two hook writers are installed:

| Script | Events | Responsibility |
|---|---|---|
| `scripts/agent-lifecycle-writer.js` | `SessionStart`, `SessionEnd` | Create a session file or mark an existing session complete. |
| `scripts/agent-status-writer.js` | `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `PreCompact`, `PostCompact`, `PermissionRequest`, `Stop`, `SubagentStart`, `SubagentStop` | Update the corresponding session file for visible status changes. |

After a successful `SessionStart` or visible activity write, the writer asks the shared hook manager to launch `AgentStatusBar.app` if it is not already running. This is the recovery path after crash, force quit, or automatic exit.

The source scripts are copied during install/repair to the fixed runtime at
`~/.agent-status-bar/bin/`; both providers' commands use that path and omit
`--app-path`. The complete writer/lib generation is published atomically via
an immutable version directory and a `bin` symlink. Existing generations stay
available for hooks already executing. Unchanged content is not rewritten.
Application launch tries bundle id `gaobo.gl.agent-status-bar` first and then
the installation path recorded in `~/.agent-status-bar/app-path.json`.
Moving the app does not affect state writes. Codex processes that cached old
bundle-specific commands still need one restart to load the new fixed paths.

## Claude Desktop Adaptation

The same two writers accept `--provider claude`. The pure adapter in
`scripts/lib/claude-hook-adapter.js` uses the observed contract in
[Claude Code Desktop Hook Probe](claude-code-hook-probe.md).

The writer requires `CLAUDE_CODE_ENTRYPOINT=claude-desktop` and
`CLAUDE_CODE_HOST_SESSION_ID=local_<uuid>`. If desktop metadata already supplies
`cliSessionId`, the input `session_id` must match it; process ancestry cannot
override a mismatch and no ancestry `ps` call is made.

New desktop sessions may omit `cliSessionId` throughout their first turn.
While the file or field is missing, both writers use `claude-hook-source.js` to
read up to 12 ancestors with `ps` (PPID and executable path). The pure adapter
finds the nearest `claude` CLI, through any intervening sh/zsh, and accepts only
when its immediate parent is `Claude.app/Contents/Helpers/disclaimer`.
Nested CLI processes under a shell, node or codex are rejected even if a more
distant ancestor belongs to the desktop app. Read failure, incomplete chains
and the depth limit fail closed. Ancestry is cached only for the current hook
process, avoiding repeated queries by its lifecycle/status checks.

Metadata is reread on every event. Once its CLI ID arrives, matching takes over.
The first turn already writes the canonical host file and `cliSessionId`, so
metadata arrival neither creates a second row nor invokes legacy migration or
replays completion. Environment inheritance alone is insufficient. Terminal CLI
and SDK hooks exit without writing or launching the app. Claude does not use
the Codex session index or Codex transcript task records.

`node scripts/verify-claude-first-turn-e2e.js` uses temporary HOME directories,
temporary executable paths and real `ps` reads to replay direct desktop ancestry,
nested processes, first completion, metadata arrival and canonical migration.

| Claude event | Shared writer behavior |
|---|---|
| `UserPromptSubmit` | Maps `prompt_id` to `turn_id`; records the task origin from hook time. A missing prompt ID gets a local turn identity. |
| `PreToolUse` / `PostToolUse` for `AskUserQuestion` | Maps the tool to `request_user_input`; pairs pending requests by `tool_use_id`. |
| `PermissionRequest` for `AskUserQuestion` | Ignored; the session stays in `needs_input`. |
| `PostToolUseFailure` | Maps to `PostToolUse`, ending tool or permission state. |
| `StopFailure` | Maps to main-thread `Stop`, clearing active work with a failed record and no completion sound. |
| `PreCompact` | Shows compacting only for an unfinished main turn, preserving its task origin. Idle/ended main facts or a terminal record for that turn veto the transition. |
| `SessionStart`, `source: compact` | Uses shared `PostCompact` handling for unfinished turns; preserves the task origin and pending input. Idle/ended turns remain unchanged. Claude has no `PostCompact` hook. |
| `SessionStart`, `source: startup` / `resume` | Uses lifecycle startup handling. |
| `SubagentStart` / child tool events / `SubagentStop` | Uses shared subagent facts. Stops without a corresponding active child are ignored. |
| `Stop` | Completes only when both payload and main transcript report no pending background work. Otherwise writes blue `background` / `Background`, keeps timing, and supplies no completion evidence. |
| `Notification` | Ignored; `PermissionRequest` already carries the permission transition. |

`Edit`, `Write`, `MultiEdit`, and `NotebookEdit` display `Editing`. `Task` and
`Agent` display `Subagent`; child lifecycle events still use shared aggregation.
Other tools retain the existing labels and `Using tool` fallback.

`PreCompact.trigger` can be `manual` or `auto`; neither is evidence of a new
user turn. For Claude, the pure `canCompactClaudeMain` rule gates both compaction
entry and resume. A finished turn keeps its exact state bytes, completion time,
Prompt time and activity time. In particular, `/compact` while idle is treated
as maintenance, without a running indicator or a completion notice. During an
unfinished turn, either trigger retains the existing timer. Normal later Stop
handling is unchanged; repeating Stop preserves the original completion key.
Codex compaction handling and child-agent compaction are unchanged.

`claude-idle-compaction.json` replays startup/idle maintenance, manual and auto
compaction, resume, tool activity, normal completion and StopFailure. The Claude
end-to-end verifier additionally checks the terminal-record veto and silent
read recovery described in [Lifecycle](lifecycle.md).

Claude Stop takes the union of nonempty `background_tasks` and pending work in
the main transcript. One bounded-line reverse scan at Stop recognizes Bash
`backgroundTaskId`, async Agent results, and `Monitor started (task ...)`.
Starts match `<task-notification>` by `<tool-use-id>`; only `completed`, `failed`,
`killed`, and `stopped` terminate a task. Monitor progress notifications do not.
Subagent transcripts are excluded. `backgroundTasks` stores pending `tool:` and
payload `task:` identities; unknown payload shapes retain an unresolved marker.
Background is still a running `taskRecord`, with zero `completedAt`, so it cannot
authorize sounds, unread marks or completion notices. A new prompt resumes
ordinary running work; the next Stop rechecks all pending work.

The existing Swift transcript tail reader can settle Background after all saved
identities have terminal notifications and two minutes have passed without new
activity. Its stable completion timestamp is the last activity plus two minutes;
the ordinary one-shot completion observer then authorizes the notice and sound.
Missing/unreadable proof or an unresolved payload identity waits for a later Stop.
Opening/closing the desktop session does not manufacture completion evidence.

Claude main-thread ordinary tools are tracked in `statusFacts.runningMainTools`
by `tool_use_id`. Each `PostToolUse` or `PostToolUseFailure` removes only its
matching call. The state stays `tool` while any ordinary call remains, and its
label shows the most recently started call that is still running. Permission
and pending user-input requests keep their higher priority. Stop, StopFailure,
interruption, and a new prompt clear the previous task's running-tool set.

Claude desktop internal tools whose names start with `mcp__ccd_turn__`
(including update_plan and wrap_up) are ignored for PreToolUse, PostToolUse,
and PostToolUseFailure. These events do not change state or its timestamp.
These rules apply only to `provider: "claude"`.

**Known limitation**: Claude emits no event when the user approves a permission
request. The menu bar continues showing `Awaiting permission` until that tool
finishes with PostToolUse or PostToolUseFailure; completion of another parallel
tool does not end its permission state.

Claude state carries `entrypoint: "claude-desktop"` and this target:

```json
{"kind":"url","url":"claude://claude.ai/epitaxy/local_<uuid>","fallback":{"kind":"bundle","bundleId":"com.anthropic.claudefordesktop"}}
```

The two exact user-message interruption markers observed in real desktop
transcripts are `[Request interrupted by user]` and
`[Request interrupted by user for tool use]`. Only main-thread user messages
are considered; tool results, sidechains, metadata messages, older timestamps,
and different prompt IDs do not interrupt the current task.

## Event Transitions

| Event | Matcher | Writer behavior |
|---|---:|---|
| `SessionStart` | none | Creates `idle` session state with `started: false`. After compaction, restores the running task's recorded start and turn, preserving pending input. |
| `SessionEnd` | none | Clears active turn metadata and retains the state file for up to 7 days. A recorded interruption settles to `idle`; other cleanup can settle to `done` but cannot authorize a completion sound by itself. |
| `UserPromptSubmit` | none | Updates main `thinking`, `Thinking`, `started: true`, and the incoming main `turnId`. Uses that task's recorded start; replaying the same turn preserves its start. During a subagent payload, updates that subagent as running instead. |
| `PreToolUse` | `*` | If the payload matches the main active `turnId`, `request_user_input` adds a pending request keyed by `tool_use_id`; other tools update main `tool` and map the tool name to a short label. Unknown tools use `Using tool`. During a subagent payload, updates that subagent as running without overriding a higher-priority main tool. |
| `PostToolUse` | `*` | A matching `request_user_input` result removes only that pending request. Other main tools return main to `thinking` and preserve the timer when the payload matches the active `turnId`. During a subagent payload, keeps that subagent running. |
| `PreCompact` | none | If the payload matches the main active `turnId`, updates main `compacting`, `Compacting`, and preserves the active timer. During a subagent payload, keeps that subagent running. |
| `PostCompact` | none | If the payload matches the main active `turnId`, returns main to `thinking` and preserves the timer. During a subagent payload, keeps that subagent running. |
| `PermissionRequest` | `*` | Updates main or subagent permission. Main permission displays `Awaiting permission`; subagent permission displays `Subagent permission`. |
| `Stop` | none | If the payload matches the main active `turnId`, updates main `done`, clears active main metadata, and derives session-level `done`. |
| `SubagentStart` | none | Adds or updates the corresponding subagent as running. |
| `SubagentStop` | none | Removes the corresponding subagent from active facts. It does not write session-level `done`; the session display is re-derived from remaining main and subagent facts. |

A subagent payload is any payload that carries `agent_id` or `agent_type`. This covers the real Codex subagent sequence where `SubagentStart` is immediately followed by a subagent-scoped `UserPromptSubmit` and tool events in the same `session_id`.

## Codex Work Dispatched by Claude Code

Codex hooks inherit `CLAUDECODE=1` when Claude Code launches Codex (including
plugin brokers and Bash commands). A main-thread `UserPromptSubmit` records
`turnDispatch: { turnId, dispatchedBy: "claude-code" }` for that turn. A new
Prompt in an already tracked thread without the variable records an empty `dispatchedBy`, so the same thread
can resume normal completion alerts in Codex. Repeated events, child hooks and
compaction retain the current turn's decision.

When the current turn has no recorded decision, the writer also accepts
`session_meta.payload.originator == "Claude Code"` from the transcript for
recovery events, or a first observed Prompt without previous turn history.
The thread's historical originator cannot override a later Prompt's explicit
per-turn decision. Unreadable or malformed metadata does not suppress an
otherwise normal completion.

For a matching dispatched turn, normal completion produces no completion sound,
notice queue entry or unread mark. Running status, elapsed time, permission and
input notices retain their usual behavior. The session remains in the menu.
`CLAUDE_CODE_HOST_SESSION_ID` and other inherited Claude variables never select
the provider; only the writer's `--provider` argument does that.

The native completion gate checks both `turnId` and `dispatchedBy`, and the
notice rules reject suppressed completions independently of the sound switch.
`scripts/verify-completion-notices-e2e.js` replays this boundary with temporary
HOME, real writers and the application's production notification methods.

## Same-Session Turn Guard

Main-thread tool and stop events must match the target session file before they can update main facts:

- The file path is selected by `session_id`.
- When both the incoming payload and existing session file have a main turn id, `turn_id` must match the file's main `turnId`.
- Old events from the same session are ignored when their turn id does not match.
- Events from other sessions write only their own session file and cannot overwrite another session file.

Subagent events are keyed by `agent_id` when present, otherwise by their `turn_id`.
`SubagentStop` affects only that subagent fact. This keeps the main turn able to
accept later `PostToolUse` or `Stop` events after a subagent completes.

## Single-Session State Aggregation

Within one session, the writer derives `state`, `label`, `tool`, and `activity` from
internal facts in this order:

1. main or subagent permission
2. one or more pending user-input requests
3. main tool
4. main compacting
5. subagent running
6. main thinking
7. waiting
8. done
9. idle

This priority is local to one session. Swift applies the corresponding user-attention
priority when selecting the lead session across files.

## Lead Session Selection

The Swift app aggregates all files in `state.d/` and renders one lead session in the menu bar:

1. `permission`
2. `needs_input`
3. `tool`, `thinking`, or `compacting`
4. `idle`, `done`, or `waiting`

Within the same priority tier, the most recent `ts` wins.

A live main `thinking` or `compacting` session remains active until a matching `PostCompact` or main `Stop` updates main facts, `SessionEnd` marks the file complete, Swift detects a transcript `turn_aborted` event with `reason: "interrupted"`, or Swift determines that the owning surface is no longer alive. `SubagentStop` only removes subagent activity. A live main `tool` session remains `tool` until `PostToolUse`; after three minutes from `PreToolUse`, Swift changes only the icon tint as a warning and leaves the persisted state, label, and timer semantics unchanged. Pending user-input requests remain visible while other tools run and are removed individually by matching `PostToolUse.tool_use_id` events.

For liveness, CLI sessions may use the hook parent pid as supporting evidence. Desktop sessions do not use the Codex app pid to prove an individual session is still active, because the Desktop app process can outlive any one conversation. Liveness changes affect effective state without deleting the retained record; state files are age-pruned after 7 days.

## Replay Verification

Fixtures live in:

```text
fixtures/hook-events/*.json
```

Run all fixtures:

```bash
node scripts/replay-hook-fixtures.js
```

Run one fixture:

```bash
node scripts/replay-hook-fixtures.js two-cli-sessions.json
```

The replay script creates an isolated temporary `AGENT_STATUSBAR_DIR`, invokes the lifecycle or status writer for each fixture step, verifies `state.d/`, rejects legacy `state.json` writes, and checks the expected lead session.

Claude fixtures use a temporary HOME and desktop environment values. Run
`node scripts/replay-hook-fixtures.js --provider claude` for Claude scenarios,
or `--provider codex` for the existing fixtures. Individual steps may select a
provider to test coexistence. `--report <path>` retains per-step states.

`node scripts/verify-claude-support-e2e.js` installs and executes hooks in a
temporary HOME, replays the desktop fixtures, and compiles production Swift
parsers and controller methods into a native replay. It records sound and URL
decisions without playing audio or activating apps. Reports, generated native
source, fixture states, and temporary settings remain under
`.tmp/claude-support-e2e/` for inspection.

Hook install/repair and hook-launched app behavior are verified by:

```bash
node scripts/verify-hook-manager.js
node scripts/verify-phase4-lifecycle.js
```

## Current Fixtures

| Fixture | Coverage |
|---|---|
| `two-cli-sessions.json` | Two CLI sessions exist in parallel; permission outranks tool/thinking. |
| `cli-desktop-parallel.json` | CLI and desktop sessions coexist; desktop permission request becomes lead and lifecycle end marks the session done. |
| `stale-background-cannot-win.json` | Old same-session tool events and background sessions cannot displace a permission lead. |
| `subagent-session.json` | `SubagentStart`, subagent-scoped prompt/tool/compact events, subagent permission, and `SubagentStop` update the corresponding session facts while keeping only the two Subagent labels visible. |
| `subagent-main-stop-session.json` | Main `Stop` is the only session-level done signal and clears active subagent facts. |
| `subagent-priority-session.json` | Single-session aggregation keeps main thinking/tool/compacting authoritative according to local priority, keeps subagent permission highest, and accepts later main `PostToolUse` / `Stop` after `SubagentStop`. |
| `compacting-session.json` | `PreCompact` shows context compaction as `compacting`, then `PostCompact` returns to `thinking`. |
| `needs-input-session.json` | `request_user_input` shows `needs_input`, outranks ordinary tool work, remains below permission, and returns to `thinking` after the answer. |
| `transcript-path-session.json` | Writer preserves `transcript_path` across subsequent events for interruption recovery. |
