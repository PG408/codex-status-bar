# Visual Status Reference

This document records the current Agent Status Bar visual contract. It is a
reference for source icons, state dots, status text, timers and menu rows.
Runtime event semantics remain defined in `docs/hook-events.md`.

## Menu Bar Status

The menu bar renders the current lead session selected by the cross-session
priority rule. The displayed label comes from the session file when present,
with the fallback labels below.

| Effective state | Default dot | Fallback label | Timer |
|---|---|---|---|
| `permission` (including subagent/Guardian permission) | system red | `Awaiting permission` | no |
| `needs_input` | system orange | `Needs input` | no |
| `thinking` (including subagent/Guardian activity) | system blue, gentle breathing | `Thinking` or supplied activity label | yes |
| `tool` | system blue, gentle breathing | supplied tool label, otherwise `Using tool` | yes |
| `compacting` | system blue, gentle breathing | `Compacting` | yes |
| Completed and unread | system green | icon only; row tooltip `Done` | no |
| Read `done`, `idle`, `waiting` | none | icon only for done/idle; `Waiting` for waiting | no |

Dots use the same `SessionMenuRules.status` mapping and `SessionStatusDrawing`
palette as menu rows. In ordinary lead rendering and menu rows, green
requires a normal-completion unread record; a done state by itself does not.
The transient completion banner uses its static green indicator described below.
The menu bar uses a 6pt corner badge (37.5% of the 16pt source icon), extending
1pt beyond its bottom and right edges within the existing 18pt icon slot.
It has no stroke. Clear compositing erases the source pixels in a 1pt gap around
the badge. An isolated transparency layer preserves the parent background, so
the gap reveals light, dark or wallpaper-tinted menu bars without a colored ring.
Menu row dots retain their existing size and appearance-aware or selected white
outline.

Running dots breathe from 0.6 to 1 opacity over a 3.2-second cycle. When a tool
has remained active for more than 180 seconds, only its blue dot switches to
rapid flashing (1 / 0.12 opacity every 0.2 seconds). The source app image remains
at full opacity and fixed size. State, tool label, task origin and timer do not
change. A dedicated 0.2-second animation timer runs only for Default blue dots;
session polling remains at 0.4 seconds. Static states stop that timer.

## Icon Modes

`Default` displays the installed lead-provider application's full-color icon.
The menu bar, menu rows and completion banner share `ApplicationIconStore`:
`com.openai.codex` for Codex and `com.anthropic.claudefordesktop` for Claude.
The runtime NSWorkspace lookup and cache are shared. Source pixels are never
template-tinted, scaled by animation or replaced with a star. When an app is
unavailable, the same neutral `Cx` / `Cl` abbreviation is used. No vendor logos
are added as resources; the old Codex templates are no longer copied into the app.

The source image occupies 16pt inside an 18pt icon slot, centered within the
menu bar height. Rasterized status images support 1x and 2x representations and
use the effective menu bar appearance. With no visible sessions, the most recent
retained session supplies the source icon without a dot. With no sessions at
all, Codex is the fallback. This presentation fallback does not change lead
session priority or retention rules.

The eight-second normal-completion banner still shows its own provider's same
color icon and `<name>`, without a checkmark prefix, with a static green 6pt badge
and the same transparent gap. Its color comes from the shared unread-completion
mapping. This temporary completion indicator does not create or change unread
records. For its full eight-second lifetime it has the highest menu bar priority,
including over same-session new turns, subagent work and permission/input
requests. Only clicking the noticed session row or expiry ends it; read signals
and session cleanup do not. A new completion replaces it with the latest name,
increments `+N` and restarts eight seconds. State sounds still occur immediately.
After expiry the current lead state, including pending permission/input, is
rendered normally. Animating an underlying session cannot replace the banner.

`Pet` icon style is intentionally separate. PET rendering follows the PET icon
frames and does not use the Default application's dot animations. Its rendering
and frame behavior stay unchanged. State text and timers are still
derived from the same session state.

## Menu Row Status

The menu begins with a summary of visible running and attention sessions, or
`All idle`. `Needs You` contains permission and input requests once, followed by
project groups for remaining visible sessions.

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
| Enter `permission` | `Ping` |
| A new, eligible normal completion is consumed | `Glass` |
| Other states | none |

## Boundaries

This visual contract does not define hook authorization status. The app can
verify hook configuration and observe whether hooks have run, but it cannot
reliably read Codex's private trust state for command hooks.
