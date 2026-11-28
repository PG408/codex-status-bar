const cp = require("child_process");
const fs = require("fs");
const { statusBarValue } = require("./runtime-environment");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const BUNDLE_ID = "gaobo.gl.agent-status-bar";

const MARKERS = [
  "codex-status-writer.js",
  "codex-lifecycle-writer.js",
  "install-codex-statusbar.js",
  "uninstall-codex-statusbar.js",
  "agent-status-writer.js",
  "agent-lifecycle-writer.js",
  "install-agent-statusbar.js",
  "uninstall-agent-statusbar.js",
  "codex-hook-logger.js",
];

const EVENT_SPECS = [
  { event: "SessionStart", matcher: "", writer: "lifecycle" },
  { event: "SessionEnd", matcher: "", writer: "lifecycle" },
  { event: "UserPromptSubmit", matcher: "", writer: "status" },
  { event: "PreToolUse", matcher: "*", writer: "status" },
  { event: "PreCompact", matcher: "", writer: "status" },
  { event: "PermissionRequest", matcher: "*", writer: "status" },
  { event: "PostToolUse", matcher: "*", writer: "status" },
  { event: "PostCompact", matcher: "", writer: "status" },
  { event: "Stop", matcher: "", writer: "status" },
  { event: "SubagentStart", matcher: "", writer: "status" },
  { event: "SubagentStop", matcher: "", writer: "status" },
];

const CLAUDE_EVENT_SPECS = EVENT_SPECS.filter(spec => spec.event !== "PostCompact").concat([
  { event: "PostToolUseFailure", matcher: "*", writer: "status" },
  { event: "StopFailure", matcher: "", writer: "status" },
]);

function isOwnCommand(command) {
  return MARKERS.some((marker) => String(command || "").includes(marker));
}

function quote(value) {
  return "'" + String(value).replace(/'/g, "'\"'\"'") + "'";
}

function executableExists(candidate, exists = fs.existsSync) {
  if (!candidate || !exists(candidate)) return false;
  try {
    fs.accessSync(candidate, fs.constants.X_OK);
    return true;
  } catch {
    return true;
  }
}

function nvmCandidates(home, exists = fs.existsSync) {
  const versionsDir = path.join(home, ".nvm", "versions", "node");
  if (!exists(versionsDir)) return [];
  try {
    return fs.readdirSync(versionsDir)
      .sort()
      .reverse()
      .map((version) => path.join(versionsDir, version, "bin", "node"));
  } catch {
    return [];
  }
}

function findNode(options = {}) {
  const home = options.home || os.homedir();
  const env = options.env || process.env;
  const exists = options.exists || fs.existsSync;
  const candidates = [
    options.currentExecPath || process.execPath,
    env.VOLTA_HOME ? path.join(env.VOLTA_HOME, "bin", "node") : "",
    path.join(home, ".volta", "bin", "node"),
    env.ASDF_DIR ? path.join(env.ASDF_DIR, "shims", "node") : "",
    path.join(home, ".asdf", "shims", "node"),
    ...nvmCandidates(home, exists),
    "/opt/homebrew/bin/node",
    "/usr/local/bin/node",
    "/usr/bin/node",
  ];

  for (const candidate of candidates) {
    if (executableExists(candidate, exists)) return candidate;
  }

  const pathDirs = String(env.PATH || "").split(path.delimiter).filter(Boolean);
  for (const dir of pathDirs) {
    const candidate = path.join(dir, "node");
    if (executableExists(candidate, exists)) return candidate;
  }
  return options.currentExecPath || process.execPath;
}

function parseAppPathArg(argv = process.argv) {
  const index = argv.indexOf("--app-path");
  if (index >= 0 && argv[index + 1]) return argv[index + 1];
  return "";
}

function resourcesPathForApp(appPath) {
  return path.join(appPath, "Contents", "Resources");
}

function firstExistingPath(paths) {
  return paths.find((candidate) => candidate && fs.existsSync(candidate)) || paths[paths.length - 1];
}

function resolveScriptPaths(options = {}) {
  const scriptDir = options.scriptDir || __dirname;
  const repoRoot = options.repoRoot || path.resolve(scriptDir, "..");
  const appResourcesDir = options.appPath ? resourcesPathForApp(options.appPath) : "";
  const appWriterPath = appResourcesDir ? path.join(appResourcesDir, "agent-status-writer.js") : "";
  const appLifecyclePath = appResourcesDir ? path.join(appResourcesDir, "agent-lifecycle-writer.js") : "";
  const appInstallPath = appResourcesDir ? path.join(appResourcesDir, "install-agent-statusbar.js") : "";
  const bundledWriterPath = path.join(scriptDir, "agent-status-writer.js");
  const bundledLifecyclePath = path.join(scriptDir, "agent-lifecycle-writer.js");
  const bundledInstallPath = path.join(scriptDir, "install-agent-statusbar.js");
  const repoWriterPath = path.join(repoRoot, "scripts", "agent-status-writer.js");
  const repoLifecyclePath = path.join(repoRoot, "scripts", "agent-lifecycle-writer.js");
  const repoInstallPath = path.join(repoRoot, "scripts", "install-agent-statusbar.js");

  return {
    writerPath: firstExistingPath([appWriterPath, bundledWriterPath, repoWriterPath]),
    lifecyclePath: firstExistingPath([appLifecyclePath, bundledLifecyclePath, repoLifecyclePath]),
    installPath: firstExistingPath([appInstallPath, bundledInstallPath, repoInstallPath]),
  };
}

function stripOwnHooksFromEntries(entries) {
  return (entries || [])
    .map((entry) => {
      if (!(entry.hooks || []).some(hook => isOwnCommand(hook.command))) return entry;
      const hooks = entry.hooks.filter(hook => !isOwnCommand(hook.command));
      return hooks.length ? { ...entry, hooks } : null;
    })
    .filter(entry => entry !== null);
}

function removeOwnHooks(settings) {
  const cleaned = { ...settings, hooks: { ...(settings.hooks || {}) } };
  for (const event of Object.keys(cleaned.hooks)) {
    cleaned.hooks[event] = stripOwnHooksFromEntries(cleaned.hooks[event]);
    if (cleaned.hooks[event].length === 0 && (settings.hooks[event] || []).length > 0) delete cleaned.hooks[event];
  }
  return cleaned;
}

function hookCommand(nodePath, commandPath, event) {
  return `${quote(nodePath)} ${quote(commandPath)} ${event}`;
}

function runtimeRoot(home = os.homedir()) { return path.join(home, ".agent-status-bar"); }

function writeIfChanged(file, content) {
  if (fs.existsSync(file) && fs.readFileSync(file).equals(Buffer.from(content))) return false;
  const temporary = file + `.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;
  try { fs.writeFileSync(temporary, content); fs.renameSync(temporary, file); }
  finally { fs.rmSync(temporary, { force: true }); }
  return true;
}

function installHookRuntime({ writerPath, lifecyclePath, appPath, home = os.homedir() }) {
  const root = runtimeRoot(home), versions = path.join(root, "hook-runtimes"), bin = path.join(root, "bin");
  const files = new Map([["agent-status-writer.js", fs.readFileSync(writerPath)],
    ["agent-lifecycle-writer.js", fs.readFileSync(lifecyclePath)]]);
  function collect(directory, relative) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.isDirectory()) collect(path.join(directory, entry.name), path.join(relative, entry.name));
      else if (entry.isFile()) files.set(path.join(relative, entry.name), fs.readFileSync(path.join(directory, entry.name)));
    }
  }
  collect(path.join(path.dirname(writerPath), "lib"), "lib");
  const digest = crypto.createHash("sha256");
  for (const [name, content] of [...files].sort(([a], [b]) => a.localeCompare(b))) {
    digest.update(name + "\0" + content.length + "\0"); digest.update(content);
  }
  const generation = path.join(versions, digest.digest("hex"));
  fs.mkdirSync(versions, { recursive: true });
  if (!fs.existsSync(generation)) {
    const staging = fs.mkdtempSync(path.join(versions, ".stage-"));
    try {
      for (const [name, content] of files) {
        const file = path.join(staging, name);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, content, { mode: name.endsWith("writer.js") ? 0o755 : 0o644 });
      }
      try { fs.renameSync(staging, generation); }
      catch (error) { if (!fs.existsSync(generation)) throw error; }
    } finally { fs.rmSync(staging, { recursive: true, force: true }); }
  }
  const target = path.relative(root, generation);
  if (!fs.lstatSync(bin, { throwIfNoEntry: false })?.isSymbolicLink() || fs.readlinkSync(bin) !== target) {
    const temporary = path.join(root, `.bin-${process.pid}-${crypto.randomBytes(6).toString("hex")}`);
    try { fs.symlinkSync(target, temporary); fs.renameSync(temporary, bin); }
    finally { fs.rmSync(temporary, { force: true }); }
  }
  // 旧 generation 保留到卸载，已启动 Node 的模块路径会解析到其真实版本目录。
  if (appPath) writeIfChanged(path.join(root, "app-path.json"), JSON.stringify({ appPath: path.resolve(appPath) }) + "\n");
  return { writerPath: path.join(bin, "agent-status-writer.js"), lifecyclePath: path.join(bin, "agent-lifecycle-writer.js") };
}

function removeHookRuntime(home = os.homedir()) {
  const root = runtimeRoot(home);
  fs.rmSync(path.join(root, "bin"), { recursive: true, force: true });
  fs.rmSync(path.join(root, "hook-runtimes"), { recursive: true, force: true });
  fs.rmSync(path.join(root, "app-path.json"), { force: true });
}

function desiredHookSettings({ existing, nodePath, writerPath, lifecyclePath, provider = "codex" }) {
  const settings = removeOwnHooks(existing || { hooks: {} });
  settings.hooks = settings.hooks || {};

  for (const spec of provider === "claude" ? CLAUDE_EVENT_SPECS : EVENT_SPECS) {
    const commandPath = spec.writer === "lifecycle" ? lifecyclePath : writerPath;
    const hook = {
      type: "command",
      command: hookCommand(nodePath, commandPath, spec.event) +
        (provider === "claude" ? " --provider claude" : ""),
      timeout: 5,
      ...(provider === "claude" ? {} : { statusMessage: `Agent Status Bar: ${spec.event}` }),
    };
    const group = spec.matcher ? { matcher: spec.matcher, hooks: [hook] } : { hooks: [hook] };
    settings.hooks[spec.event] = stripOwnHooksFromEntries(settings.hooks[spec.event]);
    settings.hooks[spec.event].push(group);
  }

  return settings;
}

function ownCommandsByEvent(settings) {
  const result = {};
  for (const [event, groups] of Object.entries(settings.hooks || {})) {
    for (const group of groups || []) {
      for (const hook of group.hooks || []) {
        if (!isOwnCommand(hook.command)) continue;
        result[event] = result[event] || [];
        result[event].push(hook.command);
      }
    }
  }
  return result;
}

function needsRepair(existing, desired) {
  const current = ownCommandsByEvent(existing || { hooks: {} });
  const target = ownCommandsByEvent(desired || { hooks: {} });
  for (const event of new Set([...Object.keys(current), ...Object.keys(target)])) {
    const currentCommands = current[event] || [];
    const targetCommands = target[event] || [];
    if (currentCommands.length !== targetCommands.length) return true;
    for (const command of targetCommands) {
      if (!currentCommands.includes(command)) return true;
    }
  }
  return false;
}

function repairHooks(existing, options) {
  return desiredHookSettings({ existing, ...options });
}

function readHooks(hooksPath) {
  if (!fs.existsSync(hooksPath)) return { hooks: {} };
  return JSON.parse(fs.readFileSync(hooksPath, "utf8"));
}

function writeHooks(hooksPath, settings) {
  fs.mkdirSync(path.dirname(hooksPath), { recursive: true });
  const content = `${JSON.stringify(settings, null, 2)}\n`;
  if (fs.existsSync(hooksPath)) {
    if (fs.readFileSync(hooksPath, "utf8") === content) return;
    const backup = `${hooksPath}.bak-agent-status-bar`;
    if (!fs.existsSync(backup)) fs.copyFileSync(hooksPath, backup);
    // 每次变更前保留当次版本；首份备份保持不变，便于完整卸载核对。
    fs.copyFileSync(hooksPath, `${hooksPath}.bak-agent-status-bar-latest`);
  }
  const temporary = `${hooksPath}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, content);
  fs.renameSync(temporary, hooksPath);
}

function inferAppPath(options = {}) {
  if (options.appPath) return options.appPath;
  if (statusBarValue("APP_PATH")) return statusBarValue("APP_PATH");
  const resourceDir = options.scriptDir || path.resolve(__dirname, "..");
  const contentsDir = path.dirname(resourceDir);
  if (path.basename(resourceDir) === "Resources" && path.basename(contentsDir) === "Contents") {
    return path.dirname(contentsDir);
  }
  try {
    const recorded = JSON.parse(fs.readFileSync(path.join(runtimeRoot(options.home), "app-path.json"), "utf8")).appPath;
    if (recorded) return recorded;
  } catch {}
  return path.resolve(resourceDir, "..", "build", "AgentStatusBar.app");
}

function canonicalPath(candidate, options = {}) {
  if (!candidate) return "";
  const absolutePath = path.resolve(String(candidate));
  const realpath = options.realpath || fs.realpathSync.native;
  try {
    return path.normalize(realpath(absolutePath));
  } catch {
    return path.normalize(absolutePath);
  }
}

function statusBarExecutablePath(appPath, processName) {
  return path.join(appPath, "Contents", "MacOS", processName);
}

function statusBarProcessName(options = {}) {
  return options.processName || statusBarValue("PROCESS_NAME") || "AgentStatusBar";
}

function executablePathsEqual(left, right, options = {}) {
  const leftValue = String(left || "").trim();
  const rightValue = String(right || "").trim();
  if (!leftValue || !rightValue) return false;
  const leftPath = path.normalize(path.resolve(leftValue));
  const rightPath = path.normalize(path.resolve(rightValue));
  if (leftPath === rightPath) return true;
  return canonicalPath(leftPath, options) === canonicalPath(rightPath, options);
}

function traceLaunch(event) {
  const tracePath = statusBarValue("LAUNCH_TRACE");
  if (!tracePath) return;
  try {
    fs.mkdirSync(path.dirname(tracePath), { recursive: true });
    fs.appendFileSync(tracePath, `${JSON.stringify({ ts: new Date().toISOString(), ...event })}\n`);
  } catch {}
}

function runningProcessCommands(processName, timeoutMs) {
  try {
    const output = cp.execFileSync("/usr/bin/pgrep", ["-x", processName], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: timeoutMs,
    });
    return output
      .split(/\s+/)
      .filter(Boolean)
      .map((pid) => {
        try {
          return cp.execFileSync("/bin/ps", ["-p", pid, "-o", "comm="], {
            encoding: "utf8",
            stdio: ["ignore", "pipe", "ignore"],
            timeout: timeoutMs,
          }).trim();
        } catch {
          return "";
        }
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

function statusBarProcessRunning(options = {}) {
  const processName = statusBarProcessName(options);
  const timeoutMs = Number(options.timeoutMs || 1000);
  if (!options.appPath) return false;
  const targetExecutable = statusBarExecutablePath(options.appPath, processName);

  if (typeof options.runningProcessCommands === "function") {
    return options.runningProcessCommands()
      .some((candidate) => executablePathsEqual(candidate, targetExecutable, options));
  }
  return runningProcessCommands(processName, timeoutMs)
    .some((candidate) => executablePathsEqual(candidate, targetExecutable, options));
}

function ensureStatusBarRunning(options = {}) {
  if (statusBarValue("DISABLE_AUTO_LAUNCH") === "1") {
    traceLaunch({ ok: false, reason: "disabled" });
    return false;
  }
  const inferredAppPath = inferAppPath(options);
  const absoluteAppPath = inferredAppPath ? path.resolve(inferredAppPath) : "";
  const exists = options.exists || fs.existsSync;
  const appPath = path.normalize(absoluteAppPath);
  if (appPath && statusBarProcessRunning({ ...options, appPath })) {
    traceLaunch({ ok: false, reason: "already_running", appPath });
    return false;
  }
  const openBin = options.openBin || statusBarValue("OPEN_BIN") || "/usr/bin/open";
  try {
    cp.execFileSync(openBin, ["-g", "-b", BUNDLE_ID], { stdio: "ignore", timeout: Number(options.timeoutMs || 1000) });
    traceLaunch({ ok: true, openBin, bundleId: BUNDLE_ID });
    return true;
  } catch {}
  if (!absoluteAppPath || !exists(absoluteAppPath)) {
    traceLaunch({ ok: false, reason: "missing_app", appPath: absoluteAppPath });
    return false;
  }
  const processName = statusBarProcessName(options);
  const executablePath = statusBarExecutablePath(appPath, processName);
  const infoPlistPath = path.join(appPath, "Contents", "Info.plist");
  if (!exists(executablePath) || !exists(infoPlistPath)) {
    traceLaunch({
      ok: false,
      reason: "incomplete_app",
      appPath,
      executablePath,
      infoPlistPath,
    });
    return false;
  }
  try {
    cp.execFileSync(openBin, ["-g", appPath], {
      stdio: "ignore",
      timeout: Number(options.timeoutMs || 1000),
    });
    traceLaunch({ ok: true, openBin, appPath });
    return true;
  } catch (error) {
    traceLaunch({ ok: false, reason: "open_failed", openBin, appPath, error: String(error && error.message ? error.message : error) });
    return false;
  }
}

module.exports = {
  BUNDLE_ID,
  installHookRuntime,
  removeHookRuntime,
  CLAUDE_EVENT_SPECS,
  EVENT_SPECS,
  MARKERS,
  desiredHookSettings,
  ensureStatusBarRunning,
  findNode,
  hookCommand,
  inferAppPath,
  needsRepair,
  parseAppPathArg,
  readHooks,
  removeOwnHooks,
  repairHooks,
  resolveScriptPaths,
  statusBarProcessRunning,
  writeHooks,
};
