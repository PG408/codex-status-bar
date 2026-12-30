#!/usr/bin/env node
const assert = require("assert/strict");
const cp = require("child_process");
const fs = require("fs");
const path = require("path");
const { CLAUDE_EVENT_SPECS, removeOwnHooks } = require("./lib/hook-manager");

// 失败方式：继承桌面环境的嵌套 CLI 覆盖父状态；元数据延迟导致永久忽略；
// CLI 换号丢计时/标题或产生重复文件；迁移误选旧 done、误报完成、丢未读/已读；
// 迁移与 hook 并发覆盖新状态；无 host、不同 host 或 Codex 被错误合并。
// 压缩风险：空闲维护复活旧轮、PostCompact 再次复活、任务记录完成被忽略、
// 真正运行中压缩丢计时、旧 transcript 完成误杀新轮、读取修复发出重复提醒。
// 所有安装、事件执行和元数据变更都使用隔离 HOME；原生层只记录打开和声音决策。
const root = path.resolve(__dirname, "..");
const output = path.join(root, ".tmp", "claude-support-e2e");
fs.mkdirSync(output, { recursive: true });
const dir = fs.mkdtempSync(path.join(output, "run-"));
const home = path.join(dir, "home");
const claudePath = path.join(home, ".claude", "settings.json");
const codexPath = path.join(home, ".codex", "hooks.json");
const metadataRoot = path.join(home, "Library", "Application Support", "Claude", "claude-code-sessions");
const host = "local_11111111-1111-4111-8111-111111111111";
const env = { ...process.env, HOME: home, AGENT_STATUSBAR_DIR: path.join(home, ".agent-status-bar"),
  AGENT_STATUSBAR_DISABLE_AUTO_LAUNCH: "1", AGENT_STATUSBAR_DISABLE_SELF_REPAIR: "1",
  CLAUDE_CODE_ENTRYPOINT: "claude-desktop", CLAUDE_CODE_HOST_SESSION_ID: host,
  AGENT_STATUSBAR_MIN_TOOL_VISIBLE_MS: "0", AGENT_STATUSBAR_MAX_TOOL_VISIBLE_MS: "0" };
const results = [];
const report = { generatedAt: new Date().toISOString(), dir, home, results };
function json(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + "\n");
}
function run(command, args, options = {}) {
  const result = cp.spawnSync(command, args, { cwd: root, encoding: "utf8", env, timeout: 120000, ...options });
  assert.equal(result.status, 0, result.error?.message || result.stderr || result.stdout);
  return result.stdout;
}
function check(name, fn) {
  try { fn(); results.push({ name, passed: true }); console.log(`PASS ${name}`); }
  catch (error) { results.push({ name, passed: false, error: error.stack }); console.error(`FAIL ${name}\n${error.stack}`); }
}
const originalClaude = { model: "keep-model", permissions: { allow: ["Read"], deny: ["Bash(rm *)"] },
  hooks: { PreToolUse: [{ matcher: "Read", description: "keep-group", hooks: [
    { type: "command", command: "echo keep-user-hook >&2", timeout: 17 },
    { type: "command", command: "/old/agent-status-writer.js PreToolUse --provider claude" },
  ] }], Notification: [], Stop: [{ matcher: "", hooks: [{ type: "prompt", prompt: "keep prompt hook" }] }] } };
const originalCodex = { custom: { keep: true }, hooks: { Stop: [{ hooks: [{ type: "command", command: "echo keep-codex >&2" }] }] } };
json(claudePath, originalClaude);
json(codexPath, originalCodex);
const originalClaudeBytes = fs.readFileSync(claudePath);
const originalCodexBytes = fs.readFileSync(codexPath);
let installed;
check("install preserves other settings and hooks and backs up both providers", () => {
  run(process.execPath, ["scripts/install-agent-statusbar.js"]);
  installed = JSON.parse(fs.readFileSync(claudePath));
  assert.deepEqual(removeOwnHooks(installed), removeOwnHooks(originalClaude));
  assert.deepEqual(fs.readFileSync(claudePath + ".bak-agent-status-bar"), originalClaudeBytes);
  assert.deepEqual(fs.readFileSync(codexPath + ".bak-agent-status-bar"), originalCodexBytes);
  for (const { event } of CLAUDE_EVENT_SPECS) {
    const hooks = installed.hooks[event].flatMap(group => group.hooks).filter(h => h.command?.includes("--provider claude"));
    assert.equal(hooks.length, 1, event);
    assert.ok(hooks[0].timeout <= 5);
  }
  assert.equal(installed.hooks.PostCompact, undefined);
  assert.deepEqual(installed.hooks.Notification, []);
});
check("repeated install is byte-for-byte idempotent", () => {
  const before = fs.readFileSync(claudePath);
  const beforeCodex = fs.readFileSync(codexPath);
  run(process.execPath, ["scripts/install-agent-statusbar.js"]);
  assert.deepEqual(fs.readFileSync(claudePath), before);
  assert.deepEqual(fs.readFileSync(codexPath), beforeCodex);
  assert.deepEqual(fs.readFileSync(claudePath + ".bak-agent-status-bar"), originalClaudeBytes);
});
check("installer skips Claude when the .claude directory is absent", () => {
  const emptyHome = path.join(dir, "codex-only-home");
  fs.mkdirSync(emptyHome);
  run(process.execPath, ["scripts/install-agent-statusbar.js"], { env: { ...env, HOME: emptyHome } });
  assert.equal(fs.existsSync(path.join(emptyHome, ".claude")), false);
});
check("replay desktop event sequences including mixed providers", () => {
  run(process.execPath, ["scripts/replay-hook-fixtures.js", "--provider", "claude", "--report", path.join(dir, "fixtures.json")]);
  report.fixtures = JSON.parse(fs.readFileSync(path.join(dir, "fixtures.json"))).results;
  assert.ok(report.fixtures.length >= 10 && report.fixtures.every(item => item.passed));
});
function installedHook(event, payload, overrides = {}) {
  const own = installed.hooks[event].flatMap(group => group.hooks).find(h => h.command?.includes("--provider claude"));
  const stdout = run("/bin/sh", ["-c", own.command], { env: { ...env, ...overrides }, input: JSON.stringify(payload) });
  assert.equal(stdout, "", "hook stdout must remain empty");
}
function desktopCLI(id) {
  json(path.join(metadataRoot, "account", "org", host + ".json"), { sessionId: host, cliSessionId: id });
}
function state(id) {
  return JSON.parse(fs.readFileSync(path.join(env.AGENT_STATUSBAR_DIR, "state.d", `claude-${host}.json`)));
}
check("concurrent Claude tool hooks retain all calls and retire them individually", () => {
  desktopCLI("concurrent-tools");
  installedHook("UserPromptSubmit", { session_id: "concurrent-tools", prompt_id: "parallel-prompt" });
  const output = run(process.execPath, ["-e", `
    const cp = require("child_process");
    const fs = require("fs");
    const writer = process.argv[1];
    const statePath = process.argv[2];
    function hook(event, id) {
      return new Promise((resolve, reject) => {
        const child = cp.spawn(process.execPath, [writer, event, "--provider", "claude"], {
          env: process.env, stdio: ["pipe", "ignore", "pipe"],
        });
        let errors = "";
        child.stderr.on("data", chunk => errors += chunk);
        child.on("error", reject);
        child.on("exit", code => code === 0 ? resolve() : reject(new Error(errors)));
        child.stdin.end(JSON.stringify({ session_id: "concurrent-tools", tool_name: "Bash", tool_use_id: id }));
      });
    }
    function read() { return JSON.parse(fs.readFileSync(statePath)); }
    (async () => {
      const ids = Array.from({ length: 16 }, (_, index) => "parallel-" + index);
      await Promise.all(ids.map(id => hook("PreToolUse", id)));
      const started = read();
      await Promise.all(ids.slice(0, 15).map(id => hook("PostToolUse", id)));
      const remaining = read();
      await hook("PostToolUseFailure", ids[15]);
      console.log(JSON.stringify({ started, remaining, completed: read() }));
    })().catch(error => { console.error(error); process.exitCode = 1; });
  `, path.join(root, "scripts", "agent-status-writer.js"),
  path.join(env.AGENT_STATUSBAR_DIR, "state.d", `claude-${host}.json`)]);
  const replay = JSON.parse(output);
  assert.equal(Object.keys(replay.started.statusFacts.runningMainTools).length, 16);
  assert.equal(replay.started.state, "tool");
  assert.deepEqual(Object.keys(replay.remaining.statusFacts.runningMainTools), ["parallel-15"]);
  assert.equal(replay.remaining.state, "tool");
  assert.deepEqual(replay.completed.statusFacts.runningMainTools, {});
  assert.equal(replay.completed.state, "thinking");
  json(path.join(dir, "concurrent-tools.json"), replay);
});
check("repeated normal Stop preserves completion time across restart and cleanup", () => {
  desktopCLI("completion-replay");
  installedHook("UserPromptSubmit", { session_id: "completion-replay", prompt_id: "replayed-prompt" });
  installedHook("Stop", { session_id: "completion-replay" });
  const completed = state("completion-replay");
  assert.equal(completed.taskRecord.state, "completed");
  const originalTime = completed.taskRecord.completedAt - 60;
  completed.taskRecord.completedAt = originalTime;
  json(path.join(env.AGENT_STATUSBAR_DIR, "state.d", `claude-${host}.json`), completed);
  installedHook("Stop", { session_id: "completion-replay" });
  assert.equal(state("completion-replay").taskRecord.completedAt, originalTime);
  installedHook("SessionEnd", { session_id: "completion-replay" });
  assert.equal(state("completion-replay").taskRecord.completedAt, originalTime);
});
check("installed commands ignore non-desktop events without creating state", () => {
  for (const entrypoint of ["cli", "sdk", ""]) installedHook("UserPromptSubmit", {
    session_id: "ignored", prompt_id: "ignored-prompt",
  }, { CLAUDE_CODE_ENTRYPOINT: entrypoint, AGENT_STATUSBAR_DEBUG: "1" });
  assert.equal(fs.existsSync(path.join(env.AGENT_STATUSBAR_DIR, "state.d", "claude-ignored.json")), false);
  assert.equal(fs.existsSync(path.join(env.AGENT_STATUSBAR_DIR, "hooks-discovery.jsonl")), false);
});
check("installed hooks capture both real interruption shapes and a subsequent new turn", () => {
  const cases = [];
  for (const [index, marker] of ["[Request interrupted by user]", "[Request interrupted by user for tool use]"].entries()) {
    const id = `interrupted-${index}`;
    desktopCLI(id);
    const transcript = path.join(home, ".claude", "projects", "isolated", `${id}.jsonl`);
    fs.mkdirSync(path.dirname(transcript), { recursive: true });
    fs.writeFileSync(transcript, "");
    installedHook("UserPromptSubmit", { session_id: id, prompt_id: "interrupted-prompt", transcript_path: transcript, session_title: "Payload title" });
    installedHook("PreToolUse", { session_id: id, tool_name: "Bash", tool_use_id: "interrupted-tool" });
    const active = state(id);
    assert.deepEqual(Object.keys(active.statusFacts.runningMainTools), ["interrupted-tool"]);
    fs.appendFileSync(transcript, JSON.stringify({ type: "user", isSidechain: false, promptId: "interrupted-prompt",
      timestamp: new Date((active.ts + 1) * 1000).toISOString(),
      message: { role: "user", content: index ? [{ type: "text", text: marker }] : marker } }) + "\n");
    installedHook("Stop", { session_id: id, prompt_id: "interrupted-prompt" });
    const stopped = state(id);
    assert.equal(stopped.state, "idle");
    assert.equal(stopped.taskRecord.state, "interrupted");
    assert.deepEqual(stopped.statusFacts.runningMainTools, {});
    installedHook("UserPromptSubmit", { session_id: id, prompt_id: "next-prompt" });
    cases.push({ active, stopped, next: state(id) });
  }
  json(path.join(dir, "interruption-cases.json"), cases);
});

check("CLI rotation reuses one host file and inherited nested environments cannot overwrite it", () => {
  desktopCLI("parent-a");
  installedHook("SessionStart", { session_id: "parent-a", source: "startup", session_title: "Parent" });
  installedHook("UserPromptSubmit", { session_id: "parent-a", prompt_id: "host-turn", session_title: "Parent" });
  const origin = state().taskRecord.startedAt;
  installedHook("PreCompact", { session_id: "parent-a" });
  desktopCLI("parent-b");
  installedHook("SessionStart", { session_id: "parent-b", source: "compact" });
  assert.equal(state().sessionId, host);
  assert.equal(state().cliSessionId, "parent-b");
  assert.equal(state().taskRecord.startedAt, origin);
  assert.equal(state().threadName, "Parent");
  installedHook("PreToolUse", { session_id: "parent-b", tool_name: "Bash", tool_use_id: "parent-tool" });
  const statePath = path.join(env.AGENT_STATUSBAR_DIR, "state.d", `claude-${host}.json`);
  const before = fs.readFileSync(statePath);
  for (const event of ["SessionStart", "UserPromptSubmit", "PreToolUse", "Stop", "SessionEnd"]) {
    installedHook(event, { session_id: "nested-cli", source: "startup", prompt_id: "nested-turn", tool_name: "Bash" });
    assert.deepEqual(fs.readFileSync(statePath), before, event + " must not change parent bytes");
  }
  const files = fs.readdirSync(path.dirname(statePath)).filter(file => file.endsWith(".json"));
  assert.deepEqual(files, [`claude-${host}.json`]);
  json(path.join(dir, "host-rotation.json"), { files, state: state() });
});
check("stale desktop metadata is retried on later events", () => {
  const statePath = path.join(env.AGENT_STATUSBAR_DIR, "state.d", `claude-${host}.json`);
  const before = fs.readFileSync(statePath);
  desktopCLI("parent-b");
  installedHook("UserPromptSubmit", { session_id: "restored-cli", prompt_id: "restore-turn" });
  assert.deepEqual(fs.readFileSync(statePath), before);
  desktopCLI("restored-cli");
  installedHook("UserPromptSubmit", { session_id: "restored-cli", prompt_id: "restore-turn" });
  assert.equal(state().cliSessionId, "restored-cli");
  assert.equal(state().state, "thinking");
});

check("idle compaction and its resume preserve terminal bytes and completion identity", () => {
  desktopCLI("idle-compact-cli");
  const payload = { session_id: "idle-compact-cli", prompt_id: "idle-compact-turn" };
  installedHook("UserPromptSubmit", payload);
  installedHook("Stop", payload);
  const file = path.join(env.AGENT_STATUSBAR_DIR, "state.d", `claude-${host}.json`);
  const before = fs.readFileSync(file), completedAt = state().taskRecord.completedAt;
  for (const trigger of ["auto", "manual", "unknown"]) {
    installedHook("PreCompact", { ...payload, trigger });
    installedHook("SessionStart", { ...payload, source: "compact" });
    assert.deepEqual(fs.readFileSync(file), before, trigger + " maintenance must not refresh timestamps or completion");
  }
  installedHook("Stop", payload);
  assert.equal(state().taskRecord.completedAt, completedAt, "repeated Stop keeps original completion identity");
  const inconsistent = state();
  inconsistent.state = inconsistent.statusFacts.main.state = "thinking";
  json(file, inconsistent);
  const bytes = fs.readFileSync(file);
  installedHook("PreCompact", { ...payload, trigger: "auto" });
  installedHook("SessionStart", { ...payload, source: "compact" });
  assert.deepEqual(fs.readFileSync(file), bytes, "completed taskRecord vetoes otherwise active-looking main facts");
  installedHook("UserPromptSubmit", { ...payload, prompt_id: "new-turn" });
  const origin = state().taskRecord.startedAt;
  installedHook("PreCompact", { ...payload, prompt_id: "new-turn", trigger: "auto" });
  assert.equal(state().state, "compacting");
  assert.equal(state().taskRecord.startedAt, origin);
  installedHook("SessionStart", { ...payload, prompt_id: "new-turn", source: "compact" });
  assert.equal(state().state, "thinking");
  assert.equal(state().taskRecord.startedAt, origin);
  installedHook("Stop", { ...payload, prompt_id: "new-turn" });
  assert.equal(state().taskRecord.state, "completed");
  json(path.join(dir, "idle-compaction-writer.json"), { before: JSON.parse(before), after: state(), origin });
});

check("native presentation, liveness, sounds, clicks, metadata and archive replay", () => {
  const swift = fs.readFileSync(path.join(root, "Sources", "main.swift"), "utf8");
  function block(signature) {
    const start = swift.indexOf(signature);
    assert.ok(start >= 0, signature);
    let position = swift.indexOf("{", start), depth = 1;
    while (depth && ++position < swift.length) {
      if (swift[position] === "{") depth++;
      if (swift[position] === "}") depth--;
    }
    assert.equal(depth, 0, signature);
    return swift.slice(start, position + 1);
  }
  const functions = ["completionTimestamp(for", "refreshThreadMetadata()", "applyArchivedThreadOverlay()",
    "refreshClaudeSessionMetadata(", "isDisappearedClaudeSession(_", "removeDeletedSessions()", "removeDeadSession(_",
    "playCompletionSoundIfNeeded()", "notificationSnapshots()", "completionNoticeSessions()", "updateCompletionNotices(", "isDisplayableSession(_",
    "isArchivedThread(_", "isDeletedThread(_", "isActiveState(_", "statePathForSession(_", "markArchivedSessionDone(_",
    "isSuppressedSession(_", "sessionName(for", "surfaceTag(for", "openSession(_", "isDesktopSession(_",
    "effectiveState(\n", "clearInterruptedClaudeTools(_", "transcriptTerminalState(\n", "transcriptTail(ofFileAt", "presentationStartedAt(for",
    "reloadSessions()", "migrateClaudeStateFiles()", "stateFileNames()", "stateFileModificationDates()", "modificationDate(_", "removeCorruptSessionFile(_", "markCompletionRead(_"];
  const source = `
import Foundation
import Darwin
final class WorkspaceRecorder { var opened: [String] = []; var frontmostApplication: RunningApplication?; func open(_ url: URL) { opened.append(url.absoluteString) } }
struct RunningApplication { let bundleIdentifier: String }
enum NSWorkspace { static let shared = WorkspaceRecorder() }
final class NativeController {
${block("    enum State:")}
${block("    struct Session {")}
    var sessions: [String: Session] = [:]
    var threadMetadata: [String: ThreadMetadata] = [:]
    var codexReadThreadIds: Set<String> = []
    var claudeThreadMetadata: [String: ClaudeSessionMetadata] = [:]
    var claudeDeletedSessionIds: Set<String> = []
    var claudeMissingSince: [String: Double] = [:]
    var completionNotices = CompletionNoticeState()
    var completionNoticeDuration = CompletionNoticeRules.bannerLifetime
    let completionUnreadStore = CompletionUnreadStore(path: ${JSON.stringify(path.join(dir, "unread-completions.json"))})
    var completionSoundObserver = CompletionSoundObserver()
    var notificationObservationStartedAt = Date().timeIntervalSince1970 - 600
    var playNotificationSounds = true
    var playedSounds: [String] = []
    func playSystemSound(named name: String) { playedSounds.append(name) }
    let claudeMetadataStore = ClaudeSessionMetadataStore(rootPath: ${JSON.stringify(metadataRoot)})
    let threadMetadataStore = ThreadMetadataStore(sqlitePath: ${JSON.stringify(path.join(dir, "missing.sqlite"))})
    let taskTimingStore = TaskTimingStore()
    var fileMTimes: [String: Date] = [:]
    var transcriptStates: [String: (size: UInt64, modified: Date, state: TranscriptTerminalState)] = [:]
    var stateFileListing: (directory: String, modified: Date, names: [String])?
    var migratedStateFiles: [String: Date]?
    var migrationPending = false
    var indexedSessionIds: Set<String> = []
    var deletedSessionIds: Set<String> = ["desktop-test"]
    var stateDir = ${JSON.stringify(path.join(env.AGENT_STATUSBAR_DIR, "state.d"))}
    var legacyMTime = Date.distantPast
    func refreshSessionIndex() -> Bool { false }
    func refreshDeletedThreads() -> Bool { false }
    func loadLegacyStateIfNeeded() -> Bool { false }
    func applyTitle() {}
    let defaultThreadName = "Unknown"
    func refreshV2SubagentStates() {}
    func focusTarget(for session: Session) -> Session.FocusTarget { session.focusTarget }
    func isCodexDesktopProcess(pid: Int32) -> Bool { false }
    func pidAlive(_ pid: Int32) -> Bool { true }
${functions.map(name => block("    func " + name)).join("\n")}
}
@main struct Replay {
    static func main() throws {
        var results: [[String: Any]] = []
        func check(_ passed: Bool, _ name: String) { results.append(["name": name, "passed": passed]) }
        let controller = NativeController()
        let fixtureData = try Data(contentsOf: URL(fileURLWithPath: ${JSON.stringify(path.join(dir, "fixtures.json"))}))
        let fixtures = try JSONSerialization.jsonObject(with: fixtureData) as! [String: Any]
        for fixture in fixtures["results"] as! [[String: Any]] {
            for step in fixture["steps"] as! [[String: Any]] {
                for (id, object) in step["states"] as! [String: [String: Any]] where object["provider"] as? String == "claude" {
                    let session = NativeController.Session(json: object, id: id)
                    let prefix = "\\(fixture["name"]!) \\(step["event"]!) \\(id)"
                    check(!controller.isSuppressedSession(session), prefix + " bypasses Codex index")
                    check(!controller.isDeletedThread(session), prefix + " ignores Codex deletion markers")
                    check(controller.isDesktopSession(session), prefix + " is desktop")
                    check(controller.surfaceTag(for: session).isEmpty, prefix + " has no desktop badge")
                    check(controller.effectiveState(for: session, state: session.state, now: session.ts + 1,
                        codexRunning: false, claudeRunning: true) == session.state, prefix + " uses Claude liveness")
                    check(controller.effectiveState(for: session, state: session.state, now: session.ts + 1,
                        codexRunning: true, claudeRunning: false) == .idle, prefix + " ignores Codex liveness")
                    NSWorkspace.shared.opened = []
                    controller.openSession(session)
                    check(NSWorkspace.shared.opened == ["claude://claude.ai/epitaxy/${host}"], prefix + " opens exact host ID")
                    if [.thinking, .tool, .compacting].contains(session.state) {
                        let record = object["taskRecord"] as! [String: Any]
                        check(controller.presentationStartedAt(for: session) == (record["startedAt"] as! NSNumber).doubleValue,
                              prefix + " retains main task origin")
                    }
                    if step["event"] as? String == "StopFailure" {
                        check(controller.completionTimestamp(for: session) == 0, prefix + " failure is silent")
                    }
                    if session.mainState == .done && session.completionState == "completed" {
                        var observer = CompletionSoundObserver()
                        let snapshot = SessionNotificationSnapshot(state: "done", timestamp: session.ts,
                            turnId: session.notificationTurnId, completedAt: controller.completionTimestamp(for: session))
                        check(observer.consume([id: snapshot], observationStartedAt: session.ts - 10), prefix + " normal completion sounds")
                        check(!observer.consume([id: snapshot], observationStartedAt: session.ts - 10), prefix + " completion deduplicates")
                        check(!CompletionSoundObserver().consumingForHistory(snapshot, id: id, after: session.ts + 10), prefix + " history is silent")
                    }
                }
            }
        }
        let interruptions = try JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath:
            ${JSON.stringify(path.join(dir, "interruption-cases.json"))}))) as! [[String: [String: Any]]]
        for (index, item) in interruptions.enumerated() {
            let active = NativeController.Session(json: item["active"]!, id: "native-interruption-\\(index)")
            let activeURL = URL(fileURLWithPath: controller.statePathForSession(active.id))
            try JSONSerialization.data(withJSONObject: item["active"]!).write(to: activeURL)
            check(controller.effectiveState(for: active, state: active.state, now: active.ts + 2,
                codexRunning: false, claudeRunning: true) == .idle, "interruption \\(index) recovers without a Stop hook")
            let cleaned = try JSONSerialization.jsonObject(with: Data(contentsOf: activeURL)) as! [String: Any]
            let cleanedFacts = cleaned["statusFacts"] as! [String: Any]
            check((cleanedFacts["runningMainTools"] as! [String: Any]).isEmpty,
                  "interruption \\(index) clears tools without a Stop hook")
            try JSONSerialization.data(withJSONObject: item["next"]!).write(to: activeURL)
            _ = controller.effectiveState(for: active, state: active.state, now: active.ts + 2,
                codexRunning: false, claudeRunning: true)
            let newer = try JSONSerialization.jsonObject(with: Data(contentsOf: activeURL)) as! [String: Any]
            check(newer["turnId"] as? String == "next-prompt", "interruption \\(index) cannot overwrite newer hook state")
            let next = NativeController.Session(json: item["next"]!, id: "next")
            check(controller.effectiveState(for: next, state: next.state, now: next.ts + 2,
                codexRunning: false, claudeRunning: true) == .thinking, "interruption \\(index) cannot cancel a new prompt")
        }
        let normal = (fixtures["results"] as! [[String: Any]]).first { $0["name"] as? String == "claude-normal" }!
        let firstPrompt = (normal["steps"] as! [[String: Any]])[1]["states"] as! [String: [String: Any]]
        let object = firstPrompt["claude-${host}"]!
        let session = NativeController.Session(json: object, id: "claude-${host}")
        let recoveryTime = Date().timeIntervalSince1970
        let promptTime = recoveryTime - 3600, compactTime = recoveryTime - 10
        let iso = ISO8601DateFormatter(); iso.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        func record(_ fields: [String: Any], at time: Double) -> String {
            var value = fields; value["timestamp"] = iso.string(from: Date(timeIntervalSince1970: time))
            return String(data: try! JSONSerialization.data(withJSONObject: value), encoding: .utf8)!
        }
        let turn = "idle-compact-recovery"
        let user = record(["type": "user", "promptId": turn, "message": ["content": "Prompt"]], at: promptTime+1)
        let ending = record(["type": "assistant", "uuid": "final", "message": ["stop_reason": "end_turn", "content": []]], at: promptTime+5)
        let summary = record(["type": "system", "subtype": "stop_hook_summary", "parentUuid": "final", "preventedContinuation": false], at: promptTime+6)
        let complete = [user, ending, summary].joined(separator: "\\n")
        var recoveryEvidence: [[String: Any]] = []
        for scenario in ["finished-before-compact", "active-original-clock", "new-prompt", "continued-request", "continued-user",
                         "no-summary", "prevented-stop", "wrong-parent", "other-turn", "no-prompt-time", "pending-tool", "pending-input", "active-child"] {
            let target = NativeController()
            target.stateDir = ${JSON.stringify(dir)} + "/idle-compaction-" + scenario + "/state.d"
            try FileManager.default.createDirectory(atPath: target.stateDir, withIntermediateDirectories: true)
            let transcript = target.stateDir + "/transcript.jsonl"
            var text = complete
            if scenario == "continued-request" { text += "\\n" + record(["type": "api-request"], at: promptTime+7) }
            if scenario == "continued-user" { text += "\\n" + record(["type": "user", "promptId": "new", "message": ["content": "Next"]], at: promptTime+7) }
            if scenario == "no-summary" { text = user + "\\n" + ending }
            if scenario == "prevented-stop" { text = user + "\\n" + ending + "\\n" + record(["type": "system", "subtype": "stop_hook_summary", "parentUuid": "final", "preventedContinuation": true], at: promptTime+6) }
            if scenario == "wrong-parent" { text = user + "\\n" + ending + "\\n" + record(["type": "system", "subtype": "stop_hook_summary", "parentUuid": "other", "preventedContinuation": false], at: promptTime+6) }
            if scenario == "other-turn" { text = text.replacingOccurrences(of: turn, with: "different-turn") }
            try Data(text.utf8).write(to: URL(fileURLWithPath: transcript))
            var value = object
            let start = scenario == "active-original-clock" ? promptTime : compactTime
            value["state"] = "compacting"; value["ts"] = compactTime; value["lastEvent"] = "PreCompact"
            value["turnId"] = turn; value["transcript"] = transcript; value["startedAt"] = start
            value["lastPromptAt"] = scenario == "no-prompt-time" ? 0 : scenario == "new-prompt" ? promptTime+7 : promptTime
            value["taskRecord"] = ["state": "running", "turnId": turn, "startedAt": start, "completedAt": 0, "transcript": transcript]
            value["statusFacts"] = ["main": ["state": "compacting", "turnId": turn, "startedAt": start],
                "runningMainTools": scenario == "pending-tool" ? ["cmd": ["tool": "Bash"]] : [:],
                "pendingUserInputs": scenario == "pending-input" ? ["q": ["turnId": turn]] : [:],
                "subagents": scenario == "active-child" ? ["child": ["state": "running"]] : [:]] as [String: Any]
            let path = URL(fileURLWithPath: target.statePathForSession(session.id))
            let bytes = try JSONSerialization.data(withJSONObject: value); try bytes.write(to: path)
            let loaded = NativeController.Session(json: value, id: session.id)
            let effective = target.effectiveState(for: loaded, state: loaded.state, now: recoveryTime, codexRunning: false, claudeRunning: true)
            check(effective.rawValue == (scenario == "finished-before-compact" ? "done" : "compacting"), scenario + " conservative compaction recovery")
            if scenario == "finished-before-compact" {
                check(target.effectiveState(for: loaded, state: loaded.state, now: compactTime+1800, codexRunning: false, claudeRunning: true) == .done,
                      "old malformed compaction recovers before and after stale waiting threshold")
            }
            target.sessions = [session.id: loaded]; target.sessions[session.id]?.effectiveState = effective
            target.notificationObservationStartedAt = promptTime-1
            target.playCompletionSoundIfNeeded(); target.updateCompletionNotices(now: recoveryTime)
            check(target.playedSounds.isEmpty && target.completionNotices.unread.isEmpty && target.completionNotices.banner == nil,
                  scenario + " read recovery cannot authorize a sound unread or banner")
            check(try Data(contentsOf: path) == bytes, scenario + " read overlay leaves state file bytes untouched")
            recoveryEvidence.append(["scenario": scenario, "effectiveState": effective.rawValue, "candidate": loaded.idleCompactionCandidate])
        }
        try JSONSerialization.data(withJSONObject: recoveryEvidence, options: [.prettyPrinted, .sortedKeys])
            .write(to: URL(fileURLWithPath: ${JSON.stringify(path.join(dir, "idle-compaction-read.json"))}))
        controller.sessions[session.id] = session
        let metadataURL = URL(fileURLWithPath: ${JSON.stringify(path.join(metadataRoot, "account", "org", host + ".json"))})
        try FileManager.default.createDirectory(at: metadataURL.deletingLastPathComponent(), withIntermediateDirectories: true)
        func metadata(_ title: Any, _ archived: Bool, _ cliId: String? = nil) throws {
            try JSONSerialization.data(withJSONObject: ["sessionId": "${host}", "cliSessionId": cliId ?? session.cliSessionId,
                "title": title, "isArchived": archived, "lastActivityAt": 123]).write(to: metadataURL)
            controller.refreshThreadMetadata()
        }
        try metadata("Renamed desktop title", false)
        check(controller.sessionName(for: session) == "Renamed desktop title", "metadata refresh applies renamed title")
        try metadata(42, false)
        check(controller.sessionName(for: session) == "Desktop title", "invalid metadata title falls back to payload")
        try Data("{partial".utf8).write(to: metadataURL)
        controller.refreshThreadMetadata()
        check(controller.sessionName(for: session) == "Desktop title", "partial metadata falls back to payload")
        try metadata("Archived title", true)
        check(controller.isArchivedThread(session), "metadata archive status is provider-specific")
        try JSONSerialization.data(withJSONObject: object).write(to: URL(fileURLWithPath: controller.statePathForSession(session.id)))
        controller.applyArchivedThreadOverlay()
        let settled = controller.sessions[session.id]!
        check(settled.state == .done && settled.mainState == .done, "archive settles active main and display state")
        check(controller.completionTimestamp(for: settled) == 0, "archive cleanup never authorizes sound")
        try FileManager.default.removeItem(at: metadataURL)
        controller.refreshThreadMetadata()
        check(!controller.isArchivedThread(session) && controller.sessionName(for: session) == "Desktop title",
              "missing metadata falls back to payload")
        controller.sessions = [session.id: session]
        controller.claudeMissingSince = [:]
        controller.refreshClaudeSessionMetadata(now: 1000)
        var resting = session
        resting.state = .done; resting.mainState = .done; resting.effectiveState = .done
        check(!controller.isDisappearedClaudeSession(resting, now: 1600), "missing metadata retains resting session through ten minutes")
        check(controller.isDisappearedClaudeSession(resting, now: 1600.1), "continuous missing metadata hides a resting session after ten minutes")
        check(!controller.isDisappearedClaudeSession(session, now: 5000), "running session is never hidden by metadata absence")
        var attention = session; attention.effectiveState = .permission
        check(!controller.isDisappearedClaudeSession(attention, now: 5000), "attention request survives missing metadata")
        check(FileManager.default.fileExists(atPath: controller.statePathForSession(session.id)), "missing metadata does not delete recoverable state")
        let metadataRootURL = metadataURL.deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let offlineURL = metadataRootURL.appendingPathExtension("offline")
        try FileManager.default.moveItem(at: metadataRootURL, to: offlineURL)
        try Data("not a readable directory".utf8).write(to: metadataRootURL)
        controller.refreshClaudeSessionMetadata(now: 2000)
        check(!controller.isDisappearedClaudeSession(resting, now: 99999) && controller.sessions[session.id] != nil,
              "unreadable directory never removes or hides a session")
        try FileManager.default.removeItem(at: metadataRootURL)
        try FileManager.default.moveItem(at: offlineURL, to: metadataRootURL)
        controller.refreshClaudeSessionMetadata(now: 3000)
        check(!controller.isDisappearedClaudeSession(resting, now: 3500), "unreadable interval resets continuous missing observation")
        try metadata("Fork host title", false, "parent-cli-session")
        let wrongHost = "local_22222222-2222-4222-8222-222222222222"
        let wrongURL = metadataURL.deletingLastPathComponent().appendingPathComponent(wrongHost + ".json")
        try JSONSerialization.data(withJSONObject: ["sessionId": wrongHost, "cliSessionId": session.cliSessionId,
            "title": "Wrong parent title", "lastActivityAt": 99999]).write(to: wrongURL)
        controller.refreshThreadMetadata()
        check(controller.sessionName(for: session) == "Fork host title", "fork host identity wins over conflicting CLI match")
        check(controller.claudeMissingSince[session.id] == nil && !controller.isDisappearedClaudeSession(resting, now: 99999),
              "metadata reappearance clears missing observation and restores visibility")
        let fallback = controller.claudeMetadataStore.snapshot(for: [ClaudeSessionReference(id: "legacy", hostSessionId: "", cliSessionId: session.cliSessionId)])
        check(fallback.metadata["legacy"]?.title == "Wrong parent title", "CLI identity remains a fallback")
        try metadata("Archived fork", true, "parent-cli-session")
        check(controller.isArchivedThread(session), "fork archive uses host identity")
        try metadata("Fork completion", false, "parent-cli-session")
        var completed = resting
        completed.completionState = "completed"; completed.completedAt = Date().timeIntervalSince1970
        completed.notificationTurnId = "delete-race"
        controller.sessions[session.id] = completed
        controller.completionNotices.unread[session.id] = UnreadCompletion(turnId: "prior-completion", completedAt: completed.completedAt)
        controller.completionNotices.banner = CompletionNoticeBanner(sessionId: session.id, provider: "claude", name: "Deleted", expiresAt: completed.completedAt + 8, additionalCount: 0)
        let existingBanner = controller.completionNotices.banner
        let deletedURL = metadataURL.deletingLastPathComponent().appendingPathComponent("deleted_" + "${host}".dropFirst(6))
        try FileManager.default.moveItem(at: metadataURL, to: deletedURL)
        controller.playedSounds = []
        controller.playCompletionSoundIfNeeded()
        check(controller.isDeletedThread(completed) && !controller.isDisplayableSession(completed), "deleted filename hides fork session by host UUID")
        check(controller.sessions[session.id] == nil && !FileManager.default.fileExists(atPath: controller.statePathForSession(session.id)),
              "deleted marker removes corresponding state file and in-memory session")
        check(controller.playedSounds.isEmpty && controller.completionNotices.unread[session.id] == nil && controller.completionNotices.banner == nil,
              "deletion is silent and removes unread and existing banner")
        check(controller.completionUnreadStore.load()[session.id] == nil, "deleted unread record is removed from persistence")
        NSWorkspace.shared.opened = []; controller.openSession(completed)
        check(NSWorkspace.shared.opened.isEmpty, "stale menu click cannot reopen deleted host")

        let migrationHost = "local_33333333-3333-4333-8333-333333333333"
        let canonical = "claude-" + migrationHost
        let oldId = "claude-old-cli", newId = "claude-new-cli"
        let observedAt = Date().timeIntervalSince1970 - 10
        let hostMetadata = metadataURL.deletingLastPathComponent().appendingPathComponent(migrationHost + ".json")
        try JSONSerialization.data(withJSONObject: ["sessionId": migrationHost, "cliSessionId": "new-cli", "title": "Migrated", "isArchived": false]).write(to: hostMetadata)
        func legacyRecord(_ cli: String, state: String, ts: Double) -> [String: Any] {
            var value = object
            value.removeValue(forKey: "cliSessionId")
            value["sessionId"] = cli; value["hostSessionId"] = migrationHost
            value["state"] = state; value["ts"] = ts; value["transcript"] = ""
            value["taskRecord"] = ["state": state == "done" ? "completed" : "running", "turnId": "same-prompt",
                "startedAt": observedAt - 10, "completedAt": state == "done" ? observedAt + 1 : 0]
            value["statusFacts"] = ["main": ["state": state, "turnId": "same-prompt", "startedAt": observedAt - 10],
                "subagents": [:], "pendingUserInputs": [:]] as [String: Any]
            return value
        }
        func writeState(_ value: [String: Any], id: String, to target: NativeController) throws {
            try FileManager.default.createDirectory(atPath: target.stateDir, withIntermediateDirectories: true)
            try JSONSerialization.data(withJSONObject: value).write(to: URL(fileURLWithPath: target.statePathForSession(id)))
        }
        for scenario in ["active", "both-done-observed", "both-done-fresh", "locked"] {
            let target = NativeController()
            target.stateDir = ${JSON.stringify(dir)} + "/migration-" + scenario + "/state.d"
            let old = legacyRecord("old-cli", state: "done", ts: observedAt + 2)
            let fresh = legacyRecord("new-cli", state: ["active", "locked"].contains(scenario) ? "tool" : "done", ts: observedAt + 3)
            try writeState(old, id: oldId, to: target); try writeState(fresh, id: newId, to: target)
            if scenario != "both-done-fresh" {
                target.completionNotices.unread[oldId] = UnreadCompletion(turnId: "same-prompt", completedAt: observedAt + 1)
            }
            if scenario == "both-done-observed" {
                target.completionNotices.unread[newId] = UnreadCompletion(turnId: "same-prompt", completedAt: observedAt + 1)
                target.completionNotices.banner = CompletionNoticeBanner(sessionId: oldId, provider: "claude", name: "Already noticed",
                    expiresAt: observedAt + 16, additionalCount: 2)
                _ = target.completionSoundObserver.consume([oldId: SessionNotificationSnapshot(state: "done", timestamp: observedAt + 2,
                    turnId: "same-prompt", completedAt: observedAt + 1)], observationStartedAt: observedAt)
            }
            target.completionUnreadStore.save(target.completionNotices.unread)
            let lockURL = URL(fileURLWithPath: target.statePathForSession(canonical) + ".lock")
            if scenario == "locked" {
                try Data(String(ProcessInfo.processInfo.processIdentifier).utf8).write(to: lockURL)
                _ = target.reloadSessions()
                check(target.sessions.count == 1 && target.sessions[newId]?.state == .tool &&
                      FileManager.default.fileExists(atPath: target.statePathForSession(oldId)), "busy migration lock keeps one latest row without deleting source files")
                try FileManager.default.removeItem(at: lockURL)
            }
            _ = target.reloadSessions(); target.updateCompletionNotices()
            check(target.sessions.count == 1 && target.sessions[canonical]?.sessionId == migrationHost &&
                  target.sessions[canonical]?.cliSessionId == "new-cli" && target.sessions[canonical]?.ts == observedAt + 3,
                  scenario + " selects latest state and uses stable host identity")
            check(!FileManager.default.fileExists(atPath: target.statePathForSession(oldId)) &&
                  !FileManager.default.fileExists(atPath: target.statePathForSession(newId)), scenario + " removes both legacy CLI files")
            check(target.sessions[canonical].map { target.isDisplayableSession($0) } == true, scenario + " retains one visible host session")
            if ["active", "locked"].contains(scenario) {
                check(target.playedSounds.isEmpty && target.completionNotices.unread.isEmpty && target.completionNotices.banner == nil,
                      scenario + " discarded old done is silent and new running turn clears unread")
            } else if scenario == "both-done-observed" {
                check(target.playedSounds.isEmpty && target.completionNotices.unread.count == 1 &&
                      target.completionNotices.unread[canonical]?.completedAt == observedAt + 1 &&
                      target.completionNotices.banner?.sessionId == canonical && target.completionNotices.banner?.expiresAt == observedAt + 16 &&
                      target.completionNotices.banner?.additionalCount == 0, "migration preserves unread, banner lifetime and consumed completion identity without phantom queue count")
            } else {
                check(target.playedSounds == ["Glass"] && target.completionNotices.unread.count == 1 &&
                      target.completionNotices.banner?.sessionId == canonical && target.completionNotices.banner?.additionalCount == 0,
                      "two fresh done files authorize exactly one completion for the winner")
            }
            let canonicalURL = URL(fileURLWithPath: target.statePathForSession(canonical))
            let bytes = try Data(contentsOf: canonicalURL)
            let sounds = target.playedSounds
            _ = target.reloadSessions(); target.updateCompletionNotices()
            check(try Data(contentsOf: canonicalURL) == bytes && target.playedSounds == sounds,
                  scenario + " repeated loading is idempotent and never replays completion")
            if scenario.hasPrefix("both-done") {
                let unreadRestart = NativeController(); unreadRestart.stateDir = target.stateDir
                unreadRestart.notificationObservationStartedAt = Date().timeIntervalSince1970
                unreadRestart.completionNotices.unread = unreadRestart.completionUnreadStore.load()
                _ = unreadRestart.reloadSessions(); unreadRestart.updateCompletionNotices()
                check(unreadRestart.completionNotices.unread.count == 1 && unreadRestart.completionNotices.unread[canonical] != nil &&
                      unreadRestart.playedSounds.isEmpty && unreadRestart.completionNotices.banner == nil,
                      scenario + " unread survives restart under host key without a new completion")
            }
            target.markCompletionRead(canonical)
            check(target.completionNotices.unread.isEmpty && target.completionUnreadStore.load().isEmpty,
                  scenario + " clicking canonical row clears persisted unread")
            try writeState(old, id: oldId, to: target)
            _ = target.reloadSessions(); target.updateCompletionNotices()
            check(target.playedSounds == sounds && target.completionNotices.unread.isEmpty && target.completionNotices.banner == nil,
                  scenario + " old file reappearance cannot resurrect a read completion")
            NSWorkspace.shared.opened = []; target.openSession(target.sessions[canonical]!)
            check(NSWorkspace.shared.opened == ["claude://claude.ai/epitaxy/" + migrationHost], scenario + " canonical row opens same desktop host")
            let restarted = NativeController(); restarted.stateDir = target.stateDir
            restarted.notificationObservationStartedAt = Date().timeIntervalSince1970
            restarted.completionNotices.unread = restarted.completionUnreadStore.load()
            _ = restarted.reloadSessions(); restarted.updateCompletionNotices()
            check(restarted.sessions[canonical] != nil && restarted.playedSounds.isEmpty && restarted.completionNotices.unread.isEmpty,
                  scenario + " restart preserves read state and stable row identity")
        }
        let independent = NativeController()
        independent.stateDir = ${JSON.stringify(dir)} + "/independent-identities/state.d"
        var untouched: [String: Data] = [:]
        for id in ["claude-one-cli", "claude-two-cli", "codex-keep"] {
            var value = legacyRecord(id, state: "idle", ts: observedAt + 3)
            value["hostSessionId"] = id == "codex-keep" ? migrationHost : ""
            if id == "codex-keep" { value["provider"] = "codex" }
            try writeState(value, id: id, to: independent)
            untouched[id] = try Data(contentsOf: URL(fileURLWithPath: independent.statePathForSession(id)))
        }
        var separate = legacyRecord("separate-cli", state: "idle", ts: observedAt + 3)
        let separateHost = "local_44444444-4444-4444-8444-444444444444"
        separate["hostSessionId"] = separateHost
        try writeState(separate, id: "claude-separate-cli", to: independent)
        _ = independent.reloadSessions()
        check(independent.sessions.count == 4 && independent.sessions["claude-one-cli"] != nil && independent.sessions["claude-two-cli"] != nil &&
              independent.sessions["claude-" + separateHost] != nil, "missing host, separate host and Codex keep independent identities")
        check(try untouched.allSatisfy { id, bytes in try Data(contentsOf: URL(fileURLWithPath: independent.statePathForSession(id))) == bytes },
              "migration preserves no-host Claude and Codex files byte-for-byte")
        check(SessionStateRules.shouldKeepRunning(codexRunning: false, claudeRunning: true, hasLiveSession: false), "Claude app prevents auto exit")
        check(SessionStateRules.shouldKeepRunning(codexRunning: false, claudeRunning: false, hasLiveSession: true), "active Claude session prevents auto exit")
        check(!SessionStateRules.shouldKeepRunning(codexRunning: false, claudeRunning: false, hasLiveSession: false), "no host or session permits auto exit")
        check(SessionStateRules.isClaudeDesktopApplication(bundleIdentifier: "com.anthropic.claudefordesktop"), "Claude bundle matches")
        check(!SessionStateRules.isClaudeDesktopApplication(bundleIdentifier: "com.openai.codex"), "Codex bundle cannot match Claude")
        check(SessionStateRules.shouldHideSession(effectiveState: "idle", lastActivityAt: 100, now: 500, visibilityAfter: 300), "idle hiding uses shared rules")
        let report: [String: Any] = ["results": results]
        try JSONSerialization.data(withJSONObject: report, options: [.prettyPrinted, .sortedKeys])
            .write(to: URL(fileURLWithPath: ${JSON.stringify(path.join(dir, "native.json"))}))
        if results.contains(where: { $0["passed"] as? Bool == false }) { exit(1) }
    }
}
extension CompletionSoundObserver {
    func consumingForHistory(_ snapshot: SessionNotificationSnapshot, id: String, after: Double) -> Bool {
        var observer = self
        return observer.consume([id: snapshot], observationStartedAt: after)
    }
}
`;
  const sourcePath = path.join(dir, "Replay.swift");
  fs.writeFileSync(sourcePath, source);
  const sources = ["SessionStateRules", "SessionVisibilityRules", "TranscriptStateRules", "TaskTimingStore",
    "NotificationSoundRules", "ClaudeSessionMetadataStore", "ClaudeSessionMetadataRules", "ThreadMetadataStore", "SessionMenuRules", "StatusBarTitleRules", "CompletionNoticeRules", "CompletionUnreadStore", "ClaudeSessionIdentityRules", "ClaudeSessionStateMigrator"].map(name => path.join(root, "Sources", name + ".swift"));
  run("/usr/bin/swiftc", [...sources, sourcePath, "-o", path.join(dir, "native-replay")]);
  const native = cp.spawnSync(path.join(dir, "native-replay"), [], { env, encoding: "utf8", timeout: 30000 });
  if (fs.existsSync(path.join(dir, "native.json"))) report.native = JSON.parse(fs.readFileSync(path.join(dir, "native.json"))).results;
  assert.equal(native.status, 0, native.stderr || JSON.stringify(report.native?.filter(item => !item.passed)));
  assert.ok(report.native.length > 100);
});
check("uninstall removes only project hooks and remains idempotent", () => {
  run(process.execPath, ["scripts/uninstall-agent-statusbar.js"]);
  assert.deepEqual(JSON.parse(fs.readFileSync(claudePath)), removeOwnHooks(originalClaude));
  assert.deepEqual(JSON.parse(fs.readFileSync(codexPath)), originalCodex);
  const before = fs.readFileSync(claudePath);
  run(process.execPath, ["scripts/uninstall-agent-statusbar.js"]);
  assert.deepEqual(fs.readFileSync(claudePath), before);
});
report.passed = results.every(item => item.passed);
json(path.join(dir, "report.json"), report);
json(path.join(output, "latest.json"), report);
console.log(`Report: ${path.join(dir, "report.json")}`);
if (!report.passed) process.exitCode = 1;
