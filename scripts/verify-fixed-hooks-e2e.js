#!/usr/bin/env node
const assert = require("assert/strict");
const cp = require("child_process");
const fs = require("fs");
const path = require("path");
const root = path.resolve(__dirname, "..");
const output = path.join(root, ".tmp", "fixed-hooks-e2e");
fs.mkdirSync(output, { recursive: true });
const dir = fs.mkdtempSync(path.join(output, "run-")), home = path.join(dir, "home with 'quotes $dollar");
const runtimeRoot = path.join(home, ".agent-status-bar"), bin = path.join(runtimeRoot, "bin");
const settingsPaths = [path.join(home, ".codex/hooks.json"), path.join(home, ".claude/settings.json")];
const app = path.join(dir, "Original App.app"), moved = path.join(dir, "Moved", "Renamed.app");
const resources = a => path.join(a, "Contents/Resources");
fs.mkdirSync(resources(app), { recursive: true });
for (const file of ["agent-status-writer.js", "agent-lifecycle-writer.js", "install-agent-statusbar.js", "uninstall-agent-statusbar.js", "lib"]) {
  fs.cpSync(path.join(root, "scripts", file), path.join(resources(app), file), { recursive: true });
}
fs.mkdirSync(path.join(app, "Contents/MacOS"), { recursive: true });
fs.writeFileSync(path.join(app, "Contents/MacOS/AgentStatusBar"), "");
fs.writeFileSync(path.join(app, "Contents/Info.plist"), "<plist><dict/></plist>");
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(AGENT_STATUSBAR|CODEX_STATUSBAR)_/.test(key)));
Object.assign(env, { HOME: home, CFFIXED_USER_HOME: home, AGENT_STATUSBAR_DISABLE_AUTO_LAUNCH: "1",
  AGENT_STATUSBAR_DISABLE_SELF_REPAIR: "1", CODEX_SESSION_INDEX_PATH: path.join(home, ".codex/session_index.jsonl") });
for (const file of settingsPaths) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ keep: 42, hooks: { Stop: [{ hooks: [
    { type: "command", command: "echo keep-user-hook" },
    { type: "command", command: "/old/CodexStatusBar.app/Contents/Resources/codex-status-writer.js Stop --app-path /old/CodexStatusBar.app" },
  ] }] } }));
}
fs.writeFileSync(env.CODEX_SESSION_INDEX_PATH, ["moved-codex", "concurrent", "bundle"].map(id => JSON.stringify({ id })).join("\n"));
const results = [];
const report = { generatedAt: new Date().toISOString(), dir, home, results };
function run(command, args, options = {}) {
  const result = cp.spawnSync(command, args, { env, cwd: root, encoding: "utf8", timeout: 30000, ...options });
  assert.equal(result.status, 0, result.stdout + result.stderr); return result.stdout;
}
function install(a) { run(process.execPath, [path.join(resources(a), "install-agent-statusbar.js"), "--app-path", a]); }
function commands(file) { return Object.values(JSON.parse(fs.readFileSync(file)).hooks).flatMap(groups => groups.flatMap(group => group.hooks || [])).map(hook => hook.command); }
function hook(file, event) { return commands(file).find(command => command.includes(` ${event}`)); }
async function check(name, action) {
  try { await action(); results.push({ name, passed: true }); console.log("PASS " + name); }
  catch (error) { results.push({ name, passed: false, error: error.stack }); console.error("FAIL " + name + "\n" + error.stack); }
}
(async () => {
  await check("install replaces old bundle paths with fixed paths and preserves user hooks", () => {
    install(app);
    for (const file of settingsPaths) {
      const own = commands(file).filter(command => command !== "echo keep-user-hook");
      assert.ok(own.every(command => command.includes("/.agent-status-bar/bin/") && !command.includes("--app-path") && !command.includes(app)));
      assert.ok(commands(file).includes("echo keep-user-hook"));
      assert.equal(JSON.parse(fs.readFileSync(file)).keep, 42);
    }
    assert.ok(fs.lstatSync(bin).isSymbolicLink());
  });
  await check("unchanged reinstall does not rewrite scripts symlink settings or launch record", () => {
    const files = [...settingsPaths, bin, path.join(bin, "agent-status-writer.js"), path.join(runtimeRoot, "app-path.json")];
    const before = files.map(file => fs.lstatSync(file).mtimeMs); install(app);
    assert.deepEqual(files.map(file => fs.lstatSync(file).mtimeMs), before);
  });
  await check("cached Codex and Claude commands still write after app moves and is renamed", () => {
    fs.mkdirSync(path.dirname(moved), { recursive: true }); fs.renameSync(app, moved);
    for (let index = 0; index < 2; index++) {
      const id = index ? "moved-claude" : "moved-codex";
      const host = "local_11111111-1111-4111-8111-111111111111";
      const metadata = path.join(home, "Library/Application Support/Claude/claude-code-sessions/account/org", host + ".json");
      fs.mkdirSync(path.dirname(metadata), { recursive: true });
      fs.writeFileSync(metadata, JSON.stringify({ sessionId: host, cliSessionId: id }));
      run("/bin/sh", ["-c", hook(settingsPaths[index], "UserPromptSubmit")], { input: JSON.stringify({ session_id: id, transcript_path: path.join(dir, id + ".jsonl") }),
        env: { ...env, CLAUDE_CODE_ENTRYPOINT: "claude-desktop", CLAUDE_CODE_HOST_SESSION_ID: "local_11111111-1111-4111-8111-111111111111" } });
      assert.equal(JSON.parse(fs.readFileSync(path.join(runtimeRoot, "state.d", index ? "claude-" + host + ".json" : id + ".json"))).state, "thinking");
    }
  });
  await check("generation swap preserves lazy requires in an in-flight real writer", async () => {
    const writer = path.join(resources(moved), "agent-status-writer.js");
    const probe = path.join(dir, "probe.json");
    fs.writeFileSync(path.join(resources(moved), "lib/probe.js"), "exports.version = 1;\n");
    const body = fs.readFileSync(writer, "utf8").replace(/^#![^\n]*\n/, "");
    fs.writeFileSync(writer, `require('fs').writeFileSync(${JSON.stringify(path.join(dir, "ready"))}, 'ready');\nprocess.stdin.on('end', () => require('fs').writeFileSync(${JSON.stringify(probe)}, JSON.stringify(require('./lib/probe').version)));\n` + body);
    install(moved);
    const generation = fs.realpathSync(bin);
    const child = cp.spawn(process.execPath, [path.join(bin, "agent-status-writer.js"), "UserPromptSubmit"], { env, stdio: ["pipe", "ignore", "pipe"] });
    let stderr = ""; child.stderr.on("data", chunk => stderr += chunk);
    const ended = new Promise((resolve, reject) => { child.on("error", reject); child.on("exit", code => code === 0 ? resolve() : reject(new Error(stderr))); });
    const deadline = Date.now() + 5000;
    while (!fs.existsSync(path.join(dir, "ready")) && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 20));
    if (!fs.existsSync(path.join(dir, "ready"))) { child.kill(); throw new Error("in-flight writer did not start"); }
    fs.writeFileSync(path.join(resources(moved), "lib/probe.js"), "exports.version = 2;\n"); install(moved);
    assert.notEqual(fs.realpathSync(bin), generation); assert.ok(fs.existsSync(generation));
    child.stdin.end(JSON.stringify({ session_id: "concurrent", transcript_path: path.join(dir, "concurrent.jsonl") }));
    await ended;
    assert.equal(JSON.parse(fs.readFileSync(probe)), 1);
    assert.equal(require(path.join(bin, "lib/probe.js")).version, 2);
  });
  await check("launch tries bundle identity first and falls back to the recorded moved app", () => {
    const open = path.join(dir, "fake-open"), log = path.join(dir, "open.jsonl");
    fs.writeFileSync(open, `#!${process.execPath}\nrequire('fs').appendFileSync(${JSON.stringify(log)}, JSON.stringify(process.argv.slice(2))+'\\n'); if (process.env.FAIL_BUNDLE === '1' && process.argv.includes('-b')) process.exit(1);\n`, { mode: 0o755 });
    const manager = require(path.join(root, "scripts/lib/hook-manager"));
    const oldDisable = process.env.AGENT_STATUSBAR_DISABLE_AUTO_LAUNCH;
    const oldHome = process.env.HOME;
    process.env.AGENT_STATUSBAR_DISABLE_AUTO_LAUNCH = "0"; process.env.HOME = home;
    try {
      assert.equal(manager.ensureStatusBarRunning({ home, openBin: open, runningProcessCommands: () => [] }), true);
      process.env.FAIL_BUNDLE = "1";
      assert.equal(manager.ensureStatusBarRunning({ home, openBin: open, runningProcessCommands: () => [] }), true);
      const calls = fs.readFileSync(log, "utf8").trim().split("\n").map(JSON.parse);
      assert.deepEqual(calls, [["-g", "-b", "gaobo.gl.agent-status-bar"], ["-g", "-b", "gaobo.gl.agent-status-bar"], ["-g", moved]]);
    } finally {
      if (oldDisable === undefined) delete process.env.AGENT_STATUSBAR_DISABLE_AUTO_LAUNCH; else process.env.AGENT_STATUSBAR_DISABLE_AUTO_LAUNCH = oldDisable;
      process.env.HOME = oldHome; delete process.env.FAIL_BUNDLE;
    }
  });
  await check("uninstall removes runtime generations and only project hooks", () => {
    run(process.execPath, [path.join(resources(moved), "uninstall-agent-statusbar.js")]);
    assert.equal(fs.existsSync(bin), false); assert.equal(fs.existsSync(path.join(runtimeRoot, "hook-runtimes")), false);
    assert.equal(fs.existsSync(path.join(runtimeRoot, "app-path.json")), false);
    for (const file of settingsPaths) assert.deepEqual(commands(file), ["echo keep-user-hook"]);
    run(process.execPath, [path.join(resources(moved), "uninstall-agent-statusbar.js")]);
  });
  report.passed = results.every(result => result.passed);
  fs.writeFileSync(path.join(dir, "report.json"), JSON.stringify(report, null, 2));
  console.log("Report: " + path.join(dir, "report.json"));
  if (!report.passed) process.exitCode = 1;
})().catch(error => { console.error(error); process.exitCode = 1; });
