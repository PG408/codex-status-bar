# Agent Status Bar

A macOS menu bar app for tracking Codex and Claude Code sessions: see what is running, what needs you, and what has finished.

<a href="https://github.com/PG408/codex-status-bar/releases"><img src="assets/download.png" alt="Download AgentStatusBar.dmg for macOS" width="260"></a>

## What you can see

- Five states: **Running** (blue), **Needs auth** (red), **Needs input** (orange), **Done** and unread (green), or **Idle** (no dot).
- A monochrome menu bar logo for the leading session, with a colored status dot and optional name, status text and timer. It falls back to the application icon if the template is unavailable.
- A menu that fits its contents, with summary counts, project groups, application icons and session names.
- Completion and attention notices. Click a notice or a session row to open that conversation.
- Optional sounds and a global shortcut, `⌃⌥⌘J`, to jump to a session that needs attention or has finished.
- Settings for grouping, sorting, hiding idle sessions and completion notice duration, including **Never**. Click a value to choose from a checked list.

<img src="assets/menu-v0.2.0.png" alt="Demo menu with Codex and Claude sessions running, completed and waiting for the user" width="360">

<img src="assets/settings-v0.2.0.png" alt="Agent Status Bar Settings panel with menu bar, notice and list controls" width="260">

See the [User Guide](USER_GUIDE.md) for usage and troubleshooting, and [menu documentation](docs/sessions-menu.md) for detailed settings.

## Supported environments

- Apple silicon Mac running macOS 12 or later.
- Node.js installed for the hook scripts.
- Codex Desktop or Codex CLI with hook support, or Claude's desktop app with its **Code** tab.

Claude terminal CLI and SDK sessions are not tracked. Codex CLI sessions can open in Codex Desktop; focusing an exact terminal tab is not supported.

Known limitations: Codex `/goal` continuation may not emit hooks, so its status can lag. Claude may keep showing **Needs auth** after approval until the tool finishes. This is experimental software; behavior can vary with agent versions and hook configuration.

## Install

1. Download `AgentStatusBar.dmg` from [Releases](https://github.com/PG408/codex-status-bar/releases).
2. Open it and drag `AgentStatusBar.app` to Applications.
3. Launch the app. It appears in the menu bar.

Release builds are not Developer ID signed or Apple notarized. macOS may require you to right-click the app and choose **Open**, or allow it in **System Settings → Privacy & Security**.

On startup, the app installs or repairs its hooks in `~/.codex/hooks.json` and, when `~/.claude/` exists, `~/.claude/settings.json`. Existing files are backed up, and unrelated hooks and settings are preserved. If you set up Claude Code later, relaunch Agent Status Bar to install its hooks.

For Codex, restart it after installing or repairing hooks, then review and approve the project's command hooks with `/hooks`. Send a prompt to start receiving status updates. Agent Status Bar cannot approve hooks for you.

### Build from source

Install Xcode Command Line Tools and Node.js, then run:

```bash
git clone https://github.com/PG408/codex-status-bar.git
cd codex-status-bar
./build.sh
open -g build/AgentStatusBar.app
```

The app installs its bundled hooks on startup. To repair them manually, run `node scripts/install-agent-statusbar.js`.

## Update and uninstall

To update, quit Agent Status Bar, replace the app with the newer release, and launch it. Startup repairs the hooks; supported preferences and valid state files migrate from earlier releases. If upgrading from hooks that pointed inside the app bundle, restart Codex once so it loads the new commands.

To uninstall, quit the app first, then remove its hooks and installed hook scripts:

```bash
node "/Applications/AgentStatusBar.app/Contents/Resources/uninstall-agent-statusbar.js"
```

Adjust the path if you installed elsewhere. From a source checkout, use `node scripts/uninstall-agent-statusbar.js` instead. Then delete the app. Local display records remain in `~/.agent-status-bar/`; you can delete that folder if you no longer need it.

## Privacy

Agent Status Bar runs locally, has no server component, and makes no update checks or other network requests. It reads local agent metadata and transcripts to determine status, and writes local display records. It does not intentionally store prompts, responses, command output, transcript contents, API keys or tokens, or send analytics or status data to the maintainer.

See [Privacy](PRIVACY.md) for local file access and hook permissions.

## Trademark / Not Affiliated

This is an unofficial, open-source side project. **It is not affiliated with,
endorsed by, or sponsored by OpenAI.** "OpenAI", "ChatGPT", and "Codex" are
trademarks of OpenAI, used here nominatively. This project is MIT licensed, but
that covers the source code only and conveys no rights to OpenAI trademarks or
brand assets.

Claude is a trademark of Anthropic. This project is not affiliated with, endorsed by, or sponsored by Anthropic.

If this project violates or impedes any trademark or brand usage, please open an
issue.

## License

[MIT](LICENSE). Third-party MIT notices for referenced or partially adapted material are preserved in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). See [Acknowledgements](ACKNOWLEDGEMENTS.md) for the reference projects.
