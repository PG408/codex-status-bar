#!/usr/bin/env node
const fs = require("fs");
const os = require("os");
const path = require("path");
const {
  findNode,
  inferAppPath,
  installHookRuntime,
  parseAppPathArg,
  readHooks,
  repairHooks,
  resolveScriptPaths,
  writeHooks,
} = require("./lib/hook-manager");

const home = os.homedir();
const repoRoot = path.resolve(__dirname, "..");
const hooksPath = path.join(home, ".codex", "hooks.json");

function main() {
  const appPath = parseAppPathArg();
  const nodePath = findNode({ currentExecPath: process.execPath });
  const sources = resolveScriptPaths({ scriptDir: __dirname, repoRoot, appPath });
  const { writerPath, lifecyclePath } = installHookRuntime({ ...sources, appPath: inferAppPath({ scriptDir: __dirname, appPath }), home });

  if (!fs.existsSync(writerPath)) {
    throw new Error(`Writer not found: ${writerPath}`);
  }
  if (!fs.existsSync(lifecyclePath)) {
    throw new Error(`Lifecycle writer not found: ${lifecyclePath}`);
  }

  const settings = readHooks(hooksPath);

  fs.mkdirSync(path.dirname(hooksPath), { recursive: true });
  const backupPath = `${hooksPath}.bak-agent-status-bar`;
  if (fs.existsSync(hooksPath) && !fs.existsSync(backupPath)) {
    fs.copyFileSync(hooksPath, backupPath);
  }

  const repaired = repairHooks(settings, { nodePath, writerPath, lifecyclePath, appPath });
  writeHooks(hooksPath, repaired);
  const claudeDir = path.join(home, ".claude");
  if (fs.existsSync(claudeDir) && fs.statSync(claudeDir).isDirectory()) {
    const claudePath = path.join(claudeDir, "settings.json");
    writeHooks(claudePath, repairHooks(readHooks(claudePath), {
      nodePath, writerPath, lifecyclePath, appPath, provider: "claude",
    }));
    console.log(`Installed Claude desktop hooks into ${claudePath}`);
  }
  console.log(`Installed Agent Status Bar hooks into ${hooksPath}`);
  console.log(`Node: ${nodePath}`);
  if (appPath) console.log(`App: ${appPath}`);
  console.log(`Backup: ${backupPath}`);
  console.log(`State directory: ${path.join(home, ".agent-status-bar", "state.d")}`);
}

try {
  main();
} catch (error) {
  console.error(error && error.stack ? error.stack : error);
  process.exit(1);
}
