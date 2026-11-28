#!/usr/bin/env node
const fs = require("fs");
const os = require("os");
const path = require("path");
const { readHooks, removeOwnHooks, writeHooks, removeHookRuntime } = require("./lib/hook-manager");

for (const hooksPath of [
  path.join(os.homedir(), ".codex", "hooks.json"),
  path.join(os.homedir(), ".claude", "settings.json"),
]) {
  if (!fs.existsSync(hooksPath)) continue;
  const settings = removeOwnHooks(readHooks(hooksPath));
  writeHooks(hooksPath, settings);
  console.log(`Removed Agent Status Bar hooks from ${hooksPath}`);
}
removeHookRuntime();
