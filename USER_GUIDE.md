# User Guide

This guide explains how to run Agent Status Bar locally, install hooks, use the
menu, test states manually, and recover from common local failures.

## Install From Source

Build and launch the app:

```bash
./build.sh
open -g build/AgentStatusBar.app
```

Install or repair Codex hooks:

```bash
node scripts/install-agent-statusbar.js
```

Codex may ask you to review command hooks. If the menu bar icon appears but
status never changes, open Codex and check:

```text
/hooks
```

## Menu Options

| Option | Effect |
|---|---|
| Settings / Menu bar | Timer, Session name and Status text switches. |
| Settings / Notices | Sounds switch, Show for duration (including Never), and Shortcut recording/clearing. |
| Settings / List | Hide idle after: 5 min, 15 min, 30 min, 1 hour, 12 hours, 24 hours, 7 days. |
| Settings footer | Version, State folder (Finder), and Reset (clears local display state). |

Settings is one compact panel. Value buttons open all available options with
the current value checked. Click an option to select it, or press Esc/click
outside the option panel to cancel. Selection keeps the Settings and session
menus open. Duration values apply and persist immediately. A shortcut conflict
appears red as `Unavailable`.

## Sessions Menu

The Sessions section groups tracked sessions by project. Each row shows:

- the latest thread name from local Codex metadata;
- `Side Chat` for Codex Side Chat sessions that do not have a formal thread name;
- an elapsed timer when the session is active;
- the installed source application's icon before the title, or `Cx` / `Cl` when unavailable;
- a status dot on the source icon: red for permission, orange for input, blue for running work, green for unread completion; read completions and idle have no dot;
- a small `CLI` label only for terminal sessions.

The content-sized menu starts with colored labels for visible Running, Done, Needs auth
and Needs input counts, or gray `All idle`. Settings' List section offers
Group by (Project, Status, None) and Sort by (Recent input, Recent activity).
Project/Recent input is the default, retaining nested-directory merging.
Order stays fixed while the menu is open; new selections apply on the next
opening. Resting and attention rows show relative activity time. Long titles
truncate before time. Hover shows the full status in a tooltip.
Unread completions have bold titles and appear in the summary's `done` count.
They clear on a menu click, a new turn, a supported desktop read signal, or
after one hour. A menu bar notice identifies each normal completion even when
sounds are muted; attention requests take precedence. Notices last one minute
by default; Never retains the queue until explicit removal and skips one-hour
cleanup. Application icons always follow the lead provider.

Clicking a Codex row opens its indexed thread through `codex://threads/<sessionId>`.
Clicking a Claude row opens `claude://claude.ai/epitaxy/<hostSessionId>`.

Side Chat rows are grouped under the same project as the hook event that created
their status record. Their title is intentionally generic: Agent Status Bar uses
local Codex Global State only to recognize that the session is a Side Chat, not
to show the Side Chat prompt as the row name.

## Manual State Testing

The app polls local state records every 0.4 seconds. Use the development helper
to force a local `dev` session:

```bash
node scripts/dev-state.js idle
node scripts/dev-state.js thinking
node scripts/dev-state.js tool
node scripts/dev-state.js compacting
node scripts/dev-state.js permission
node scripts/dev-state.js needs_input
node scripts/dev-state.js waiting
node scripts/dev-state.js done
```

Run a short demo:

```bash
node scripts/dev-state.js demo
```

## Common Issues

### The icon does not appear

Run:

```bash
./script/build_and_run.sh --verify
```

If the command succeeds but no icon is visible, check:

- whether macOS has enough menu bar space;
- whether `AgentStatusBar` is running in Activity Monitor;
- whether `~/.agent-status-bar/app.log` has recent render lines;
- whether `node scripts/dev-state.js thinking` forces a visible state.

### Hooks are installed but status does not change

Run the installer again:

```bash
node scripts/install-agent-statusbar.js
```

Then check Codex hook trust with `/hooks`. Agent Status Bar can write hook
configuration, but it cannot bypass or reliably read Codex's private hook trust
state.

### Existing sessions do not show up

Codex may not reload hook configuration into sessions that were already running
when hooks were installed or repaired. Send a new prompt or start a new Codex
session after hooks are trusted.

### `hooks-discovery.jsonl` does not grow

`~/.agent-status-bar/hooks-discovery.jsonl` is a debug-only discovery log. It is
written only when hook commands run with:

```bash
AGENT_STATUSBAR_DEBUG=1
```

Normal status updates use `state.d` and `app.log`.

### A session looks stale

Use `Reset Status` from the menu. State files are display records, not permanent
storage. The app prunes corrupt, completed, idle, and inactive records according
to its local cleanup rules.

### The macOS menu bar stays visible over fullscreen video

First check System Settings → Menu Bar → **Automatically hide and show the menu
bar**. **In Full Screen Only** hides the bar during fullscreen use. Move the
pointer away from the top edge and dismiss any open menus before testing.

On macOS versions that run `MenuBarAgent`, a stuck menu-tracking state can keep
the entire bar visible even when the setting is correct. Capture recent state
immediately after reproducing the issue:

```bash
node scripts/diagnose-fullscreen-menubar.js > fullscreen-menubar.txt
```

The script reads a few preferences, process IDs, and recent system logs. It does
not capture the screen, change settings, restart processes, or alter hooks.
Use `--last 10m` to look further back (up to 15 minutes). Output may contain app
and window titles; review it before posting it in an issue.

Relevant `MenuBarAgent` messages include `mode=autoHide`,
`shownBy: menuTracking`, `pointer exited hot region`, and
`reveal blocked: menuTracking`. Menu tracking is normal while a menu is open;
these messages are useful when the bar remains visible after menus are closed
and the pointer has left the top edge. A Dock entry reporting a fullscreen Space
can confirm that the video entered native fullscreen.

In one macOS 27.2.1 investigation, the issue persisted with Agent Status Bar
stopped. Restarting **MenuBarAgent** cleared the tracking hold while the same
Firefox fullscreen Space remained active:

```bash
killall MenuBarAgent
```

macOS relaunches that user-session process. The menu bar may disappear briefly.
This targets a different component from `SystemUIServer`; restarting
`SystemUIServer` alone did not clear the observed hold. Fullscreen subsequently
worked after the same Agent Status Bar build was relaunched. The original trigger
was not established, so this recovery is not a permanent application fix.

If the problem returns, capture the logs before recovery and note the last menu
interaction, whether it followed a completion-notice click, and whether it also
occurs with Agent Status Bar stopped. Avoid adding an automatic restart loop;
preserving the failing state helps identify the trigger.

## Verify The Local Build

Run:

```bash
node scripts/replay-hook-fixtures.js
node scripts/verify-hook-manager.js
node scripts/verify-phase4-lifecycle.js
node scripts/verify-session-surface.js
node scripts/verify-menu-model.js
node scripts/verify-rename-migration-e2e.js
node scripts/verify-swift-state-rules.js
node scripts/verify-preference-migration.js
node scripts/verify-fullscreen-menubar-diagnostics.js
./build.sh
./script/build_and_run.sh --verify
```

## Uninstall

Remove only Agent Status Bar hooks:

```bash
node scripts/uninstall-agent-statusbar.js
```

Then quit the app and delete the app bundle if desired.

Local status files are stored under:

```text
~/.agent-status-bar/
```
