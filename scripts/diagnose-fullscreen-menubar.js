#!/usr/bin/env node
const cp = require("child_process");

const usage = "Usage: node scripts/diagnose-fullscreen-menubar.js [--last 1m..15m]";

function parseLookback(args) {
  if (args.length === 0) return "5m";
  if (args.length === 2 && args[0] === "--last" && /^(?:[1-9]|1[0-5])m$/.test(args[1])) {
    return args[1];
  }
  throw new Error(usage);
}

function collectDiagnostics(last, runCommand = cp.spawnSync) {
  const predicate = '(process == "MenuBarAgent" AND subsystem == "com.apple.menubar" AND ' +
    '(category == "reveal" OR (category == "analytics" AND eventMessage CONTAINS[c] "revealed"))) OR ' +
    '(process == "Dock" AND (eventMessage CONTAINS[c] "Space Forces Hidden" OR ' +
    'eventMessage CONTAINS[c] "fullscreened" OR eventMessage CONTAINS[c] "autoHideOn"))';
  const commands = [
    ["macOS version", "/usr/bin/sw_vers", ["-productVersion"]],
    ["Menu bar hide preference", "/usr/bin/defaults", ["read", "com.apple.controlcenter", "AutoHideMenuBarOption"]],
    ["Global fullscreen menu bar override", "/usr/bin/defaults", ["read", "NSGlobalDomain", "AppleMenuBarVisibleInFullscreen"]],
    ["Firefox fullscreen menu bar override", "/usr/bin/defaults", ["read", "org.mozilla.firefox", "AppleMenuBarVisibleInFullscreen"]],
    ["AgentStatusBar PID", "/usr/bin/pgrep", ["-x", "AgentStatusBar"]],
    ["MenuBarAgent PID", "/usr/bin/pgrep", ["-x", "MenuBarAgent"]],
    ["Recent fullscreen and menu bar events", "/usr/bin/log", ["show", "--last", last, "--style", "compact", "--predicate", predicate]],
  ];
  let incomplete = false;
  const output = ["Fullscreen menu bar diagnostics", `Lookback: ${last}`,
    "Read-only: no screenshots, hook changes, preference writes, or process restarts."];
  for (const [label, command, args] of commands) {
    const result = runCommand(command, args, { encoding: "utf8", timeout: 15000, maxBuffer: 4 * 1024 * 1024 });
    let value;
    if (result.error) {
      incomplete = true;
      value = `Unavailable: ${result.error.message}`;
    } else if (result.status === 0) {
      value = String(result.stdout || "").trim() || "(no output)";
    } else if (command === "/usr/bin/pgrep" && result.status === 1) {
      value = "not running";
    } else if (command === "/usr/bin/defaults" && result.status === 1) {
      value = "not set or unavailable (no explicit value could be read)";
    } else {
      incomplete = true;
      value = `Unavailable (exit ${result.status}): ${String(result.stderr || "").trim()}`;
    }
    output.push(`\n${label}:\n${value}`);
  }
  output.push("\nMenu-tracking messages alone do not identify a faulty app. Correlate them with the visible symptom and closed menus.");
  return { text: output.join("\n") + "\n", incomplete };
}

if (require.main === module) {
  try {
    if (process.argv.slice(2).length === 1 && process.argv[2] === "--help") {
      console.log(usage);
    } else {
      const last = parseLookback(process.argv.slice(2));
      if (process.platform !== "darwin") throw new Error("This diagnostic requires macOS.");
      const result = collectDiagnostics(last);
      process.stdout.write(result.text);
      if (result.incomplete) process.exitCode = 1;
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = { parseLookback, collectDiagnostics };
