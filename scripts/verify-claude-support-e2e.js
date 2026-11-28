#!/usr/bin/env node
const assert = require("assert/strict");
const cp = require("child_process");
const fs = require("fs");
const path = require("path");
const { CLAUDE_EVENT_SPECS, removeOwnHooks } = require("./lib/hook-manager");

// 失败方式在实现前记录于 docs/claude-support-validation.md。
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
function state(id) {
  return JSON.parse(fs.readFileSync(path.join(env.AGENT_STATUSBAR_DIR, "state.d", `claude-${id}.json`)));
}
check("concurrent Claude tool hooks retain all calls and retire them individually", () => {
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
  path.join(env.AGENT_STATUSBAR_DIR, "state.d", "claude-concurrent-tools.json")]);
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
  installedHook("UserPromptSubmit", { session_id: "completion-replay", prompt_id: "replayed-prompt" });
  installedHook("Stop", { session_id: "completion-replay" });
  const completed = state("completion-replay");
  assert.equal(completed.taskRecord.state, "completed");
  const originalTime = completed.taskRecord.completedAt - 60;
  completed.taskRecord.completedAt = originalTime;
  json(path.join(env.AGENT_STATUSBAR_DIR, "state.d", "claude-completion-replay.json"), completed);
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
    "effectiveState(\n", "clearInterruptedClaudeTools(_", "transcriptTerminalState(\n", "transcriptTail(ofFileAt", "presentationStartedAt(for"];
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
    let completionUnreadStore = CompletionUnreadStore(path: ${JSON.stringify(path.join(dir, "unread-completions.json"))})
    var completionSoundObserver = CompletionSoundObserver()
    let notificationObservationStartedAt = Date().timeIntervalSince1970 - 600
    var playNotificationSounds = true
    var playedSounds: [String] = []
    func playSystemSound(named name: String) { playedSounds.append(name) }
    let claudeMetadataStore = ClaudeSessionMetadataStore(rootPath: ${JSON.stringify(metadataRoot)})
    let threadMetadataStore = ThreadMetadataStore(sqlitePath: ${JSON.stringify(path.join(dir, "missing.sqlite"))})
    let taskTimingStore = TaskTimingStore()
    var fileMTimes: [String: Date] = [:]
    var indexedSessionIds: Set<String> = []
    var deletedSessionIds: Set<String> = ["desktop-test"]
    let stateDir = ${JSON.stringify(path.join(env.AGENT_STATUSBAR_DIR, "state.d"))}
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
        let object = firstPrompt["claude-desktop-test"]!
        let session = NativeController.Session(json: object, id: "claude-desktop-test")
        controller.sessions[session.id] = session
        let metadataURL = URL(fileURLWithPath: ${JSON.stringify(path.join(metadataRoot, "account", "org", host + ".json"))})
        try FileManager.default.createDirectory(at: metadataURL.deletingLastPathComponent(), withIntermediateDirectories: true)
        func metadata(_ title: Any, _ archived: Bool, _ cliId: String? = nil) throws {
            try JSONSerialization.data(withJSONObject: ["sessionId": "${host}", "cliSessionId": cliId ?? session.sessionId,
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
        try JSONSerialization.data(withJSONObject: ["sessionId": wrongHost, "cliSessionId": session.sessionId,
            "title": "Wrong parent title", "lastActivityAt": 99999]).write(to: wrongURL)
        controller.refreshThreadMetadata()
        check(controller.sessionName(for: session) == "Fork host title", "fork host identity wins over conflicting CLI match")
        check(controller.claudeMissingSince[session.id] == nil && !controller.isDisappearedClaudeSession(resting, now: 99999),
              "metadata reappearance clears missing observation and restores visibility")
        let fallback = controller.claudeMetadataStore.snapshot(for: [ClaudeSessionReference(id: "legacy", hostSessionId: "", cliSessionId: session.sessionId)])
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
        check(controller.playedSounds.isEmpty && controller.completionNotices.unread[session.id] == nil && controller.completionNotices.banner == existingBanner,
              "deletion is silent and clears unread without cutting short an existing banner")
        check(controller.completionUnreadStore.load()[session.id] == nil, "deleted unread record is removed from persistence")
        NSWorkspace.shared.opened = []; controller.openSession(completed)
        check(NSWorkspace.shared.opened.isEmpty, "stale menu click cannot reopen deleted host")
        check(SessionStateRules.shouldKeepRunning(codexRunning: false, claudeRunning: true, hasLiveSession: false), "Claude app prevents auto exit")
        check(SessionStateRules.shouldKeepRunning(codexRunning: false, claudeRunning: false, hasLiveSession: true), "active Claude session prevents auto exit")
        check(!SessionStateRules.shouldKeepRunning(codexRunning: false, claudeRunning: false, hasLiveSession: false), "no host or session permits auto exit")
        check(SessionStateRules.isClaudeDesktopApplication(bundleIdentifier: "com.anthropic.claudefordesktop"), "Claude bundle matches")
        check(!SessionStateRules.isClaudeDesktopApplication(bundleIdentifier: "com.openai.codex"), "Codex bundle cannot match Claude")
        check(SessionStateRules.shouldHideSession(effectiveState: "idle", ts: 100, now: 500, visibilityAfter: 300), "idle hiding uses shared rules")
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
    "NotificationSoundRules", "ClaudeSessionMetadataStore", "ClaudeSessionMetadataRules", "ThreadMetadataStore", "SessionMenuRules", "CompletionNoticeRules", "CompletionUnreadStore"].map(name => path.join(root, "Sources", name + ".swift"));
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
