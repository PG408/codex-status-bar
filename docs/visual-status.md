# Visual Status Reference

This document records the current Agent Status Bar visual contract. It is a
reference for status text, icon tint, timer behavior, and menu row presentation.
Runtime event semantics remain defined in `docs/hook-events.md`.

## Menu Bar Status

The menu bar renders the current lead session selected by the cross-session
priority rule. The displayed label comes from the session file when present,
with the fallback labels below.

| Display case | Effective state | Fallback label | Timer | Source icon color | Special icon behavior | Main trigger |
|---|---|---:|---:|---|---|---|
| Idle | `idle` | none | no | white | image-only status item | Lifecycle-created session, reset, or inactive fallback. |
| Done | `done` | none | no | white | image-only status item | Main `Stop`, `SessionEnd`, archived active session settlement, or manual reset. |
| Thinking | `thinking` | `Thinking` | yes | green | default provider icon | Main `UserPromptSubmit`, `PostToolUse`, or `PostCompact`. |
| Tool | `tool` | `Using tool` | yes | light blue | default provider icon | Main `PreToolUse`; known tools replace the fallback label with mapped text such as `Running cmd` or `Editing`. |
| Long-running tool warning | `tool` | current tool label | yes | amber | default provider icon with warning tint only | A `tool` session has no `PostToolUse` after 3 minutes. The state, label, and timer are not changed. |
| Compacting | `compacting` | `Compacting` | yes | yellow | default provider icon | Main `PreCompact`. |
| Permission | `permission` | `Awaiting permission` | no | red | default icon plus red status dot | Main `PermissionRequest`. |
| Needs input | `needs_input` | `Needs input` | no | yellow | default icon plus yellow status dot | Main `PreToolUse` for `request_user_input`. |
| Waiting | `waiting` | `Waiting` | no | yellow | default provider icon | Stale active Desktop session fallback after the liveness rule marks it waiting. |
| Subagent running | `thinking` | `Subagent` | yes | green | default provider icon | `SubagentStart` or subagent-scoped activity while no higher-priority main activity is visible. |
| Subagent permission | `permission` | `Subagent permission` | no | red | default icon plus red status dot | Subagent-scoped `PermissionRequest`. |
| Guardian review | `thinking` | `Guardian` | yes | green | default provider icon | An auto-review subagent identified by transcript metadata is active. |
| Guardian permission | `permission` | `Guardian permission` | no | red | default icon plus red status dot | A permission request is scoped to the Guardian review subagent. |

Color constants in the current Swift implementation:

| Name | sRGB |
|---|---|
| green | `0.08, 0.72, 0.48` |
| white | system white |
| light blue | `0.38, 0.68, 1.0` |
| yellow | `1.0, 0.78, 0.18` |
| red | `1.0, 0.23, 0.20` |
| amber warning | `0.95, 0.70, 0.16` |

## Icon Modes

`Default` follows the lead session provider: Codex uses the existing bundled
Codex template, while Claude uses a neutral monochrome star. Both use the state
tints above. Permission and input states retain their status-dot overlays.
Source application icons for menu rows are read at runtime, never added as
bundled vendor logo resources.

`Pet` icon style is intentionally separate. PET rendering follows the PET icon
frames and does not use the Codex tint table. State text and timers are still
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
| Hover | System selection material and selected menu text color in either appearance. Running dots fill white; other colors remain distinct through an appearance-aware background ring. |

## Notification Sounds

When notification sounds are enabled:

| State transition | Sound |
|---|---|
| Enter `permission` | `Ping` |
| A session main thread enters `done` | `Glass` |
| Other states | none |

## Boundaries

This visual contract does not define hook authorization status. The app can
verify hook configuration and observe whether hooks have run, but it cannot
reliably read Codex's private trust state for command hooks.
