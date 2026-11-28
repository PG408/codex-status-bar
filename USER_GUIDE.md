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
| Show Timer | Shows elapsed time for active work such as thinking, tool use, and compacting. |
| Show Status Text | Uses the shared Running, Needs auth, Needs input, Done or Idle label, with the existing icon-only layout for resting sessions. |
| Notification Sounds | Plays a sound for permission requests and completed work. |
| Hide Idle Sessions | Controls how long resting sessions remain in the Sessions menu. |
| Appearance | Default follows the lead provider; installed local Codex Pets remain available. |
| Reveal State Directory | Opens the local status directory in Finder. |
| Reset Status | Clears local display state records. |
| About Agent Status Bar | Shows app and version information. |

## Sessions Menu

The Sessions section groups tracked sessions by project. Each row shows:

- the latest thread name from local Codex metadata;
- `Side Chat` for Codex Side Chat sessions that do not have a formal thread name;
- an elapsed timer when the session is active;
- the installed source application's icon before the title, or `Cx` / `Cl` when unavailable;
- a status dot on the source icon: red for permission, orange for input, blue for running work, green for unread completion; read completions and idle have no dot;
- a small `CLI` label only for terminal sessions.

The top line counts visible running sessions and sessions needing you, or says
`All idle`. Permission and input requests appear once in `Needs You`, above
the project groups. Rows use one line, with long titles truncated before the
timer. Hover shows the full status in a tooltip.
Unread completions have bold titles and appear in the summary's `done` count.
They clear on a menu click, a new turn, a supported desktop read signal, or
after one hour. An eight-second menu bar notice identifies each normal
completion even when sounds are muted; attention requests take precedence.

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
