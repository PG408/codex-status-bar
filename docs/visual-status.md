# Visual Status Reference

This document records the current Agent Status Bar visual contract. It is a
reference for source icons, state dots, status text, timers and menu rows.
Runtime event semantics remain defined in `docs/hook-events.md`.

## Menu Bar Status

The menu bar renders the current lead session selected by the cross-session
priority rule. `SessionMenuRules.status` is the single presentation mapping for
status text, tooltips, accessibility, row and menu bar colors, attention symbols,
summary counts and the permission sound gate. Hook labels remain internal data.

| Internal state | Display status | Dot |
|---|---|---|
| `thinking`, `tool`, `compacting`, `subagent` (including Guardian/subagent work) | `Running` | system blue, gentle breathing |
| `permission` (including Guardian/subagent permission) | `Needs auth` | system red |
| `needs_input` | `Needs input` | system orange |
| `done` and unread | `Done` | system green |
| `idle`, read `done`, `waiting`, interruption/failure recovered to idle | `Idle` | none |

Waiting means activity has become stale; its internal state is retained while
the presentation is Idle. Detailed tool and activity names are not displayed.
`Show Status Text` uses only these five names, subject to the existing resting
icon-only layout. Timers retain their existing behavior for running work.

`Show Session Name`, beside `Show Status Text`, defaults off and persists across
app restarts. When enabled, the menu bar order is application icon, current lead
session name, status text, timer. Each text segment has its own switch. Existing
icon-to-text and text-to-text spacing is preserved; disabled segments leave no
gap. Names use the same truncation as completion notices: at most 20 Unicode
characters, with the last character replaced by `…` when truncated. The tooltip
retains the full name. The name follows the same lead session as the icon and
state, only while running (thinking, tool, compacting or subagent work).
Idle, done and waiting show only the icon. No visible lead means no session name.
With all text switches off, only the icon is displayed. Completion notices
continue to replace this ordinary layout regardless of these switches.

Dots use the same `SessionMenuRules.status` mapping and `SessionStatusDrawing`
palette as menu rows. In ordinary lead rendering and menu rows, green
requires a normal-completion unread record; a done state by itself does not.
Codex turns dispatched by Claude Code produce no completion unread record or
notice, so their completed rows display Idle without a green dot. Their running
blue dots, timers and permission/input notices continue as usual.
The transient completion banner uses its static green indicator described below.
The menu bar uses a 6pt corner badge (37.5% of the 16pt source icon), extending
1pt beyond its bottom and right edges within the existing 18pt icon slot.
It has no stroke. Clear compositing erases the source pixels in a 1pt gap around
the badge. An isolated transparency layer preserves the parent background, so
the gap reveals light, dark or wallpaper-tinted menu bars without a colored ring.
Menu row dots retain their existing size and appearance-aware or selected white
outline.

Running dots breathe from 0.6 to 1 opacity over a 3.2-second cycle, regardless of
tool duration. There is no tool-duration warning or rapid flash. The source app
image remains at full opacity and fixed size. Internal state, task origin and
timer do not change. A dedicated 0.2-second animation timer runs only for Default blue dots;
session polling remains at 0.4 seconds. Static states stop that timer.

## Icon Modes

`Default` displays the installed lead-provider application's full-color icon.
The menu bar, menu rows and completion banner share `ApplicationIconStore`:
`com.openai.codex` for Codex and `com.anthropic.claudefordesktop` for Claude.
The runtime NSWorkspace lookup and cache are shared. Source pixels are never
template-tinted, scaled by animation or replaced with a star. When an app is
unavailable, the same neutral `Cx` / `Cl` abbreviation is used. No vendor logos
are added as resources; the old Codex templates are no longer copied into the app.

Only menu bar icons (including notices) trim the application's own transparent
padding. `ApplicationIconStore` rasterizes the source at 256px, finds the solid
body bounds (alpha above 128/255, excluding shadows), and caches the resulting
cropped image and bounds per
bundle. If measurement fails, it uses the standard 100/1024 inset on each side.
The original 16pt source and its padding remain unchanged for menu rows.

Verification measures the final solid body in native `NSStatusBarButton`
captures, not the 18pt image canvas or its drawing rectangle. On Retina the
body must be 32px high for both providers, including Claude's orange area.
Light/dark captures also check that adding the badge preserves body size.

The cropped visible image fits a 16pt square inside an 18pt icon slot while
preserving its aspect ratio and centering both axes. The badge follows the
visible image's bottom-right corner, retaining its 6pt diameter, 1pt extension
and 1pt transparent gap. Rasterized status images support 1x and 2x representations and
use the effective menu bar appearance. With no visible sessions, the most recent
retained session supplies the source icon without a dot. With no sessions at
all, Codex is the fallback. This presentation fallback does not change lead
session priority or retention rules.

Notices use the same color application icons and corner-badge geometry.
Attention has a static red permission dot or orange input dot, and displays
`<name> · Needs auth` or `<name> · Needs input`. The earliest outstanding
request wins; `+N` counts the other requests. Requests persist until resolved.

Completion notices use a static green dot without a checkmark in the title.
The oldest unread completion is shown, with `+N` for the rest. The default
lifetime is one minute. `Completion Notice Duration` persists 10 or 30 seconds,
or 1, 3 or 5 minutes. Joining the queue never resets the current deadline.
Opening the current completion through a row, notice click or shortcut marks it
read and starts the next item with a fresh lifetime. External reads, deletion
and archival remove queue entries. Expiry stops display without automatic
rotation or clearing unread. A new turn clears unread but does not preempt an
already displayed completion.

Attention preempts completion; completion preempts ordinary rendering.
An interrupted completion resumes only before its original deadline.
Interruption never extends the deadline. Running animation cannot replace
either notice. State sounds still occur immediately.

Ordinary left-click jumps to the displayed notice. Without a notice it opens the
menu. Right-click, Control-click and Option-click always open the menu.
The global session shortcut (default `⌃⌥⌘J`, configurable via `Set Shortcut…`)
opens the visible notice, otherwise the oldest unread completion, otherwise
the menu. Registration conflicts produce a disabled warning item in the menu.

`Pet` icon style is intentionally separate. PET rendering follows the PET icon
frames and does not use the Default application's dot animations. Its rendering
and frame behavior stay unchanged. State text and timers are still
derived from the same session state.

## Menu Row Status

Rows and project groups sort newest Prompt first, using persisted `lastPromptAt`
and legacy `ts` fallback, without status priority. Fixed directories and nested
merging remain in use. There is no separate Needs You section. Permission titles
have a red `hand.raised.fill`; input titles have an orange
`questionmark.bubble.fill`. Both retain color and gain a white halo when selected.

The menu begins with a summary of visible running and attention sessions, or
`All idle`. All visible sessions, including permission and input requests, share
the project groups.

| Row element | Rule |
|---|---|
| Source | Cached 16pt installed app icon on the left; `Cx` or `Cl` fallback. |
| Title | Latest provider title in a 24pt single-line row, truncated before the optional CLI label and timer. |
| State | Dot on the source icon's bottom-right: permission red, input orange, running work blue, unread completion green. Read done/idle/waiting have no dot. Unread titles are bold. Full state text appears in the tooltip. |
| Timer | Right-aligned on the same line for thinking, tool and compacting. |
| Surface | Only terminal sessions display `CLI`; desktop surface badges are omitted. |
| Hover | System selection material and selected menu text color in either appearance. Dots keep their state color and receive a white 1.5pt ring; unselected rows use the menu background ring. Menu bar dot rendering is unaffected. |

## Notification Sounds

When notification sounds are enabled:

| State transition | Sound |
|---|---|
| Enter `permission`, presented as `Needs auth` | `Ping` |
| A new, eligible normal completion is consumed | `Glass` |
| Other states | none |

## Boundaries

This visual contract does not define hook authorization status. The app can
verify hook configuration and observe whether hooks have run, but it cannot
reliably read Codex's private trust state for command hooks.
