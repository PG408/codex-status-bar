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
`Status text` in Settings uses only these five names, subject to the existing resting
icon-only layout. Timers retain their existing behavior for running work.

`Session name` in Settings' Menu bar section defaults off and persists across
app restarts. When enabled, the menu bar order is application icon, current lead
session name, status text, timer. Each text segment has its own switch.
Icon-to-text spacing is 5pt; text-to-text spacing is preserved. Disabled segments leave no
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
timer do not change. A dedicated 0.2-second animation timer runs only for blue dots;
session polling remains at 0.4 seconds. Static states stop that timer.

## Icon Modes

The menu bar and notices prefer official monochrome tray resources, located at
runtime through NSWorkspace bundle lookup. Claude uses `TrayIconTemplate` from
`com.anthropic.claudefordesktop`; Codex uses `chatgptTemplate` from
`com.openai.codex`, then `com.openai.chat` (ChatGPT). This also handles a Codex
installation whose application folder is still named ChatGPT.app. The highest
available supplied resolution is preferred.
No application location is hardcoded and no vendor images are bundled here.

`StatusBarIconRules` chooses black for a light menu bar, white for a dark menu
bar, and white while the status button is highlighted. The shell reads the
button's effective appearance, including the menu bar's wallpaper-dependent
appearance, and observes changes to redraw even when sessions are idle. Opening
and closing the menu also refreshes the foreground. The foreground participates
in the normal and notice bitmap cache keys. The cropped source alpha masks this
foreground before the colored status badge is drawn; the final image is not an
NSImage template, so system tinting cannot recolor the badge.

Missing, renamed, invalid or fully transparent tray resources fall back to the
existing cropped full-color application icon. `ApplicationIconStore` retains
separate caches for tray templates and colored icons. Menu rows continue to use
the original colored `com.openai.codex` / `com.anthropic.claudefordesktop` app
icons and their original padding. When the colored app icon is also unavailable,
the neutral `Cx` / `Cl` abbreviation remains the final fallback.

Only menu bar icons (including notices) trim transparent padding. Both official
templates and colored fallbacks reuse `ApplicationIconGeometryRules.alphaBounds`
on a 256px raster (alpha above 128/255, excluding shadows), and cache the crop by
source bundle. A failed template measurement uses the colored fallback; failed
colored-icon measurement keeps the standard 100/1024 inset.

Verification measures the final solid body in native `NSStatusBarButton`
captures, not the 18pt image canvas or its drawing rectangle. On Retina the
body's longest side must be approximately 32px for both official templates on
Retina. Native light/dark and highlighted-button captures check foreground color,
vertical centering and independent red, orange, blue and green badge colors.
Colored fallback captures retain the application-body size checks.

The cropped visible image fits a 16pt square inside an 18pt icon slot while
preserving its aspect ratio and centering both axes. The badge follows the
visible image's bottom-right corner, retaining its 6pt diameter, 1pt extension
and 1pt transparent gap. Rasterized status images support 1x and 2x representations and
use the effective menu bar appearance. With no visible sessions, the most recent
retained session supplies the source icon without a dot. With no sessions at
all, Codex is the fallback. This presentation fallback does not change lead
session priority or retention rules.

Notices use the same template/fallback selection, foreground and corner-badge geometry.
Attention has a static red permission dot or orange input dot, and displays
`<name> · Needs auth` or `<name> · Needs input`. The earliest outstanding
request wins; `+N` counts the other requests. Requests persist until resolved.

Completion notices use a static green dot without a checkmark in the title.
The oldest unread completion is shown, with `+N` for the rest. The default
lifetime is one minute. `Show for` in Settings persists 10 or 30 seconds,
or 1, 3 or 5 minutes, or Never. Changing the selection immediately starts a new
finite timer from that moment, or removes the current deadline for Never.
Joining the queue never resets the current deadline.
Opening the current completion through a row, notice click or shortcut marks it
read and starts the next item with a fresh lifetime. External reads, deletion
and archival remove queue entries. Expiry stops display without automatic
rotation or clearing unread. A new turn clears unread but does not preempt an
already displayed finite completion. With Never selected, a new turn also
removes the current notice and reveals the next unread completion. Never keeps
the entire unread queue beyond one hour, until explicit read, new turn,
deletion or archival, and restores its head after restart without replaying
sounds. Switching to a finite duration restores age-based cleanup for the queue;
the current item first receives its full new duration.

Attention preempts completion; completion preempts ordinary rendering.
An interrupted completion resumes only before its original deadline.
Interruption never extends the deadline. A Never notice resumes without a
deadline when attention clears. Running animation cannot replace
either notice. State sounds still occur immediately.

Ordinary left-click jumps to the displayed notice. Without a notice it opens the
menu. Right-click, Control-click and Option-click always open the menu.
The global session shortcut (default `⌃⌥⌘J`, configurable via Settings' Shortcut row)
opens the visible notice, otherwise the oldest unread completion, otherwise
the menu. Registration conflicts appear as red `Unavailable` text in Settings' Shortcut row.

State text and timers derive from the same session state.

## Menu Row Status

By default, rows and project groups sort newest Prompt first, using persisted `lastPromptAt`
and legacy `ts` fallback, without status priority. Fixed directories and nested
merging remain in use with Project grouping. Status grouping adds its Needs You
category; other modes have no separate attention section. Permission titles
have a red `hand.raised.fill`; input titles have an orange
`questionmark.bubble.fill`. Both retain color and gain a white halo when selected.

The content-sized menu begins with colored labels for visible Running (blue), Done
(green), Needs auth (red) and Needs input (orange), omitting zero counts, or
`All idle`. All visible sessions, including permission and input requests, share
the chosen grouping. Project grouping and Recent input sorting remain defaults.

| Row element | Rule |
|---|---|
| Source | Cached 16pt installed app icon on the left; `Cx` or `Cl` fallback. |
| Title | Latest provider title in a 24pt-high row, truncated before the attention/CLI accessories and shared time column. |
| State | Dot on the source icon's bottom-right: permission red, input orange, running work blue, unread completion green. Read done/idle/waiting have no dot. Unread titles are bold. Full state text appears in the tooltip. |
| Time | Running work keeps its right-aligned elapsed timer. Other states show muted relative time (`now`, `5m`, `2h`, `3d`) from recorded `lastActivityAt`, then `ts`. |
| Surface | Only terminal sessions display `CLI`; desktop surface badges are omitted. |
| Hover | System selection material and selected menu text color in either appearance. Dots keep their state color and receive a white 1.5pt ring; unselected rows use the menu background ring. Menu bar dot rendering is unaffected. |

Project/status headers use small, muted names on the left and right-aligned
counts; flat mode omits them. Group by offers Project, Status and None. Status
groups are Needs You, Running, unread Done and Other in that fixed order,
omitting empty groups and reusing the shared status mapping. Sort by offers
Recent input (`lastPromptAt`, then `ts`) and Recent activity (normalized
`lastActivityAt`, then `ts`). Project groups follow their newest member; status
groups only sort their members. Preferences persist in `sessionMenuGrouping`
and `sessionMenuSorting`, defaulting to Project/Recent input.

Order and group membership freeze with width at each opening. Existing rows
do not move when state or activity changes; newly visible rows append and
hidden/deleted rows are removed. New grouping/sort selections apply at the next
opening. Summary/status indicators and time remain live.

All leading content aligns to the native menu title text origin, measured at
16pt (a 14pt native field frame plus 2pt text-cell padding). Icon/tag edges and
group/section text share this origin, including Settings labels. Custom native
text fields and compact fields subtract their own padding. Session selection
backgrounds retain the measured native 5pt left/right insets.
First-layer width is measured once per opening from full titles in their actual
fonts, accessories, the complete summary line, project headers and native footer
items. Title measurements include the actual text cell's preferred width and
padding; attention-symbol placement uses the same rounded measurement. Native
menu window sizing is reconciled with the shared custom-row width on opening.
It ranges from 260pt to `min(560pt, screen visible width × 40%)`; the minimum
takes precedence on narrower screens. Running timers reserve space for `h:mm:ss`
and the elapsed-time formatter, with a minimum 24pt title/time gap. All custom
rows share the computed width. It stays fixed during live refreshes; new summary
labels wrap if necessary. Long titles use tail ellipses at the upper limit.
The first layer ends with Settings and Quit. Settings contains a single 260pt
custom view with Menu bar, Notices and List sections, small accent-color switches,
and value buttons with the 9.5pt SF Symbol `chevron.up.chevron.down` for duration,
idle, grouping and sorting. The symbol uses secondary text color and aligns to
the value's visible glyph center, independently of the text baseline.
A popover-style option panel floats inside the same 260pt Settings view;
all options are visible, with a checkmark for the current value and native-style
focused-row colors. Its measured width fits the option text.
The checked row covers the original value row; the panel shifts as a whole when
needed to stay 8pt inside the Settings edges, with every option still visible.
Single-click, arrows plus Return/Space, or accessibility activation selects an option; Esc
and outside clicks cancel. No values change on cancellation. An explicit menu
tracking loop handles input without dismissing the first-level or Settings
menu; a separate native popup could not reliably expand in nested tracking.
Selections persist immediately, with list regrouping/reordering deferred until
the next opening. Panel rows have no
full-row selection highlight. Shortcut conflicts appear red as `Unavailable`.
The muted footer shows the version, State folder and Reset actions.
Summary labels measure and draw text through the same compact text renderer.
Running and relative times share an 11pt regular font and a right-aligned column;
project names and counts share a baseline. Footer segments use measured widths,
8pt gaps and vertically centered separator dots. Switch on tracks use the system
accent color directly, keeping on/off distinguishable in non-key menu windows.

Application icons are the only appearance. The removed icon preferences are
ignored; the existing lead-provider selection, dot colors and timing continue.
`verify-menu-settings-e2e.js` records light/dark native-menu view screenshots,
composited onto the corresponding appearance background for WindowServer's
otherwise transparent material, under `.tmp/menu-settings-e2e/`.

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
