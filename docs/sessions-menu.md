# Sessions Menu

The Sessions menu lists Codex and Claude desktop Code sessions from `state.d`. The
status bar still renders one lead session, selected by the same priority rule:

1. `permission`
2. `needs_input`
3. `tool`, `thinking`, or `compacting`
4. most recent `idle`, `done`, or `waiting`

The menu lists sessions from:

```text
~/.agent-status-bar/state.d/<session_id>.json
```

## Menu Sections

The menu keeps the session list prominent and groups secondary choices into native submenus:

- `Sessions`: Codex and Claude desktop Code sessions from `state.d`.
- Top summary: visible running, attention and unread completion counts, for example `1 running · 2 done`; otherwise `All idle`.
- `Needs You`: visible permission and input requests, excluded from the project groups below.
- Direct options: timer, status text, notification sounds, and `Hide Idle Sessions`.
- `Appearance`: Default follows the lead provider; installed Codex Pets remain available.
- `Diagnostics`: reveals the state directory or resets status.
- `About Agent Status Bar...`: opens the standard macOS About panel with version information.

### Project Directories

Project groups use the session's fixed directory: Claude desktop metadata `cwd`,
then `originCwd`; Codex's read-only `threads.cwd` from `~/.codex/state_5.sqlite`.
If neither supplies a usable absolute path, the existing hook `project` label
(or `Other`) remains the fallback. Changing the hook's live cwd does not change
a group when a fixed directory is available.

Among visible sessions participating in project groups, descendant directories
merge into the outermost visible directory. Matching respects path components:
`/a/b/c` is inside `/a/b`, while `/a/bc` is not. Group titles use the outer
directory's basename. Hidden outer sessions and sessions shown only in
`Needs You` do not create project groups or absorb children. Independent paths
with the same basename remain independent groups. This affects display grouping
only; session identities, lead selection and unread records are unchanged.
`node scripts/verify-project-grouping-e2e.js` replays writers, temporary desktop
metadata, read-only SQLite lookups and production menu snapshot/grouping rules;
reports are saved under `.tmp/project-grouping-e2e/`.

## Session Rows

The Sessions section groups rows by the directory rules above, falling back to `project` or `Other`. Each group header is a small secondary label aligned with the session title column and shows the number of visible sessions in that group.

Each session row is a custom AppKit view with:

- thread name from the latest matching `thread_name` in `~/.codex/session_index.jsonl`, truncated before it can overlap the timer or badge
- permanently deleted ChatGPT threads are removed when their deletion marker appears in `~/.codex/.codex-global-state.json`
- `Side Chat` when the session is a Codex Side Chat detected from local Codex Global State prompt history
- elapsed timer for `thinking`, `tool`, and `compacting`; `needs_input` has no timer
- a cached 16pt source application icon read at runtime from the installed app, falling back to `Cx` / `Cl`
- a small status dot over the source icon's bottom-right corner: permission red, input orange, running work blue, completed and unread green; read completions and idle have no dot
- bold titles for unread completions
- a small `CLI` label only for terminal Codex sessions; desktop rows have no surface badge

Rows are 24pt high and use one line: source icon, title, optional CLI label,
then a right-aligned timer. Long titles truncate before the label or timer.
Dots retain their blue/red/orange/green status color when the row is selected.
Their 1.5pt ring becomes white on the blue selection background. Unselected rows
keep the appearance-aware menu background ring. Menu bar dots are unchanged. Running
work includes thinking, tools, compaction and subagents. Waiting and idle have
no dot. The row tooltip exposes the full status, such as `Running cmd` or
`Awaiting permission`; accessibility also includes the status and timer.
Source images are not bundled as new assets. Hover uses selected menu text
color in light and dark appearances. Open menus
refresh summary counts and rebuild sections when attention states change.

Claude desktop identity is the host `local_<uuid>`, not the underlying CLI id.
Hooks write `claude-local_<uuid>.json` with `sessionId` and `hostSessionId` set
to the host; `cliSessionId` records the current CLI id for transcript/metadata
fallback. Each hook must also match its input `session_id` against that host's
metadata `cliSessionId`. Nested `claude -p` processes that inherit desktop
environment variables fail this check and cannot write or overwrite state.
Missing, unreadable or stale metadata is checked again on the next event.

On startup and reload, legacy files with the same host are merged into the host
file using the greatest `ts` (equal timestamps prefer the existing host file).
Older files are removed without settling them as done or consuming completion
events. Unread records and consumed completion keys move to the host key;
duplicates merge, and an existing banner keeps its expiry and count. A new
running turn still clears unread under the usual rules. Clicks, read receipts
and later CLI rotations use the same host identity. Migration and writers share
file locks; busy migrations retry while presenting only the latest record.
Legacy records without a valid host remain separate under their CLI file ids;
Codex identities are unchanged.

Claude titles and archive status use desktop metadata matched first by the
state record's `hostSessionId` (`local_<uuid>`); `cliSessionId` is a fallback.
This keeps forked sessions addressable when their CLI identity differs from the
desktop metadata. The hook's `session_title` remains the title fallback.
Archived Claude sessions are hidden and settled using the shared archive handling.

Claude deletion renames `local_<uuid>.json` to `deleted_<uuid>` in the same
account/org directory. The UUID filename is authoritative even when the file's
CLI identity differs. A matching deleted marker removes the session from the
menu, lead selection and its state file, clears its unread record, and
cannot produce a completion sound or new unread record. A stale menu click
rechecks metadata and does not open a deleted host. An already visible completion
banner retains its eight-second lifetime.

Missing metadata alone is not deletion. With readable metadata directories,
absence of both names starts a continuous ten-minute observation. Only after
more than ten minutes may an `idle` or `done` session be hidden; active and
attention states stay visible. The state file is retained. Reappearance restores
the row and clears the observation. An unreadable directory preserves known
metadata and produces no deletion/hiding; it resets the missing observation,
which also restarts after the status bar app restarts. An existing but partial
or malformed local JSON is not evidence of absence and uses the title fallback.

Codex deletion and Side Chat rules do not apply to Claude sessions. Both
providers participate in the same lead priority and project grouping. These
cases are replayed in `node scripts/verify-claude-support-e2e.js` using temporary
account/org directories and production metadata/deletion methods.

If the thread name cannot be read and the session is not recognized as a Side
Chat, the row shows `Unknown`.

Timers use the main turn's `task_started.started_at` from the task transcript.
Compaction, repeated hooks, and child-agent activity keep that same origin.
The App also reads the matching task record directly, so an already-running
session with stale hook state is corrected without waiting for another hook.
Codex writers cache the matched record in `taskRecord`; a transcript-path change
triggers a new lookup, retaining the same turn's recorded origin if the new
file contains only continuation events. Completed records retain Codex's
`duration_ms`; idle and done rows still do not display a timer. When task
records are unavailable, legacy hook timing remains the fallback.

Claude timing uses the main `UserPromptSubmit` hook timestamp. Tool, permission,
pending-input, subagent and compaction transitions preserve that origin.

Run `node scripts/verify-task-timing-e2e.js [state-file]` to replay task timing
and compaction recovery in isolated state directories. The optional state
file supplies a real task transcript; its terminal events are removed only
in an isolated copy for recovery replay. Reports are saved under
`.tmp/task-timing-e2e/`.

Hover uses the system selection material so text, icons, and badges stay readable in light and dark menu appearances.

## Notification Sounds

Codex completion sounds require a matching main-turn `task_complete` record written
after the App started observing. `Stop`, `SessionEnd`, interruption, prompt
rewrite, and a `done` state alone cannot authorize playback. The App checks
again on subsequent polls when the completion record arrives after the hook.
Each session/turn completion is consumed once, including while sounds are
muted, so cleanup and history replay do not repeat it. Permission prompts keep
their existing sound.

For Claude, a normal main `Stop` supplies the completion evidence for the
current prompt. `StopFailure`, user interruption and cleanup stay silent.
Completion consumption and the sound preference are shared across providers.

Run `node scripts/verify-completion-sound-e2e.js [transcript]` for isolated
writer-to-native notification replay. The optional transcript supplies a real
interrupted turn. The test records playback decisions without playing audio;
reports are saved under `.tmp/completion-sound-e2e/`.

## Completion Notices and Unread Sessions

The same one-shot normal-completion decision drives sound and visual notices.
Muted sound does not suppress the visual notice. Interrupted turns, StopFailure,
cleanup without normal completion, startup history and repeated observations
do not create notices or unread records.

For about eight seconds the menu bar shows the completed session's application
icon and `<session name>`, without a checkmark prefix. Its icon carries a static
green completion dot, using the same green and geometry as unread menu rows.
This temporary dot does not change persisted read/unread decisions. Names
truncate at about 20 Unicode characters.
Successive completions replace the notice with the latest one and add `+1`,
`+2`, etc., and restart the eight-second lifetime. An active notice has the
highest menu bar priority: same-session new turns, subagent work, other running
sessions and permission/input requests cannot preempt it. Only clicking the
noticed session row or expiry dismisses it. Read signals, unread cleanup and
session removal do not end an already displayed notice. Notification sounds
still follow current state transitions immediately while the notice is visible.
After expiry the current lead session is rendered normally, with permission
and input requests taking their usual priority, even if timers and status text
are disabled.

Normal completion marks a row unread: a green dot and bold title. A read done
row has no dot, with `Done` still available in its tooltip. Summary `done`
counts only visible unread rows, not every resting/done session. Unread records
are stored in `~/.agent-status-bar/unread-completions.json`, outside `state.d/`,
and survive restart; temporary notices are not replayed after restart.

An unread record clears when any of these occurs:

- The user clicks that session in the menu.
- One hour has passed since normal completion.
- The session starts a new turn or resumes running.
- For Claude, desktop metadata `lastFocusedAt` (milliseconds) is later than the
  completion timestamp. At completion, the record is already read if Claude is
  frontmost and this session has the most recent valid `lastFocusedAt` among
  all desktop metadata, including untracked sessions. Ties are treated as
  unknown. Missing/malformed metadata retains the timeout fallback.
- For Codex desktop sessions, a row in `~/.codex/state_5.sqlite` table
  `thread_read_receipts` has `first_unread_turn IS NULL`. Reads also require
  the expected `thread_id`, `revision`, and `last_published_turn` fields.
  Missing rows, tables, fields or query failures are unknown, not read. This
  read-only query follows the existing SQLite access method and observes WAL
  updates. CLI sessions do not use desktop receipts.

Run `node scripts/verify-completion-notices-e2e.js` for isolated writer-to-native
completion, read-receipt, persistence and menu rendering replay. Reports and
light/dark selected-row screenshots are saved under `.tmp/completion-notices-e2e/`.

## Hide Idle Sessions

`Hide idle sessions` supports:

- 5 minutes
- 15 minutes
- 30 minutes
- 1 hour
- 12 hours
- 24 hours
- 7 days

This setting controls how long resting sessions remain visible in the menu. Session state files are retained independently for 7 days. Increasing the visibility window immediately restores retained sessions whose timestamps fall within the newly selected duration. When every retained session exceeds the selected duration, the Sessions section shows no active Codex sessions.

Side Chat rows use a shorter menu-only rule: after a Side Chat has been resting
for 5 minutes, it is hidden from the Sessions menu without deleting its state
file. A later hook event updates the retained session and makes it visible again.

## Click Focus

Clicking a Codex session row looks up its session ID in the local Codex thread
database, regardless of its CLI or APP source. A matching thread opens through
`codex://threads/<sessionId>` in the App. Legacy state files can use their
filename ID when `sessionId` is empty.

The lookup runs at click time, so a newly indexed or removed session is handled
without reopening the menu. A missing, invalid, permanently deleted, or
unreadable session produces no action. Clicking does not fall back to a terminal,
editor, or generic App activation. Indexed archived threads use the same link;
the App controls how archived threads are presented.

Source badges continue to use the hook surface metadata documented in
`docs/hook-events.md`. The stored `focusTarget` does not control row clicks.

Clicking a Claude row opens `claude://claude.ai/epitaxy/<hostSessionId>`, using
the desktop `local_<uuid>` identity rather than the hook's CLI session ID.
The menu bar Default icon follows the lead provider. Codex uses its existing
template; Claude uses a neutral monochrome star. State tint and timer behavior
are unchanged. A selected Codex Pet overrides the default source icon.

Run `node scripts/verify-session-opening-e2e.js` to replay actual hook-written
states through the production click handler and SQLite lookup. The test records
open requests instead of activating apps; reports are saved under
`.tmp/session-opening-e2e/`.
