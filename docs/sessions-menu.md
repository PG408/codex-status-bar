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

The first layer sizes itself to its content each time it opens. Its width is
clamped between 260pt and the smaller of 560pt or 40% of the current screen's
visible width. The 260pt minimum takes precedence on exceptionally narrow screens.
Summary labels, section headers, project headers and single-line session rows
share the resulting width. Settings stays 260pt wide. The bottom contains
`Settings ›` and `Quit Agent Status Bar` (Command-Q).

Content uses a shared 16pt left inset, measured in a tracking native menu:
Settings/Quit title fields start at 14pt and their text-cell padding is 2pt.
Session icon frames, summary tag edges and header text origins align to that
16pt text origin. Text fields subtract their own padding rather than adding
another indent. Native selected-background pixels begin/end 5pt inside each
edge; session hover backgrounds use the same insets. Settings labels share the
same text origin.

Sizing uses the actual fonts and weights to measure complete session titles,
attention/CLI accessories, summary labels and project names/counts. Title sizing
uses the title cell's natural `cellSize`, rounded up and compared with its
intrinsic size, so AppKit's text-cell padding is included without guessed slack.
The same measurement positions attention symbols. On opening, the shell
reconciles the shared row width with the actual native menu window width.
All rows share one right-aligned time column; running timers reserve room for `h:mm:ss`
and its current elapsed-time format. At least 24pt separates the title/accessory
area from that column. Native menu measurement includes the Settings arrow and
Quit shortcut. Titles exceeding the available width end in an ellipsis.

Width and time-column measurements remain fixed until the menu closes, including
timer, relative-time, status and group refreshes. If additional summary labels
appear while a narrow menu is open, they wrap to keep their complete text visible
without widening the menu. The next opening measures the latest content again.

- The summary shows nonzero colored labels: `1 Running` (blue), `2 Done` (green),
  `1 Needs auth` (red), and `1 Needs input` (orange). Empty/resting lists show
  one gray `All idle` label. Counts include only visible sessions.
- `Sessions` lists Codex and Claude desktop Code sessions from `state.d`.
- By default all visible sessions share fixed project groups, including
  permission and input requests. Group names sit on the left and counts align
  on the right, using small, muted text.

### Grouping and Sorting

Settings' List section persists `Group by` (`sessionMenuGrouping`) and `Sort by`
(`sessionMenuSorting`). Missing or invalid preferences use Project and Recent
input, preserving the existing default behavior.

| Group by | Rule |
|---|---|
| Project | Existing fixed-directory and visible-parent merge rules. |
| Status | Fixed order: Needs You (Needs auth/Needs input), Running, Done (unread only), Other. Empty groups are omitted. Categories reuse the five-state presentation mapping. |
| None | One flat list, without group headers. |

Recent input orders descending by `lastPromptAt`, then legacy `ts`. Recent
activity orders descending by normalized `Session.lastActivityAt`, then `ts`.
That activity value includes real tool/completion/interruption activity, preserves
activity across SessionStart, and uses the existing legacy-file fallback rules.
`rowActivityAt` is the raw relative-time display value; it is not the activity
sort source. Equal timestamps use session ID for a deterministic order.
Project groups follow their newest member under the chosen sort; status groups
keep their fixed category order and sort only their members.

Order and group membership are captured with width when opening the menu.
Status dots, counts and time continue to update, while state/Prompt/activity
changes do not move existing rows or groups. New visible rows append to their
existing group where possible, otherwise to a new trailing group. Hidden or
deleted rows disappear immediately; other rows retain their order. Settings
changes are saved and regroup/reorder the open menu immediately.

### Settings Panel

`Settings` opens one 260pt custom `NSMenuItem.view`, with these sections:

| Section | Controls |
|---|---|
| Menu bar | Timer, Session name, Status text switches. |
| Notices | Sounds switch; Show for: 10 sec, 30 sec, 1 min, 3 min, 5 min, Never; Shortcut records or clears the current binding. |
| List | Hide idle after: 5 min, 15 min, 30 min, 1 hour, 12 hours, 24 hours, 7 days; Group by: Project, Status, None; Sort by: Recent input, Recent activity. |

Switches draw a system-accent on track and a gray off track, including in the
non-key menu window. They retain native button action and accessibility behavior.
Show for, Hide idle after, Group by and Sort by show their current value with
the secondary-color SF Symbol `chevron.up.chevron.down` (9.5pt), visually centered
beside the value. Clicking opens a small popover-style option panel inside the same Settings
menu view, with every option visible and the current value checked. Clicking a
row selects it and closes only the option panel. Esc or clicking elsewhere in
Settings cancels without changing values; clicking outside the menus retains
normal native menu dismissal. Arrow keys move the focused option; Return or
Space selects it, and Tab dismisses it back to the value button. A focused value
button opens with Space, Return or an arrow key, or accessibility activation. Triggers and
option rows retain accessibility labels, selected/expanded state and focus
notifications.

The checked option initially covers the value button's row. Other options extend
above and below it. If the panel would cross a Settings edge, the entire panel
shifts just enough to stay within an 8pt inset, without clipping any option.

Direct native popup tracking did not expand reliably inside the parent menu.
The option panel instead uses an opaque popover-style surface and an explicit event-tracking
loop inside `NSMenuItem.view`; this also handles Esc, which ordinary local event
monitors miss during native menu tracking. No additional settings window is
opened. Option text is measured with the drawing font; the floating panel stays
inside the unchanged 260pt Settings view. Native first-level and Settings menus
remain open after selection, as verified with both menus expanded.

Values persist immediately using the existing keys and ranges; grouping/sort
changes rebuild the open menu immediately. Panel rows do not use
full-row blue hover selection. An unavailable shortcut appears red in its row.

The gray footer shows `version · State folder · Reset`. State folder reveals
the existing state directory; Reset uses the existing direct cleanup action.
The shortcut row uses the existing recorder and its Clear Shortcut control.
Application icons always follow the lead provider. Old `iconStyle` and
`selectedPetId` preferences are ignored and excluded from legacy migration.

### Project Directories

Project groups use the session's fixed directory: Claude desktop metadata `cwd`,
then `originCwd`; Codex's read-only `threads.cwd` from `~/.codex/state_5.sqlite`.
If neither supplies a usable absolute path, the existing hook `project` label
(or `Other`) remains the fallback. Changing the hook's live cwd does not change
a group when a fixed directory is available.

Among visible sessions participating in project groups, descendant directories
merge into the outermost visible directory. Matching respects path components:
`/a/b/c` is inside `/a/b`, while `/a/bc` is not. Group titles use the outer
directory's basename. Hidden outer sessions do not create project groups or
absorb children. Attention sessions participate normally. Independent paths
with the same basename remain independent groups. This affects display grouping
only; session identities, lead selection and unread records are unchanged.
`node scripts/verify-project-grouping-e2e.js` replays writers, temporary desktop
metadata, read-only SQLite lookups and production menu snapshot/grouping rules;
reports are saved under `.tmp/project-grouping-e2e/`.

## Session Rows

With Recent input selected, rows sort by the latest main-thread `UserPromptSubmit` time (`lastPromptAt`),
newest first, with `ts` as the fallback for old records. Tool and lifecycle events
preserve this timestamp. Project groups follow their newest member under the selected sort
and retain the fixed-directory and nested merging rules above. State priority
continues to select the ordinary menu bar lead, independently of list order.

With Project grouping selected, the Sessions section uses the directory rules above, falling back to `project` or `Other`. Each group header is a small secondary label aligned with the source icon's left edge and shows the number of visible sessions in that group.

Each session row is a custom AppKit view with:

- thread name from the latest matching `thread_name` in `~/.codex/session_index.jsonl`, truncated before it can overlap the timer or badge
- permanently deleted ChatGPT threads are removed when their deletion marker appears in `~/.codex/.codex-global-state.json`
- `Side Chat` when the session is a Codex Side Chat detected from local Codex Global State prompt history
- elapsed timer for running work; resting and attention rows show relative activity time
- a cached 16pt source application icon read at runtime from the installed app, falling back to `Cx` / `Cl`
- a small status dot over the source icon's bottom-right corner: permission red, input orange, running work blue, completed and unread green; read completions and idle have no dot
- bold titles for unread completions
- a red `hand.raised.fill` after permission titles, or orange `questionmark.bubble.fill` after input titles; selected rows retain the color with a white halo
- a small `CLI` label only for terminal Codex sessions; desktop rows have no surface badge

Rows are 24pt high and use one line: source icon, title, optional CLI label,
then a right-aligned time. Running work keeps its elapsed timer. Other rows use
muted `now`, `5m`, `2h`, or `3d` text, measured from the recorded `lastActivityAt`
and falling back to `ts` when it is absent. Partial units round down; future
timestamps display `now`. This display fallback does not alter idle hiding or
the chosen sorting. Long titles truncate before the label or time.
Dots retain their blue/red/orange/green status color when the row is selected.
Their 1.5pt ring becomes white on the blue selection background. Unselected rows
keep the appearance-aware menu background ring. Menu bar dots are unchanged. Running
work includes thinking, tools, compaction and subagents. `SessionMenuRules.status`
maps all four to `Running` (blue), permission including Guardian/subagent requests
to `Needs auth` (red), input requests to `Needs input` (orange), and unread `done`
to `Done` (green). Idle, read done and stale waiting all display `Idle` without a
dot; interrupted/failed turns already recovered to idle follow the same rule.
Claude `background` is a running-category exception: it displays `Background`
with a blue breathing dot and a continuing timer, and is included in Running
counts/groups. It is not a completion and has no unread green dot.
The row tooltip, accessibility, status text and menu bar use this same mapping.
Detailed tool labels remain in state records and are not rendered. Running dots
always breathe gently, with no duration-based fast flashing. Accessibility also
includes the timer. Resting icon-only layout and timer visibility stay unchanged.
Source images are not bundled as new assets. Hover uses selected menu text
color in light and dark appearances. Open menus
refresh summary counts and rebuild sections when attention states change.

Claude desktop identity is the host `local_<uuid>`, not the underlying CLI id.
Hooks write `claude-local_<uuid>.json` with `sessionId` and `hostSessionId` set
to the host; `cliSessionId` records the current CLI id for transcript/metadata
fallback. When metadata has `cliSessionId`, each hook must match its input
`session_id` against it. Before that field exists, the hook checks at most 12
ancestors: the nearest claude CLI must have the desktop app's
`Contents/Helpers/disclaimer` as its immediate parent. A sh/zsh between the hook
and that CLI is allowed. A nested `claude -p` with shell/node/codex as its parent
cannot borrow a more distant desktop ancestor or overwrite desktop state.
Read failures reject the event; metadata is checked again on the next event.
This allows a new desktop session's first Prompt, tools and completion notice
before its metadata has a CLI ID. Metadata arrival keeps the same host row,
timer and unread identity, without migration or duplicate completion.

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
banner is removed as well, without a sound or new unread record.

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
`duration_ms`; idle and done rows show relative activity time. When task
records are unavailable, legacy hook timing remains the fallback.

Claude timing uses the main `UserPromptSubmit` hook timestamp. Tool, permission,
pending-input, subagent and compaction transitions preserve that origin.
Idle Claude compaction, including manual `/compact`, does not create a task,
restart timing or update completion/activity timestamps. Its compact-resume
event also leaves an ended session unchanged. An unfinished turn still shows
Running during compaction and retains its original timer.

Malformed idle-compaction states written by older versions can settle to done
from same-Prompt `end_turn` plus a successful matching stop-hook summary. This
requires proof that compaction reset the task start, with no later main work or
pending tools/input/agents. It is a display overlay: state-file bytes are left
untouched and no sound, unread dot or completion notice is created. Missing
proof follows the existing stale/liveness rules; a true running compaction is
not inferred complete from an older transcript ending.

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
current prompt only when no background tasks remain. Pending background Bash,
Agent or Monitor work from either the hook payload or main transcript keeps the
session in `Background`, with no sound, completion notice or unread mark. A
later prompt runs normally; a Stop with no pending work completes once.
If all recorded tasks have terminal notifications but Claude is not awakened,
the existing transcript reader completes after two minutes without new activity.
Unknown payload identities or missing terminal proof remain Background until a
later Stop can resolve them. `StopFailure`, user interruption and cleanup stay silent.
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

Codex turns dispatched by Claude Code also skip completion sound, notices and
unread marks, because their results return to Claude Code. They remain listed
with normal running status and timers; permission and input requests still
produce attention notices. A later Prompt in the same thread without
`CLAUDECODE=1` restores normal completion alerts. The turn-scoped source and
transcript recovery fallback are defined in `docs/hook-events.md`.

Menu bar notices override ordinary status text and timers. Names use the same
20-character Unicode truncation, with `…` for longer names.

Permission and input requests display the source icon with a red or orange dot,
then `<name> · Needs auth` or `<name> · Needs input`. They remain until the
session leaves that state. The earliest outstanding request is shown; `+N`
counts the others. Later tool events do not reorder outstanding requests.
Resolving one reveals the next. Opening a session alone does not resolve its
request. State notification sounds still occur immediately.

Completions show a static green dot and the oldest unread completed session's
name. `+N` counts the other queued unread completions. `Show for` in Settings' Notices section
offers 10 seconds, 30 seconds, 1 minute (default), 3 minutes, 5 minutes and Never;
the checked preference persists (`completionNoticeDuration`, with `-1` for Never).
Missing or invalid values fall back to one minute. Changing the selection takes
effect immediately: a finite duration starts a fresh timer for the current item
from the change time; Never removes its deadline. Reselecting the checked option
does not restart the timer.

Menu row activation, notice left-click and the shortcut share the same read-and-open
path. Opening the displayed completion marks it read, removes it from the queue
and immediately starts the next item with a fresh lifetime. External reads,
deletion and archival remove queue entries too. A new turn clears unread and
removes that entry; with a finite duration, an already displayed completion
remains until its original deadline so the new turn does not preempt it.
New completions join the queue
without replacing its head or resetting its timer. At expiry, presentation stops
without automatic rotation. Its unread green dot remains and the shortcut can
still find it. With a finite duration, restart restores unread records without
replaying old notices.

Never keeps the queue head visible until explicit removal: opening it, an
external read, a new turn, deletion or archival. Removal immediately reveals
the next item; an empty queue returns to ordinary rendering. The entire Never
queue is exempt from the one-hour unread cleanup, including across restarts;
restoring its head does not replay sounds. Switching back to a finite duration
restores normal unread cleanup for other entries. The current item receives
its full new duration before age-based cleanup resumes for it.

Priority is attention notice, completion notice, ordinary lead rendering.
Attention interrupts a completion. When attention clears, an unexpired completion
resumes with its original deadline; interruption time still counts. An expired
completion does not resume automatically. A Never completion resumes without
a deadline when attention clears.

Ordinary left-click on any displayed notice opens that notice's session. Without
a notice it opens the menu. Right-click, Control-click and Option-click always
open the menu. The displayed queue head remains the target when it has `+N`.

`Shortcut` in the Settings panel records or clears a global session shortcut, default `⌃⌥⌘J`.
A press opens the visible notice, otherwise the oldest unread completion,
otherwise the menu. Carbon `RegisterEventHotKey` requires no Accessibility
permission. Conflicts produce a menu warning rather than a crash. In the
recording panel, Escape cancels; Delete or Clear Shortcut clears. This preference
is separate from the removed Codex visibility shortcut. A successfully registered
shortcut keeps the application running even without live agent applications.

`Session name`, beside the other Menu bar controls in Settings, defaults off and persists.
Ordinary rendering shows names only for a visible running lead (thinking, tool,
compacting, including subagent work). Idle, done and waiting show only the icon.
Running layout is icon, enabled name, status text and timer, with existing gaps
and no reserved space for disabled segments. The tooltip retains the full name.
Both notice types always display their names independently of these switches.

Normal completion marks a row unread: a green dot and bold title. A read done
row has no dot and its tooltip says `Idle`. Summary `done`
counts only visible unread rows, not every resting/done session. Unread records
are stored in `~/.agent-status-bar/unread-completions.json`, outside `state.d/`,
and survive restart. Finite notices are not replayed after restart; Never
restores the oldest queued unread completion.

An unread record clears when any of these occurs:

- The user clicks that session in the menu.
- One hour has passed since normal completion (except when Never is selected).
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

## Hide idle after

`Hide idle sessions` supports:

- 5 minutes
- 15 minutes
- 30 minutes
- 1 hour
- 12 hours
- 24 hours
- 7 days

This setting hides resting (`idle`, `done`, `waiting`) sessions after the selected
duration since `lastActivityAt`. A Prompt starts activity; completion, failure or
interruption starts the resting countdown from the end of that work. Running
and tool events may refresh activity, while permission and input requests always
remain visible. Both providers follow the same rules.

Opening or resuming a desktop session only refreshes its write timestamp (`ts`).
`SessionStart`, including compaction recovery, preserves the previous activity
time and cannot bring an expired resting row back. A resting session with no
Prompt or activity is hidden until real work begins. Transcript-only completion
or interruption uses the terminal event's timestamp, not the time it is polled.

Legacy files without `lastActivityAt` use `lastPromptAt`, then `ts` if their shape
does not indicate an opening-only SessionStart. Lifecycle writes carry this
inferred time forward before replacing legacy state. An explicit zero activity
value without a Prompt never falls back to a later write timestamp.

State files are retained independently for 7 days using `ts`. Increasing the
visibility window restores retained sessions whose activity falls within it.
The chosen list order, unread records and notices are independent of these visibility rules.
When no rows qualify, the menu shows `No active agent sessions`.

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
The menu bar icon always follows the lead provider and uses its installed
full-color application icon. The shared status dot carries the state color;
running dots breathe gently. Old icon selections have no effect.

Run `node scripts/verify-session-opening-e2e.js` to replay actual hook-written
states through the production click handler and SQLite lookup. The test records
open requests instead of activating apps; reports are saved under
`.tmp/session-opening-e2e/`.
