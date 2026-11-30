
<a href="../../releases"><img src="assets/download.png" alt="Download AgentStatusBar.dmg for macOS" width="260"></a>
<br>
## Agent Status Bar

A tiny macOS menu bar app that shows **Codex and Claude desktop Code status**: thinking, running
tools, compacting context, waiting for permission, running subagents, or resting
after work is done. It has no window, no dock icon, no usage dashboard, and no
server component.

> Shows whether an agent is working, waiting for you, compacting, or done.
> 
<img width="710" alt="Agent Status Bar menu bar demo" src="assets/x-preview.gif" />
<br>


> [!WARNING]
> **Experimental software.** This project was built with Codex vibe coding and
> should be used at your own risk. It has not been exhaustively tested across all
> Codex surfaces, and Terminal / CLI scenarios are especially likely to vary by
> shell, terminal app, hook configuration, and Codex version.

> [!Important]
Agent Status Bar is strongly inspired by two reference projects [See acknowledgements](ACKNOWLEDGEMENTS.md):
>-  [ilyastorunn/codex-status-bar](https://github.com/ilyastorunn/codex-status-bar) provided the Codex-focused prototype and installation direction.
> - [m1ckc3s/claude-status-bar](https://github.com/m1ckc3s/claude-status-bar) provided the mature local-file plus macOS menu-bar architecture.
> 
---

## What it shows

- **Running** - thinking, tools, compaction and subagent work share a gently breathing blue dot and the existing timer.
- **Needs auth** - a red dot when a session, subagent or Guardian needs permission.
- **Needs input** - an orange dot while waiting for an answer.
- **Done** - a green dot for a completed, unread session.
- **Idle** - no dot for idle, read completions or stale waiting sessions.

The content-sized menu shows colored session counts and project groups. Running rows
show elapsed time; other rows show relative activity time. Settings opens one
compact panel:

- **Menu bar:** Timer, Session name and Status text switches.
- **Notices:** Sounds, Show for (including Never), and Shortcut recording/clearing.
- **List:** Hide idle after (5 minutes to 7 days), Group by (Project, Status, None), and Sort by (Recent input, Recent activity).
- **Footer:** version, State folder and Reset.

Value buttons open a checked option panel for direct selection. Duration values
apply immediately; grouping and sorting apply when the menu next opens. Application icons always
follow the lead provider.

## Where it works

| Surface | Tracked? | Notes |
|---|---:|---|
| Codex Desktop sessions | Yes | Desktop rows prefer `codex://threads/<sessionId>` for click focus. |
| Codex CLI sessions | Yes | Rows open the matching indexed session in Codex Desktop. |
| Claude desktop app, Code tab | Yes | Desktop-only Claude Code sessions; application icons and direct conversation links. |
| Claude terminal CLI or SDK processes | No | Hooks require the desktop entrypoint and host session ID. |
| Multiple simultaneous sessions | Yes | The menu bar selects one lead session; the menu lists all tracked sessions. |
| User action requests | Yes | Permission is highest priority; explicit input requests come next. |
| Subagent activity | Yes | Work displays Running; permission displays Needs auth. |
| Archived Desktop chats | Best effort | Archived or missing threads may only bring Codex forward. |
| Exact terminal tab focus | No | Terminal tab/window precision is not implemented. |
| ChatGPT or unrelated OpenAI apps | No | Only Codex hook events are tracked. |

## Known issues

### Goal continuation may not show live activity

Codex `/goal` continuation may keep working without dispatching the same hooks
as a normal prompt. In that case, Agent Status Bar may keep showing the previous
state, such as `done`, until a normal prompt or a later hook event arrives.

## Requirements

- macOS 12+
- Codex with hook support
- Node.js
- Xcode Command Line Tools when building from source

## Install

### Option A - Download the release DMG

Download the latest `AgentStatusBar.dmg` from [Releases](../../releases), open
the disk image, and copy `AgentStatusBar.app` to `/Applications` or another
local app folder.

> [!CAUTION]
> Release DMGs are preview artifacts. They are not currently signed with a
> Developer ID certificate and are not notarized by Apple. On first launch,
> macOS Gatekeeper may require you to right-click the app and choose **Open**, or
> allow it from **System Settings -> Privacy & Security**.

After launching the app, install or repair Codex hooks from the repository:

```bash
node scripts/install-agent-statusbar.js
```

The installer merges project hooks into `~/.codex/hooks.json`. When `~/.claude/`
exists, it also updates `~/.claude/settings.json` for Claude desktop Code
sessions. Existing settings and unrelated hooks are preserved, and existing
files are backed up before changes. Running the app also performs this repair
on startup. Claude user-hook updates take effect in running desktop sessions.

Then complete the first-run hook authorization step below.

### Option B - Build from source

Use this path if you prefer to inspect and build the app locally.

```bash
git clone https://github.com/PG408/codex-status-bar.git
cd codex-status-bar
./build.sh
open -g build/AgentStatusBar.app
node scripts/install-agent-statusbar.js
```

Then complete the first-run hook authorization step below.

### First-run hook authorization

After installing or updating, open Codex and approve the Agent Status Bar hooks
Then start a new Codex session, or send a new prompt in an existing session, so
status updates can begin.

You can also create a local unsigned DMG:

```bash
./build.sh --dmg
```

### Updating

When upgrading from Codex Status Bar, install `AgentStatusBar.app` and run
`node scripts/install-agent-statusbar.js`. The installer replaces old and new
project hook commands in both providers' settings while preserving other hooks.
Both providers now call writers under `~/.agent-status-bar/bin/`, independent
of the app bundle's name or location. Install and automatic startup repair copy
writers and shared libraries into an immutable version directory, then atomically
switch `bin` to it. Identical content is not rewritten; running hooks retain
their original version. Hooks contain no app-specific `--app-path` argument.
Launch uses bundle id `gaobo.gl.agent-status-bar`, falling back to the app path
recorded at installation in `~/.agent-status-bar/app-path.json`.
On first launch the app requests a graceful exit from the old `CodexStatusBar`
process, copies valid state files from `~/.codex/statusbar/state.d/` into
`~/.agent-status-bar/state.d/`, and keeps the old directory intact. Existing new
state files win. Migration errors do not prevent startup and can retry next time.

Allowlisted preferences migrate from `gaobo.gl.codex-status-bar` to
`gaobo.gl.agent-status-bar`; status item placement and removed icon preferences
are excluded. Old icon selections are ignored. The old Codex visibility command and shortcut were
removed; the session shortcut now defaults to `⌃⌥⌘J` and is configurable through
Settings' Shortcut row. Environment overrides use `AGENT_STATUSBAR_*`, with
`CODEX_STATUSBAR_*` still accepted when the new value is absent. The repository
directory remains `codex-status-bar`.

Replace the app from a newer release DMG or rebuild it from source, then run the
hook installer again:

```bash
./build.sh
open -g build/AgentStatusBar.app
node scripts/install-agent-statusbar.js
```

The current bundle identifier is `gaobo.gl.agent-status-bar`. On the first
launch after upgrading from an older identifier, the app copies supported
appearance and behavior preferences. It intentionally does not copy macOS
status-item visibility or position records. Together with the new identifiers,
this is intended to register a fresh menu bar item without inheriting the old
Control Center association.

Codex processes that already cached the old bundle-specific commands must be
restarted once after this upgrade. Changing hooks.json cannot repair those
cached commands. After they load the fixed paths, later app moves and renames
do not break hook writes. Uninstall also removes the fixed runtime and its
retained versions.

## How it works

Codex fires hook events as it works. The hook writers convert those events into
small display records under:

```text
~/.agent-status-bar/state.d/<session_id>.json
```

Claude desktop records use `claude-local_<uuid>.json` in the same directory.
The desktop host is the stable identity; CLI ids are recorded separately and
verified against desktop metadata so nested CLI processes cannot overwrite it.
The menu combines both providers using the same priorities, timers, sounds and
Hide idle after preference in Settings. Its top line summarizes visible running and
attention sessions. All rows share fixed project groups, including nested
directory merging, and sort by the latest user Prompt time. Each compact row has a source application icon with a status dot,
title and optional timer. The full status appears in a tooltip; only terminal
sessions retain a `CLI` label.
The menu bar uses the same full-color source application
icon as its menu rows. Shared state dots show attention, running work and unread
completion; only the dots animate.

The menu bar app polls those local records, derives the visible state for each
session, then chooses the lead session for the menu bar. It also reads local
Codex metadata for thread names and best-effort archived-chat handling. The app
does not store prompts, command output, transcripts, API keys, or model
responses.

The installer merges Agent Status Bar hooks into `~/.codex/hooks.json`, preserves
unrelated user hooks, and removes only prior hook commands that belong to this
project.

Claude support reads payload titles and the desktop app's local session
metadata for renames and archive flags. The metadata path and transcript
interruption markers are internal formats and may change with Claude updates;
unreadable metadata falls back to payload titles. Terminal Claude is excluded.

Run `node scripts/verify-claude-support-e2e.js` for isolated installation,
desktop-event and native-rule replay. It uses a temporary HOME and writes a
reviewable report under `.tmp/claude-support-e2e/`.

## User Guide

See [User Guide](USER_GUIDE.md) for menu options, manual testing commands,
common troubleshooting steps, and uninstall instructions.

## Privacy

Agent Status Bar is local-first and has no server component. See
[Privacy](PRIVACY.md) for the full local data and network statement.


## Trademark / Not Affiliated

This is an unofficial, open-source side project. **It is not affiliated with,
endorsed by, or sponsored by OpenAI.** "OpenAI", "ChatGPT", and "Codex" are
trademarks of OpenAI, used here nominatively. This project is MIT licensed, but
that covers the source code only and conveys no rights to OpenAI trademarks or
brand assets.

If this project violates or impedes any trademark or brand usage, please open an
issue.

## License

MIT. Third-party MIT notices for referenced or partially adapted material are
preserved in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
