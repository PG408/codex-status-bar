#!/usr/bin/env node
const assert = require("assert/strict");
const cp = require("child_process");
const fs = require("fs");
const path = require("path");
// 失败方式：提示饥饿或重复排队、权限解除不续接、抢占延长到期、到期自动轮换、
// 外部已读/归档/删除残留、跳转未清读、快捷键误开菜单或抢占失败崩溃、偏好污染真实 HOME。
// 点击风险：跳到主会话而非最新完成、未清未读/提示、到期或右键/Option 仍被拦截。
// 派发风险：静音后仍入未读/队列、来源跨轮残留、旧 originator 污染新 Prompt、
// 子代理覆盖主轮来源、生命周期丢标记、Claude 环境误改 provider、权限/输入被一并屏蔽。
// Desktop 进程继承 Claude 环境误抑制完成；App 清理遗漏前缀或误删自身配置。
// Never 风险：哨兵误当默认值、小时清理丢队列、重启丢提示、明确出队不推进、切换时长未立即生效。
// 后台风险：Bash/Agent/Monitor 漏识别、非终止通知提前收尾、Stop 误发提醒、兜底重复提醒。
// 全部存储显式指向临时目录，回放生产写入器、规则和绘制方法。
const root = path.resolve(__dirname, "..");
const saveScreenshots = !process.argv.includes("--no-screenshots");
const output = path.join(root, ".tmp", "completion-notices-e2e");
fs.mkdirSync(output, { recursive: true });
const dir = fs.mkdtempSync(path.join(output, "run-"));
const home = path.join(dir, "home");
const env = { ...process.env, HOME: home, CFFIXED_USER_HOME: home,
  AGENT_STATUSBAR_DIR: path.join(home, ".agent-status-bar"),
  AGENT_STATUSBAR_STATE_DIR: path.join(home, ".agent-status-bar", "state.d"),
  AGENT_STATUSBAR_DISABLE_AUTO_LAUNCH: "1", AGENT_STATUSBAR_DISABLE_SELF_REPAIR: "1",
  CODEX_SESSION_INDEX_PATH: path.join(home, ".codex", "session_index.jsonl") };
fs.mkdirSync(path.dirname(env.CODEX_SESSION_INDEX_PATH), { recursive: true });
const ids = ["codex", "claude", "cli", "interrupted", "failed", "cleanup"];
delete env.CLAUDECODE;
fs.writeFileSync(env.CODEX_SESSION_INDEX_PATH, [...ids, "dispatch-thread", "originator-fallback", "desktop-inherited-env"].map(id => JSON.stringify({ id })).join("\n"));
function run(command, args, options = {}) {
  const value = cp.spawnSync(command, args, { cwd: root, env, encoding: "utf8", timeout: 120000, ...options });
  assert.equal(value.status, 0, value.stdout + value.stderr);
  return value.stdout;
}
const now = Date.now() / 1000;
const states = {};
for (const id of ids) {
  const claude = ["claude", "failed", "cleanup"].includes(id);
  const host = "local_11111111-1111-4111-8111-111111111111";
  if (claude) {
    const metadata = path.join(home, "Library/Application Support/Claude/claude-code-sessions/account/org", host + ".json");
    fs.mkdirSync(path.dirname(metadata), { recursive: true });
    fs.writeFileSync(metadata, JSON.stringify({ sessionId: host, cliSessionId: id }));
  }
  const transcript = path.join(dir, id + ".jsonl");
  const payload = { session_id: id, turn_id: "turn-1", prompt_id: "turn-1", transcript_path: transcript,
    session_title: id + " a very long title 这是一个需要截断的完成会话名称", entrypoint: id === "cli" ? "cli" : "codex-desktop" };
  function hook(event) {
    run(process.execPath, ["scripts/" + (event === "SessionEnd" ? "agent-lifecycle-writer.js" : "agent-status-writer.js"), event,
      ...(claude ? ["--provider", "claude"] : [])], { input: JSON.stringify(payload), env: { ...env,
      CLAUDE_CODE_ENTRYPOINT: "claude-desktop", CLAUDE_CODE_HOST_SESSION_ID: "local_11111111-1111-4111-8111-111111111111" } });
  }
  if (!claude) fs.writeFileSync(transcript, JSON.stringify({ timestamp: new Date(now * 1000).toISOString(),
    type: "event_msg", payload: { type: "task_started", turn_id: "turn-1", started_at: now - 1 } }) + "\n");
  hook("UserPromptSubmit");
  if (!claude) fs.appendFileSync(transcript, JSON.stringify({ timestamp: new Date().toISOString(), type: "event_msg",
    payload: { type: id === "interrupted" ? "turn_aborted" : "task_complete", turn_id: "turn-1", completed_at: Date.now() / 1000 } }) + "\n");
  hook(id === "failed" ? "StopFailure" : id === "cleanup" ? "SessionEnd" : "Stop");
  states[id] = JSON.parse(fs.readFileSync(path.join(env.AGENT_STATUSBAR_DIR, "state.d", claude ? "claude-" + host + ".json" : id + ".json")));
}
// 同一个 Codex 线程先由 Claude 派发，再从桌面继续；历史 originator 故意不变。
function dispatchReplay(id, originator, processCommand = "") {
  const transcript = path.join(dir, id + ".jsonl");
  const statePath = path.join(env.AGENT_STATUSBAR_DIR, "state.d", id + ".json");
  const processFixture = processCommand ? path.join(dir, id + "-process.cjs") : "";
  if (processFixture) fs.writeFileSync(processFixture, `
    const cp = require("child_process"), original = cp.execFileSync;
    cp.execFileSync = function(command, args, options) {
      if (command === "/bin/ps" && args[0] === "-p" && args[2] === "-o" && args[3] === "command=") return ${JSON.stringify(processCommand)};
      return original.call(this, command, args, options);
    };
  `);
  fs.writeFileSync(transcript, JSON.stringify({ type: "session_meta", payload: { id, originator, source: "cli" } }) + "\n");
  return {
    event(type, turn) {
      fs.appendFileSync(transcript, JSON.stringify({ timestamp: new Date().toISOString(), type: "event_msg",
        payload: { type, turn_id: turn, started_at: now - 1, completed_at: Date.now() / 1000 } }) + "\n");
    },
    hook(name, turn, dispatched = false, extra = {}) {
      const hookEnv = { ...env, CLAUDE_CODE_ENTRYPOINT: "claude-desktop", CLAUDE_CODE_HOST_SESSION_ID: "local_inherited_codex_host" };
      if (dispatched) hookEnv.CLAUDECODE = "1";
      if (processFixture) {
        delete hookEnv.AGENT_STATUSBAR_ENTRYPOINT;
        delete hookEnv.CODEX_STATUSBAR_ENTRYPOINT;
        delete hookEnv.CODEX_ENTRYPOINT;
      }
      run(process.execPath, [...(processFixture ? ["--require", processFixture] : []),
        "scripts/" + (["SessionStart", "SessionEnd"].includes(name) ? "agent-lifecycle-writer.js" : "agent-status-writer.js"), name], {
        env: hookEnv, input: JSON.stringify({ session_id: id, turn_id: turn, transcript_path: transcript,
          cwd: dir, entrypoint: processFixture ? undefined : "codex-desktop", ...extra }),
      });
    },
    capture(name) { states[name] = JSON.parse(fs.readFileSync(statePath)); },
  };
}
const dispatched = dispatchReplay("dispatch-thread", "Claude Code");
dispatched.event("task_started", "dispatch-1");
dispatched.hook("UserPromptSubmit", "dispatch-1", true);
dispatched.hook("PreToolUse", "dispatch-1", true, { tool_name: "Bash", tool_use_id: "tool" });
dispatched.capture("dispatch-running");
dispatched.hook("PermissionRequest", "dispatch-1", true, { tool_name: "Bash", tool_use_id: "tool" });
dispatched.capture("dispatch-permission");
dispatched.hook("PostToolUse", "dispatch-1", true, { tool_name: "Bash", tool_use_id: "tool" });
dispatched.hook("PreToolUse", "dispatch-1", true, { tool_name: "request_user_input", tool_use_id: "question" });
dispatched.capture("dispatch-input");
dispatched.hook("PostToolUse", "dispatch-1", true, { tool_name: "request_user_input", tool_use_id: "question" });
dispatched.hook("PreCompact", "dispatch-1", true);
dispatched.hook("SessionStart", "dispatch-1", false, { source: "compact" });
dispatched.capture("dispatch-compacted");
dispatched.event("task_complete", "dispatch-1");
dispatched.hook("Stop", "dispatch-1");
dispatched.capture("dispatch-done");
dispatched.hook("SessionEnd", "dispatch-1");
dispatched.capture("dispatch-cleanup");
dispatched.hook("SessionStart", "");
dispatched.event("task_started", "desktop-2");
dispatched.hook("UserPromptSubmit", "desktop-2");
// 子代理继承 Claude 环境也不能改写主轮次的正常来源。
dispatched.hook("UserPromptSubmit", "child-turn", true, { agent_id: "child", agent_type: "explorer" });
dispatched.event("task_complete", "desktop-2");
dispatched.hook("Stop", "desktop-2");
dispatched.capture("dispatch-next");
const fallback = dispatchReplay("originator-fallback", "Claude Code");
fallback.event("task_started", "legacy-turn");
fallback.hook("SessionStart", "legacy-turn", false, { source: "compact" });
fallback.event("task_complete", "legacy-turn");
fallback.hook("Stop", "legacy-turn");
fallback.capture("dispatch-fallback");
// 首次观察线程、只有 Prompt 和 originator 时，同样可以兜底识别。
fs.rmSync(path.join(env.AGENT_STATUSBAR_DIR, "state.d", "originator-fallback.json"));
fallback.event("task_started", "first-prompt");
fallback.hook("UserPromptSubmit", "first-prompt");
fallback.event("task_complete", "first-prompt");
fallback.hook("Stop", "first-prompt");
fallback.capture("dispatch-fallback-prompt");
// 模拟 ps 返回真实 Desktop app-server 命令；不靠 payload 声称是 Desktop。
const desktop = dispatchReplay("desktop-inherited-env", "Codex Desktop",
  "/Applications/ChatGPT.app/Contents/Resources/codex-cli/aarch64-apple-darwin/codex app-server");
desktop.event("task_started", "desktop-env-1");
desktop.hook("UserPromptSubmit", "desktop-env-1", true);
desktop.event("task_complete", "desktop-env-1");
desktop.hook("Stop", "desktop-env-1", true);
desktop.capture("desktop-env-done");
// 第二轮由生命周期恢复，单独覆盖 lifecycle writer 新建轮次来源的路径。
desktop.event("task_started", "desktop-env-2");
desktop.hook("SessionStart", "desktop-env-2", true, { source: "compact" });
desktop.capture("desktop-env-lifecycle-running");
desktop.event("task_complete", "desktop-env-2");
desktop.hook("Stop", "desktop-env-2", true);
desktop.hook("SessionEnd", "desktop-env-2", true);
desktop.capture("desktop-env-lifecycle-done");
assert.ok(!fs.existsSync(path.join(env.AGENT_STATUSBAR_DIR, "state.d", "claude-local_inherited_codex_host.json")));
const backgroundFixture = JSON.parse(fs.readFileSync(path.join(root, "fixtures/hook-events/claude-background-tasks.json")));
const backgroundHost = backgroundFixture.env.CLAUDE_CODE_HOST_SESSION_ID;
const backgroundTranscript = path.join(dir, "background-demo.jsonl");
const backgroundMetadata = path.join(home, "Library/Application Support/Claude/claude-code-sessions/account/org", backgroundHost + ".json");
fs.writeFileSync(backgroundMetadata, JSON.stringify({ sessionId: backgroundHost, cliSessionId: "background-demo" }));
for (const step of backgroundFixture.steps) {
  if (step.transcriptAppend?.length) fs.appendFileSync(backgroundTranscript, step.transcriptAppend.map(value => JSON.stringify(value)).join("\n") + "\n");
  run(process.execPath, ["scripts/" + (["SessionStart", "SessionEnd"].includes(step.event) ? "agent-lifecycle-writer.js" : "agent-status-writer.js"), step.event, "--provider", "claude"], {
    env: { ...env, ...backgroundFixture.env, CLAUDE_CODE_ENTRYPOINT: "claude-desktop" },
    input: JSON.stringify({ ...step.payload, transcript_path: backgroundTranscript }),
  });
  if (step.capture) states[step.capture] = JSON.parse(fs.readFileSync(path.join(env.AGENT_STATUSBAR_STATE_DIR, "claude-" + backgroundHost + ".json")));
}
fs.writeFileSync(path.join(dir, "states.json"), JSON.stringify(states));
const db = path.join(home, ".codex", "state_5.sqlite");
run("sqlite3", [db, "pragma journal_mode=WAL; create table thread_read_receipts(thread_id text primary key,first_unread_turn integer,revision integer,last_published_turn integer); insert into thread_read_receipts values('codex',1,1,1),('cli',NULL,1,1);"]);
const metadata = path.join(home, "Library/Application Support/Claude/claude-code-sessions");
const metadataDir = path.join(metadata, "account", "org");
fs.mkdirSync(metadataDir, { recursive: true });
const appSource = fs.readFileSync(path.join(root, "Sources/main.swift"), "utf8");
const cleanupCall = appSource.indexOf("RuntimeEnvironment.clearInheritedAgentEnvironment()");
assert.ok(cleanupCall >= 0 && cleanupCall < appSource.indexOf("let app = NSApplication.shared"), "inherited environment is cleared before AppKit startup");
function block(signature) {
  const start = appSource.indexOf(signature); assert.ok(start >= 0, signature);
  let end = appSource.indexOf("{", start), depth = 1;
  while (depth && ++end < appSource.length) { if (appSource[end] === "{") depth++; if (appSource[end] === "}") depth--; }
  assert.equal(depth, 0); return appSource.slice(start, end + 1);
}
const methods = ["notificationSnapshots()", "completionTimestamp(for", "playCompletionSoundIfNeeded()", "completionNoticeSessions()",
  "updateCompletionNotices(", "settleClaudeBackground(", "markCompletionRead(_", "refreshThreadMetadata()", "sessionName(for", "surfaceTag(for",
  "transcriptTerminalState(\n", "transcriptTail(ofFileAt", "applyTitle()", "applyCompletionBanner(_", "updateButton(_", "applyAccessibility(to",
  "refreshClaudeSessionMetadata(", "isDisappearedClaudeSession(_", "removeDeletedSessions()", "removeDeadSession(_", "statePathForSession(_", "isDeletedThread(_",
  "statusTitleLayout(label:", "statusTitleFont()", "statusTitleAttributes()", "measuredTextWidth(_", "statusIcon(provider:", "statusIconForeground()",
  "render(state:", "playSoundIfNeeded(for", "activateSession(_", "handleCompletionNoticeClick(", "isArchivedThread(_", "performSessionShortcut()"];
const source = `
import AppKit
import SQLite3
import Carbon
final class UserDefaults {
    static let standard = UserDefaults()
    let path = ${JSON.stringify(path.join(dir, "preferences.plist"))}
    func values() -> [String: Any] {
        guard let data = FileManager.default.contents(atPath: path) else { return [:] }
        return (try? PropertyListSerialization.propertyList(from: data, format: nil)) as? [String: Any] ?? [:]
    }
    func object(forKey key: String) -> Any? { values()[key] }
    func bool(forKey key: String) -> Bool { values()[key] as? Bool ?? false }
    func double(forKey key: String) -> Double { (values()[key] as? NSNumber)?.doubleValue ?? 0 }
    func string(forKey key: String) -> String? { values()[key] as? String }
    func set(_ value: Any, forKey key: String) { var v = values(); v[key] = value; write(v) }
    func removeObject(forKey key: String) { var v = values(); v.removeValue(forKey: key); write(v) }
    func write(_ value: [String: Any]) { try! PropertyListSerialization.data(fromPropertyList: value, format: .binary, options: 0).write(to: URL(fileURLWithPath: path), options: .atomic) }
}
struct FrontmostApplication { let bundleIdentifier: String }
final class Workspace { var frontmostApplication: FrontmostApplication? }
enum NSWorkspace { static let shared = Workspace() }
final class RowPreviewCanvas: NSView {
    override func draw(_ rect: NSRect) { NSColor.windowBackgroundColor.setFill(); rect.fill() }
}
typealias NSStatusBarButton = NSButton
final class TestButton: NSButton {
    var menuOpens = 0
    override func performClick(_ sender: Any?) { menuOpens += 1 }
}
final class TestStatusItem { let button: TestButton? = TestButton(frame: NSRect(x: 0, y: 0, width: 24, height: 24)); var length: CGFloat = 24 }
final class TestIcons {
    func menuBarTemplateImage(provider: String) -> NSImage? { nil }
    func menuBarImage(provider: String) -> NSImage? { image(provider: provider) }
    func image(provider: String) -> NSImage? {
        NSImage(size: NSSize(width: 16, height: 16), flipped: false) { rect in
            (provider == "claude" ? NSColor.systemOrange : NSColor.systemGreen).setFill(); rect.fill(); return true
        }
    }
}
final class ReplayController: NSObject {
${block("    enum State:")}
${block("    struct Session {")}
${block("    struct StatusTitleLayout {")}
    var sessions: [String: Session] = [:]
    var completionNotices = CompletionNoticeState()
    var completionNoticeDuration = CompletionNoticeRules.bannerLifetime
    var durationSelectionNow: Double?
    var globalShortcut: GlobalShortcutDefinition? = GlobalShortcutRules.defaultShortcut
    var shortcutRegistered = true
    @objc func setSessionShortcut() {}
    var completionSoundObserver = CompletionSoundObserver()
    let notificationObservationStartedAt: Double = ${now - 10}
    let taskTimingStore = TaskTimingStore()
    let completionUnreadStore = CompletionUnreadStore(path: ${JSON.stringify(path.join(env.AGENT_STATUSBAR_DIR, "unread-completions.json"))})
    var codexReadThreadIds: Set<String> = []
    var claudeThreadMetadata: [String: ClaudeSessionMetadata] = [:]
    var claudeDeletedSessionIds: Set<String> = []
    var claudeMissingSince: [String: Double] = [:]
    var deletedSessionIds: Set<String> = []
    var fileMTimes: [String: Date] = [:]
    var transcriptStates: [String: (size: UInt64, modified: Date, state: TranscriptTerminalState)] = [:]
    var measuredTextWidths: [String: CGFloat] = [:]
    let stateDir = ${JSON.stringify(path.join(env.AGENT_STATUSBAR_DIR, "state.d"))}
    var threadMetadata: [String: ThreadMetadata] = [:]
    let threadMetadataStore = ThreadMetadataStore(sqlitePath: ${JSON.stringify(db)})
    let claudeMetadataStore = ClaudeSessionMetadataStore(rootPath: ${JSON.stringify(metadata)})
    let defaultThreadName = "Unknown"
    var playNotificationSounds = false
    var lastSoundState: State = .idle
    var sounds: [String] = []
    let statusItem = TestStatusItem()
    let statusMenu = NSMenu()
    var openedSessionIds: [String] = []
    func openSession(_ session: Session) { openedSessionIds.append(session.id) }
    let applicationIcons = TestIcons()
    let statusBitmapRenderer = StatusItemBitmapRenderer()
    var activeState: State = .done
    var activeProvider = "codex"
    var menuIsOpen = false
    var activeSessionId: String?
    var activeHasVisibleSession = false
    var showSessionName = false
    var defaultIconTone: SessionRowStatus.Tone { .none }
    var activeStartedAt: Double = 0
    var frameIndex = 0
    var showTimer = false
    var showStatusText = false
    var normalRendered = false
    let statusIconWidth: CGFloat = 18, statusIconLeftInset: CGFloat = 1, statusIconTextGap: CGFloat = 5,
        statusIconTimerGap: CGFloat = 2, statusTextTimerGap: CGFloat = 6, statusTimerSafetyPadding: CGFloat = 1, statusVerticalInset: CGFloat = 2
    func currentStatusTimer() -> String { "" }
    func synchronizeIconAnimation() {}
    func icon(for state: State, frame: Int) -> NSImage { NSImage(size: NSSize(width: 16, height: 16)) }
    func applyIconOnlyStatus(to button: NSStatusBarButton, toolTip: String) { normalRendered = true; statusItem.length = 24 }
    func isDisplayableSession(_ session: Session) -> Bool { true }
    func playSystemSound(named name: String) { sounds.append(name) }
    func refreshV2SubagentStates() {}
    func isSuppressedSession(_ session: Session) -> Bool { false }
    func isDesktopSession(_ session: Session) -> Bool { session.entrypoint != "cli" }
${methods.map(name => block("    func " + name)).join("\n")}
@objc ${block("func chooseCompletionNoticeDuration(_").replace("let now = Date().timeIntervalSince1970", "let now = durationSelectionNow ?? Date().timeIntervalSince1970")}
}
@main struct Replay {
 static func main() throws {
    let directory = ${JSON.stringify(dir)}
    let data = try JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: directory + "/states.json"))) as! [String: [String: Any]]
    var checks: [[String: Any]] = []
    func check(_ passed: Bool, _ name: String) { checks.append(["name": name, "passed": passed]); print((passed ? "PASS " : "FAIL ") + name) }
    let inherited = ["CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT", "CLAUDE_CODE_HOST_SESSION_ID", "CLAUDE_CODE_FUTURE_FLAG",
        "CODEX_COMPANION_SESSION_ID", "CODEX_COMPANION_FUTURE_FLAG"]
    for name in inherited { setenv(name, "inherited", 1) }
    setenv("AGENT_STATUSBAR_TEST_KEEP", "keep", 1)
    setenv("CODEX_STATUSBAR_TEST_KEEP", "legacy", 1)
    setenv("CODEX_SESSION_INDEX_PATH", ${JSON.stringify(env.CODEX_SESSION_INDEX_PATH)}, 1)
    RuntimeEnvironment.clearInheritedAgentEnvironment()
    check(inherited.allSatisfy { getenv($0) == nil }, "App startup clears inherited Claude Code and companion environment")
    check(getenv("AGENT_STATUSBAR_TEST_KEEP").map { String(cString: $0) } == "keep" &&
          getenv("CODEX_STATUSBAR_TEST_KEEP").map { String(cString: $0) } == "legacy" &&
          getenv("CODEX_SESSION_INDEX_PATH").map { String(cString: $0) } == ${JSON.stringify(env.CODEX_SESSION_INDEX_PATH)},
          "App startup preserves status bar overrides and Codex session index path")
    _ = NSApplication.shared
    func controller(_ ids: [String]) -> ReplayController {
        let result = ReplayController()
        for id in ids { result.sessions[id] = ReplayController.Session(json: data[id]!, id: id) }
        return result
    }
    let background = ReplayController(); background.playNotificationSounds = true
    for frame in ["claude-background", "claude-background-bash", "claude-background-payload"] {
        background.sessions["background"] = ReplayController.Session(json: data[frame]!, id: "background")
        background.playCompletionSoundIfNeeded(); background.updateCompletionNotices()
        let session = background.sessions["background"]!
        check(session.mainState == .background && session.completionState == "running" && session.completedAt == 0 &&
              session.startedAt > 0 && SessionMenuRules.status(state: "background").text == "Background" &&
              SessionMenuRules.status(state: "background").tone == .blue && background.sounds.isEmpty &&
              background.completionNotices.unread.isEmpty && background.completionNotices.banner == nil,
              "background work retains blue status and timer without sound unread or notice: " + frame)
    }
    background.sessions["background"] = ReplayController.Session(json: data["claude-background-done"]!, id: "background")
    background.playCompletionSoundIfNeeded(); background.playCompletionSoundIfNeeded()
    check(background.sounds == ["Glass"] && background.completionNotices.unread.count == 1 &&
          background.completionNotices.banner?.sessionId == "background", "final Claude Stop creates exactly one completion sound unread and notice")
    let backgroundFallback = ReplayController(); backgroundFallback.playNotificationSounds = true
    var fallbackSession = ReplayController.Session(json: data["claude-background-bash"]!, id: "background")
    let fallbackNow = Date().timeIntervalSince1970
    fallbackSession.lastActivityAt = fallbackNow - 300
    fallbackSession.transcript = directory + "/background-fallback.jsonl"
    let finishedTask: [String: Any] = ["type": "user", "timestamp": ISO8601DateFormatter().string(from: Date(timeIntervalSince1970: fallbackNow-121)),
        "message": ["content": "<task-notification><tool-use-id>bash-call</tool-use-id><status>completed</status></task-notification>"]]
    try JSONSerialization.data(withJSONObject: finishedTask).write(to: URL(fileURLWithPath: fallbackSession.transcript))
    backgroundFallback.settleClaudeBackground(&fallbackSession, now: fallbackNow)
    backgroundFallback.sessions["background"] = fallbackSession
    backgroundFallback.playCompletionSoundIfNeeded(); backgroundFallback.playCompletionSoundIfNeeded()
    check(fallbackSession.mainState == .done && backgroundFallback.sounds == ["Glass"] &&
          backgroundFallback.completionNotices.unread.count == 1 && backgroundFallback.completionNotices.banner?.sessionId == "background",
          "two-minute transcript fallback uses normal one-shot completion notifications")
    let dispatched = ReplayController()
    dispatched.playNotificationSounds = true
    let dispatchId = "dispatch-thread"
    func loadDispatch(_ frame: String) {
        dispatched.sessions[dispatchId] = ReplayController.Session(json: data[frame]!, id: dispatchId)
    }
    loadDispatch("dispatch-running")
    let runningDispatch = dispatched.sessions[dispatchId]!
    let runningTarget = data["dispatch-running"]!["focusTarget"] as? [String: Any]
    check(runningDispatch.suppressCompletion && runningDispatch.provider == "codex" && runningDispatch.sessionId == dispatchId &&
          runningDispatch.hostSessionId.isEmpty && (runningTarget?["url"] as? String) == "codex://threads/" + dispatchId,
          "Codex keeps its provider and identity despite inherited Claude desktop environment")
    check(runningDispatch.state == .tool && runningDispatch.taskStartedAt > 0 &&
          SessionMenuRules.status(state: runningDispatch.state.rawValue).tone == .blue,
          "Claude-dispatched Codex work retains running blue dot and task timer")
    loadDispatch("dispatch-permission")
    dispatched.render(state: .permission, startedAt: 0)
    dispatched.updateCompletionNotices()
    check(dispatched.sounds == ["Ping"] && CompletionNoticeRules.visibleBanner(dispatched.completionNotices, now: Date().timeIntervalSince1970)?.label.hasSuffix(" · Needs auth") == true,
          "dispatched permission still plays its immediate sound and shows attention notice")
    loadDispatch("dispatch-input")
    dispatched.updateCompletionNotices()
    check(CompletionNoticeRules.visibleBanner(dispatched.completionNotices, now: Date().timeIntervalSince1970)?.kind == "needs_input",
          "dispatched input request still produces attention notice")
    loadDispatch("dispatch-compacted")
    check(dispatched.sessions[dispatchId]!.suppressCompletion && dispatched.sessions[dispatchId]!.taskStartedAt == runningDispatch.taskStartedAt,
          "compaction lifecycle preserves dispatched turn and timer without inherited flag")
    dispatched.sounds = []
    loadDispatch("dispatch-done")
    dispatched.playCompletionSoundIfNeeded()
    dispatched.updateCompletionNotices()
    check(dispatched.sessions[dispatchId]!.state == .done && dispatched.notificationSnapshots()[dispatchId]!.completedAt > 0 &&
          dispatched.sounds.isEmpty && dispatched.completionNotices.unread.isEmpty && dispatched.completionNotices.banner == nil && dispatched.completionNotices.attention.isEmpty,
          "normal dispatched completion stays listed but has no sound unread green dot or completion queue")
    check(SessionMenuRules.status(state: "done", unread: dispatched.completionNotices.unread[dispatchId] != nil).tone == .none,
          "dispatched completed row has no green dot")
    loadDispatch("dispatch-cleanup")
    dispatched.playCompletionSoundIfNeeded()
    check(dispatched.sessions[dispatchId]!.suppressCompletion && dispatched.sounds.isEmpty,
          "SessionEnd retains dispatched evidence and cannot replay a completion")
    loadDispatch("dispatch-next")
    dispatched.playCompletionSoundIfNeeded()
    check(!dispatched.sessions[dispatchId]!.suppressCompletion && dispatched.sounds == ["Glass"] &&
          dispatched.completionNotices.unread[dispatchId]?.turnId == "desktop-2" && dispatched.completionNotices.banner?.sessionId == dispatchId,
          "same thread desktop Prompt restores completion sound unread and queue despite historical Claude Code originator and child environment")
    let originator = ReplayController()
    originator.playNotificationSounds = true
    originator.sessions["originator-fallback"] = ReplayController.Session(json: data["dispatch-fallback"]!, id: "originator-fallback")
    originator.playCompletionSoundIfNeeded()
    check(originator.sessions["originator-fallback"]!.suppressCompletion && originator.sounds.isEmpty && originator.completionNotices.unread.isEmpty && originator.completionNotices.banner == nil,
          "session_meta originator suppresses a recovered turn without CLAUDECODE or a captured Prompt")
    originator.sessions["originator-fallback"] = ReplayController.Session(json: data["dispatch-fallback-prompt"]!, id: "originator-fallback")
    originator.playCompletionSoundIfNeeded()
    check(originator.sessions["originator-fallback"]!.suppressCompletion && originator.sounds.isEmpty && originator.completionNotices.unread.isEmpty && originator.completionNotices.banner == nil,
          "originator also covers a first observed Prompt without environment evidence or prior turn history")
    let desktop = ReplayController()
    desktop.playNotificationSounds = true
    for (index, frame) in ["desktop-env-done", "desktop-env-lifecycle-done"].enumerated() {
        let id = "desktop-inherited-env", object = data[frame]!
        desktop.sessions[id] = ReplayController.Session(json: object, id: id)
        desktop.playCompletionSoundIfNeeded()
        check(object["entrypoint"] as? String == "codex-desktop" && object["entrypointSource"] as? String == "process" &&
              !desktop.sessions[id]!.suppressCompletion,
              "process-resolved Codex Desktop ignores inherited CLAUDECODE in " + frame)
        check(desktop.sounds == Array(repeating: "Glass", count: index+1) && desktop.completionNotices.unread[id] != nil &&
              desktop.completionNotices.banner?.sessionId == id && SessionMenuRules.status(state: "done", unread: true).tone == .green,
              "manual Desktop completion retains sound unread green dot and notice in " + frame)
    }
    let restoredDesktop = data["desktop-env-lifecycle-running"]!
    check(restoredDesktop["state"] as? String == "thinking" &&
          (restoredDesktop["turnDispatch"] as? [String: Any])?["dispatchedBy"] as? String == "",
          "Desktop compaction lifecycle restores a non-dispatched active turn despite inherited environment")
    let c = controller(["codex", "claude", "cli", "interrupted", "failed", "cleanup"])
    c.playCompletionSoundIfNeeded()
    check(Set(c.completionNotices.unread.keys) == Set(["codex", "claude", "cli"]), "real writers authorize only normal completion; interruption failure and cleanup stay read")
    check(c.sounds.isEmpty && c.completionNotices.banner != nil, "muted sounds retain the visual completion notice")
    check(c.completionNotices.banner?.sessionId == "codex" && c.completionNotices.banner?.additionalCount == 2 && c.completionNotices.banner!.label.contains("+2"), "real completions queue oldest first plus remaining count")
    let received = c.completionNotices
    let bannerName = received.banner!.name
    let truncatedName = bannerName.count > 20 ? String(bannerName.prefix(19)) + "…" : bannerName
    check(received.banner!.label == truncatedName + " +2" && !received.banner!.label.hasPrefix("✓"), "completion title omits checkmark and preserves truncation and count")
    c.applyTitle()
    check(c.statusItem.length > 24 && c.statusItem.button?.image != nil && c.statusItem.button?.toolTip?.hasSuffix("Done") == true,
          "production bitmap renders source icon and completed name even with text and timer disabled")
    if ${saveScreenshots} { try c.statusItem.button!.image!.tiffRepresentation!.write(to: URL(fileURLWithPath: directory + "/completion-banner.tiff")) }
    c.completionNotices.banner = CompletionNoticeBanner(sessionId: "codex", provider: "codex", name: "Expired", expiresAt: 1, additionalCount: 0)
    c.normalRendered = false; c.applyTitle()
    check(c.normalRendered, "production title renderer restores normal output after expiry")
    c.completionNotices = received
    c.playNotificationSounds = true
    c.playCompletionSoundIfNeeded()
    check(c.sounds.isEmpty && c.completionNotices == received, "same turn is consumed once even after unmuting")
    let bannerTime = received.banner!.expiresAt - 60
    check(CompletionNoticeRules.visibleBanner(received, now: bannerTime + 59.9) != nil &&
          CompletionNoticeRules.visibleBanner(received, now: bannerTime + 60) == nil, "default completion lifetime is sixty seconds")
    let restarted = controller(["codex", "claude", "cli"])
    restarted.completionNotices.unread = restarted.completionUnreadStore.load()
    restarted.updateCompletionNotices()
    check(restarted.completionNotices.unread == received.unread && restarted.completionNotices.banner == nil, "unread survives file reload without replaying history")
    let choices = controller(["codex", "claude", "cli"])
    check([0.0, -2, 8, 120, .nan, .infinity].allSatisfy { CompletionNoticeRules.duration($0) == 60 }, "missing old or invalid duration defaults to one minute")
    for seconds in CompletionNoticeRules.durationOptions {
        let menu = NSMenuItem(); menu.representedObject = seconds
        choices.chooseCompletionNoticeDuration(menu)
        let stored = CompletionNoticeRules.duration(UserDefaults().double(forKey: "completionNoticeDuration"))
        choices.completionNotices = CompletionNoticeState()
        choices.updateCompletionNotices(newKeys: [NotificationSoundRules.completionKey(sessionId: "codex", turnId: choices.sessions["codex"]!.notificationTurnId)], now: bannerTime)
        let expectedDeadline = seconds == CompletionNoticeRules.neverDuration ? Double.infinity : bannerTime + seconds
        check(stored == seconds && choices.completionNotices.banner?.expiresAt == expectedDeadline,
              "production duration menu persists and applies \\(Int(seconds)) seconds")
        let panel = SettingsPanelView(state: SettingsPanelState(noticeDuration: seconds))
        check(SettingsPanelRules.noticeOptions.map(\\.value) == CompletionNoticeRules.durationOptions &&
              panel.buttons[.noticeDuration]?.title == SettingsPanelRules.title(for: .noticeDuration, state: SettingsPanelState(noticeDuration: seconds)),
              "production settings panel displays selected duration \\(Int(seconds))")
    }
    let resetDuration = NSMenuItem(); resetDuration.representedObject = 60.0; choices.chooseCompletionNoticeDuration(resetDuration)
    let clicked = controller(["codex", "claude", "cli"]); clicked.completionNotices = received
    check(!clicked.handleCompletionNoticeClick(isRightClick: true, optionPressed: false, now: bannerTime + 1) &&
          !clicked.handleCompletionNoticeClick(isRightClick: false, optionPressed: true, now: bannerTime + 1) && clicked.completionNotices == received,
          "right and Option clicks always pass through to native menu without clearing unread")
    check(clicked.handleCompletionNoticeClick(isRightClick: false, optionPressed: false, now: bannerTime + 1) &&
          clicked.openedSessionIds == ["codex"] && clicked.completionNotices.unread["codex"] == nil && clicked.completionUnreadStore.load()["codex"] == nil &&
          clicked.completionNotices.banner?.sessionId == "claude" && clicked.completionNotices.banner?.additionalCount == 1,
          "banner click opens FIFO head through shared row action, persists read and immediately advances")
    clicked.activateSession("claude")
    check(clicked.completionNotices.banner?.sessionId == "cli" && clicked.completionNotices.banner?.additionalCount == 0,
          "menu row activation also advances and restarts completion lifetime")
    clicked.performSessionShortcut()
    check(clicked.openedSessionIds == ["codex", "claude", "cli"] && clicked.completionNotices.unread.isEmpty && clicked.completionNotices.banner == nil,
          "global shortcut follows displayed completion and empties queue through same activation")
    clicked.performSessionShortcut()
    check(clicked.statusItem.button!.menuOpens == 1 &&
          !clicked.handleCompletionNoticeClick(isRightClick: false, optionPressed: false, now: bannerTime + 2),
          "no notice and no unread makes shortcut open menu; ordinary click also passes through")
    let expired = controller(["codex", "claude", "cli"]); expired.completionNotices = received
    expired.updateCompletionNotices(now: bannerTime + 60)
    check(expired.completionNotices.banner == nil && expired.completionNotices.unread.count == 3 &&
          !expired.handleCompletionNoticeClick(isRightClick: false, optionPressed: false, now: bannerTime + 60),
          "timeout stops display without rotating or marking read; clicks revert to menu")
    expired.updateCompletionNotices(now: bannerTime + 61)
    check(expired.completionNotices.banner == nil, "ordinary polls never rotate after expiry")
    expired.performSessionShortcut()
    check(expired.openedSessionIds == ["codex"] && expired.completionNotices.banner?.sessionId == "claude",
          "shortcut finds oldest unread after timeout and advances to next completion")
    let external = controller(["codex", "claude", "cli"]); external.completionNotices = received
    external.codexReadThreadIds = ["codex"]; external.updateCompletionNotices(now: bannerTime + 3)
    check(external.completionNotices.banner?.sessionId == "claude" && external.completionNotices.banner?.expiresAt == bannerTime + 63,
          "external read removes current head and starts next with a fresh lifetime")
    external.threadMetadata["cli"] = ThreadMetadata(id: "cli", archived: true, archivedAt: bannerTime)
    external.updateCompletionNotices(now: bannerTime + 4)
    check(external.completionNotices.unread["cli"] == nil && external.completionNotices.banner?.additionalCount == 0, "archived completion leaves queue and count")
    external.sessions.removeValue(forKey: "claude"); external.updateCompletionNotices(now: bannerTime + 5)
    check(external.completionNotices.banner == nil && external.completionNotices.unread.isEmpty, "deleted completion leaves queue and banner silently")
    let busy = controller(["codex", "claude", "cli"]); busy.completionNotices = received
    busy.sessions["claude"]?.effectiveState = .permission; busy.sessions["claude"]?.ts = bannerTime + 2
    busy.updateCompletionNotices(now: bannerTime + 2)
    busy.render(state: .permission, startedAt: 0)
    let permission = CompletionNoticeRules.visibleBanner(busy.completionNotices, now: bannerTime + 2)!
    check(permission.sessionId == "claude" && permission.label.hasSuffix(" · Needs auth") && permission.iconTone == .red && busy.sounds.isEmpty,
          "attention overrides completion with shared red icon, truncated name and Needs auth")
    busy.playNotificationSounds = true; busy.lastSoundState = .idle
    busy.render(state: .permission, startedAt: 0)
    check(busy.sounds == ["Ping"], "permission sound remains immediate while completion is suspended")
    busy.sessions["cli"]?.effectiveState = .needsInput; busy.sessions["cli"]?.ts = bannerTime + 3
    busy.updateCompletionNotices(now: bannerTime + 3)
    let firstRequest = CompletionNoticeRules.visibleBanner(busy.completionNotices, now: bannerTime + 3)!
    check(firstRequest.sessionId == "claude" && firstRequest.additionalCount == 1 && firstRequest.label.hasSuffix("Needs auth +1"), "oldest attention request wins with remaining +N")
    busy.sessions["claude"]?.ts = bannerTime + 40; busy.updateCompletionNotices(now: bannerTime + 40)
    check(CompletionNoticeRules.visibleBanner(busy.completionNotices, now: bannerTime + 40)?.sessionId == "claude", "later events cannot reorder an outstanding request")
    busy.performSessionShortcut()
    check(busy.openedSessionIds == ["claude"] && CompletionNoticeRules.visibleBanner(busy.completionNotices, now: bannerTime + 40)?.kind == "permission",
          "shortcut targets visible attention; merely opening it does not resolve permission")
    busy.sessions["claude"]?.effectiveState = .thinking; busy.updateCompletionNotices(now: bannerTime + 41)
    let input = CompletionNoticeRules.visibleBanner(busy.completionNotices, now: bannerTime + 41)!
    check(input.sessionId == "cli" && input.label.hasSuffix(" · Needs input") && input.iconTone == .orange && input.additionalCount == 0,
          "resolving permission immediately displays next input request with orange tone")
    check(busy.handleCompletionNoticeClick(isRightClick: false, optionPressed: false, now: bannerTime + 41) && busy.openedSessionIds.last == "cli", "left click also jumps directly to attention target")
    busy.sessions["cli"]?.effectiveState = .thinking; busy.updateCompletionNotices(now: bannerTime + 42)
    check(CompletionNoticeRules.visibleBanner(busy.completionNotices, now: bannerTime + 42)?.sessionId == "codex" && busy.completionNotices.banner?.expiresAt == received.banner!.expiresAt,
          "finishing requests resumes suspended completion without extending deadline")
    let overdue = controller(["codex", "claude", "cli"]); overdue.completionNotices = received
    overdue.sessions["cli"]?.effectiveState = .needsInput; overdue.updateCompletionNotices(now: bannerTime + 5)
    overdue.updateCompletionNotices(now: bannerTime + 90)
    check(CompletionNoticeRules.visibleBanner(overdue.completionNotices, now: bannerTime + 90)?.kind == "needs_input" && overdue.completionNotices.banner == nil,
          "attention never times out and completion expires while interrupted")
    overdue.sessions["cli"]?.effectiveState = .thinking; overdue.updateCompletionNotices(now: bannerTime + 91)
    check(CompletionNoticeRules.visibleBanner(overdue.completionNotices, now: bannerTime + 91) == nil, "expired interrupted completion does not resume or rotate")
    let running = controller(["codex", "claude", "cli"]); running.completionNotices = received
    running.sessions["codex"]?.mainState = .thinking; running.sessions["codex"]?.effectiveState = .thinking
    running.sessions["codex"]?.notificationTurnId = "new-turn"
    running.updateCompletionNotices(now: bannerTime + 3)
    check(running.completionNotices.unread["codex"] == nil && running.completionNotices.banner?.sessionId == "codex" && running.completionNotices.banner?.expiresAt == received.banner!.expiresAt,
          "new turn leaves unread queue but does not preempt already displayed completion")
    running.sessions["codex"]?.mainState = .permission; running.sessions["codex"]?.effectiveState = .permission
    running.updateCompletionNotices(now: bannerTime + 4)
    check(CompletionNoticeRules.visibleBanner(running.completionNotices, now: bannerTime + 4)?.kind == "permission" && running.completionNotices.banner?.expiresAt == received.banner!.expiresAt,
          "same-session new-turn permission interrupts but preserves original completion deadline")
    running.sessions["codex"]?.mainState = .thinking; running.sessions["codex"]?.effectiveState = .thinking
    running.updateCompletionNotices(now: bannerTime + 5)
    check(CompletionNoticeRules.visibleBanner(running.completionNotices, now: bannerTime + 5)?.kind == "done" && running.completionNotices.banner?.expiresAt == received.banner!.expiresAt,
          "same-session permission resolution restores original completion")
    let arriving = controller(["codex", "claude", "cli"]); arriving.completionNotices = received
    arriving.sessions["cli"]?.notificationTurnId = "another-completion"; arriving.sessions["cli"]?.completedAt = bannerTime + 4
    arriving.updateCompletionNotices(newKeys: [NotificationSoundRules.completionKey(sessionId: "cli", turnId: "another-completion")], now: bannerTime + 4)
    check(arriving.completionNotices.banner?.sessionId == "codex" && arriving.completionNotices.banner?.expiresAt == received.banner!.expiresAt,
          "new completion joins FIFO without replacing current item or extending its timer")
    check(GlobalShortcutPreferences.load()?.displayText == "⌃⌥⌘J", "new default shortcut is Control Option Command J")
    let custom = GlobalShortcutRules.makeShortcut(keyCode: UInt32(kVK_ANSI_K), keyLabel: "K", control: true, option: true, shift: true, command: true)!
    GlobalShortcutPreferences.save(custom)
    check(GlobalShortcutPreferences.load(defaults: UserDefaults()) == custom, "recorded shortcut survives temporary plist reload")
    GlobalShortcutPreferences.save(nil)
    check(GlobalShortcutPreferences.load(defaults: UserDefaults()) == nil, "clearing shortcut persists disabled state")
    let recorder = ShortcutRecorderView()
    var captured: GlobalShortcutDefinition?; var cleared = false; var cancelled = false
    recorder.capture = { captured = $0; cleared = $0 == nil }; recorder.cancel = { cancelled = true }
    func key(_ code: Int, _ text: String, _ flags: NSEvent.ModifierFlags = []) -> NSEvent {
        NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: flags, timestamp: 0, windowNumber: 0, context: nil,
            characters: text, charactersIgnoringModifiers: text, isARepeat: false, keyCode: UInt16(code))!
    }
    recorder.keyDown(with: key(kVK_ANSI_K, "k", [.control, .option, .command]))
    check(captured?.displayText == "⌃⌥⌘K", "native recorder captures modified key event")
    recorder.keyDown(with: key(kVK_Delete, "")); recorder.keyDown(with: key(kVK_Escape, ""))
    check(cleared && cancelled, "native recorder supports Delete clear and Escape cancel")
    let registrar = GlobalHotKeyRegistrar {}, collision = GlobalHotKeyRegistrar {}
    check(registrar.register(custom), "Carbon registers a session shortcut without accessibility permission")
    clicked.globalShortcut = custom; clicked.shortcutRegistered = collision.register(custom)
    let shortcutPanel = SettingsPanelView(state: SettingsPanelState(shortcut: custom.displayText, shortcutAvailable: clicked.shortcutRegistered))
    check(!clicked.shortcutRegistered && shortcutPanel.buttons[.shortcut]?.title == "Unavailable" && shortcutPanel.buttons[.shortcut]?.contentTintColor == .systemRed,
          "occupied Carbon shortcut is shown in settings panel without crashing")
    registrar.unregister()
    check(collision.register(custom) && collision.register(nil), "unregister releases shortcut and clearing succeeds")
    let end = received.unread["codex"]!.completedAt
    let beforeTimeout = CompletionNoticeRules.update(received, sessions: c.completionNoticeSessions(), now: end + 3599)
    let timeout = CompletionNoticeRules.update(received, sessions: c.completionNoticeSessions(), now: end + 3600)
    check(beforeTimeout.unread["codex"] != nil && timeout.unread["codex"] == nil, "one-hour timeout boundary")
    c.sessions["codex"]?.mainState = .thinking
    c.updateCompletionNotices()
    check(c.completionNotices.unread["codex"] == nil, "running a new turn clears unread")
    c.sessions["codex"]?.mainState = .done
    c.completionNotices = received
    var db: OpaquePointer?
    sqlite3_open(${JSON.stringify(db)}, &db)
    sqlite3_exec(db, "update thread_read_receipts set first_unread_turn=NULL,revision=2 where thread_id='codex'", nil, nil, nil)
    c.refreshThreadMetadata(); c.updateCompletionNotices()
    check(c.completionNotices.unread["codex"] == nil && c.completionNotices.unread["cli"] != nil, "real SQLite NULL receipt clears desktop only and preserves CLI unread")
    check(!c.threadMetadataStore.readThreadIds(for: ["missing"]).contains("missing"), "missing receipt is unknown rather than read")
    sqlite3_exec(db, "drop table thread_read_receipts", nil, nil, nil)
    check(c.threadMetadataStore.readThreadIds(for: ["codex"]).isEmpty, "missing receipt table falls back silently")
    sqlite3_exec(db, "create table thread_read_receipts(thread_id text,first_unread_turn integer)", nil, nil, nil)
    check(c.threadMetadataStore.readThreadIds(for: ["codex"]).isEmpty, "missing receipt fields fall back silently")
    sqlite3_close(db)
    func writeMetadata(_ id: String, _ focus: Any, _ file: String = "local_11111111-1111-4111-8111-111111111111.json") throws {
        let value: [String: Any] = ["cliSessionId": id, "sessionId": String(file.dropLast(5)), "lastFocusedAt": focus]
        try JSONSerialization.data(withJSONObject: value).write(to: URL(fileURLWithPath: ${JSON.stringify(metadataDir)} + "/" + file))
    }
    try writeMetadata("claude", (received.unread["claude"]!.completedAt + 1) * 1000)
    c.completionNotices = received; c.refreshThreadMetadata(); c.updateCompletionNotices()
    check(c.completionNotices.unread["claude"] == nil && c.completionNotices.banner?.sessionId == "codex" && c.completionNotices.banner?.additionalCount == 1, "Claude focus removes queued completion and updates count")
    try writeMetadata("claude", (received.unread["claude"]!.completedAt - 1) * 1000)
    NSWorkspace.shared.frontmostApplication = FrontmostApplication(bundleIdentifier: "com.anthropic.claudefordesktop")
    let viewing = controller(["claude"]); viewing.playCompletionSoundIfNeeded()
    check(viewing.completionNotices.unread.isEmpty, "frontmost Claude latest session is already read at completion")
    try writeMetadata("untracked", (received.unread["claude"]!.completedAt + 2) * 1000, "local_22222222-2222-4222-8222-222222222222.json")
    let other = controller(["claude"]); other.playCompletionSoundIfNeeded()
    check(other.completionNotices.unread["claude"] != nil, "untracked Claude sessions participate in latest-focus selection")
    try writeMetadata("claude", "invalid")
    let malformed = controller(["claude"]); malformed.playCompletionSoundIfNeeded()
    check(malformed.completionNotices.unread["claude"] != nil, "malformed focus metadata retains unread for timeout fallback")
    func neverController() -> ReplayController {
        let result = controller(["codex", "claude", "cli"])
        result.durationSelectionNow = bannerTime
        let item = NSMenuItem(); item.representedObject = CompletionNoticeRules.neverDuration
        result.chooseCompletionNoticeDuration(item)
        let keys = Set(result.sessions.values.map { NotificationSoundRules.completionKey(sessionId: $0.id, turnId: $0.notificationTurnId) })
        result.updateCompletionNotices(newKeys: keys, now: bannerTime)
        return result
    }
    let never = neverController()
    let later = bannerTime + 7200
    never.updateCompletionNotices(now: later)
    check(never.completionNotices.banner?.expiresAt == .infinity && never.completionNotices.banner?.sessionId == "codex" &&
          never.completionNotices.banner?.additionalCount == 2 && never.completionNotices.unread.count == 3,
          "Never preserves visible head and entire unread queue beyond one hour")
    let resumed = controller(["codex", "claude", "cli"])
    resumed.completionNoticeDuration = CompletionNoticeRules.duration(UserDefaults().double(forKey: "completionNoticeDuration"))
    resumed.completionNotices.unread = resumed.completionUnreadStore.load()
    resumed.updateCompletionNotices(now: later)
    check(resumed.completionNoticeDuration == CompletionNoticeRules.neverDuration && resumed.completionNotices.unread.count == 3 &&
          resumed.completionNotices.banner?.sessionId == "codex" && resumed.completionNotices.banner?.expiresAt == .infinity && resumed.sounds.isEmpty,
          "persisted Never restores the queued head after restart without replaying completion sounds")
    never.sessions["cli"]?.effectiveState = .permission
    never.updateCompletionNotices(now: later + 1)
    check(CompletionNoticeRules.visibleBanner(never.completionNotices, now: later + 1)?.kind == "permission", "permission interrupts Never")
    never.sessions["cli"]?.effectiveState = .needsInput
    never.updateCompletionNotices(now: later + 2)
    check(CompletionNoticeRules.visibleBanner(never.completionNotices, now: later + 2)?.kind == "needs_input", "input interrupts Never")
    never.sessions["cli"]?.effectiveState = .done
    never.updateCompletionNotices(now: later + 3)
    check(CompletionNoticeRules.visibleBanner(never.completionNotices, now: later + 3)?.sessionId == "codex" &&
          never.completionNotices.banner?.expiresAt == .infinity, "Never resumes the same head after attention clears")
    check(never.handleCompletionNoticeClick(isRightClick: false, optionPressed: false, now: later + 4) &&
          never.openedSessionIds == ["codex"] && never.completionNotices.unread["codex"] == nil && never.completionNotices.banner?.sessionId == "claude",
          "Never click uses shared read-and-open path and immediately advances to the next completion")
    never.sessions["claude"]?.mainState = .thinking; never.sessions["claude"]?.notificationTurnId = "never-new-turn"
    never.updateCompletionNotices(now: later + 5)
    check(never.completionNotices.unread["claude"] == nil && never.completionNotices.banner?.sessionId == "cli", "new turn explicitly dequeues Never head")
    never.sessions.removeValue(forKey: "cli"); never.updateCompletionNotices(now: later + 6)
    check(never.completionNotices.unread.isEmpty && never.completionNotices.banner == nil, "deletion empties Never queue and restores ordinary rendering")
    let neverRead = neverController()
    neverRead.codexReadThreadIds = ["codex"]; neverRead.updateCompletionNotices(now: later)
    check(neverRead.completionNotices.unread["codex"] == nil && neverRead.completionNotices.banner?.sessionId == "claude", "Codex external read explicitly advances Never queue")
    neverRead.claudeThreadMetadata["claude"] = ClaudeSessionMetadata(cliSessionId: "claude", hostSessionId: "local_11111111-1111-4111-8111-111111111111",
        title: "", isArchived: false, lastActivityAt: 0, lastFocusedAt: (received.unread["claude"]!.completedAt + 1) * 1000)
    neverRead.updateCompletionNotices(now: later + 1)
    check(neverRead.completionNotices.unread["claude"] == nil && neverRead.completionNotices.banner?.sessionId == "cli", "Claude external focus explicitly advances Never queue")
    neverRead.threadMetadata["cli"] = ThreadMetadata(id: "cli", archived: true, archivedAt: later)
    neverRead.updateCompletionNotices(now: later + 2)
    check(neverRead.completionNotices.banner == nil && neverRead.completionNotices.unread.isEmpty, "archival explicitly removes the final Never entry")
    let switched = neverController()
    switched.updateCompletionNotices(now: later)
    switched.durationSelectionNow = later
    let finite = NSMenuItem(); finite.representedObject = 30.0
    switched.chooseCompletionNoticeDuration(finite)
    check(switched.completionNotices.banner?.expiresAt == later + 30 && Set(switched.completionNotices.unread.keys) == ["codex"],
          "Never to finite gives current old completion a fresh full duration and restores timeout cleanup for the rest")
    switched.updateCompletionNotices(now: later + 29.9)
    check(CompletionNoticeRules.visibleBanner(switched.completionNotices, now: later + 29.9)?.sessionId == "codex", "retimed old completion remains through the full finite interval")
    switched.updateCompletionNotices(now: later + 31)
    switched.updateCompletionNotices(now: later + 32)
    check(switched.completionNotices.banner == nil && switched.completionNotices.unread.isEmpty, "finite expiry stops without rotation and aged unread resumes cleanup")
    let finiteToNever = controller(["codex", "claude", "cli"]); finiteToNever.completionNotices = received
    finiteToNever.durationSelectionNow = bannerTime + 10
    let infinite = NSMenuItem(); infinite.representedObject = CompletionNoticeRules.neverDuration
    finiteToNever.chooseCompletionNoticeDuration(infinite)
    finiteToNever.updateCompletionNotices(now: later)
    check(finiteToNever.completionNotices.banner?.expiresAt == .infinity && finiteToNever.completionNotices.unread.count == 3,
          "finite to Never immediately removes current deadline and protects the queue")
    finiteToNever.durationSelectionNow = later
    finiteToNever.chooseCompletionNoticeDuration(finite)
    finiteToNever.codexReadThreadIds = ["codex"]; finiteToNever.updateCompletionNotices(now: later + 1)
    check(finiteToNever.completionNotices.banner == nil && finiteToNever.completionNotices.unread.isEmpty,
          "retimed current item still leaves immediately on explicit external read")
    let finiteSwitch = controller(["codex", "claude", "cli"]); finiteSwitch.completionNotices = received
    finiteSwitch.durationSelectionNow = bannerTime + 20
    finiteSwitch.chooseCompletionNoticeDuration(finite)
    check(finiteSwitch.completionNotices.banner?.expiresAt == bannerTime + 50, "finite duration changes also immediately restart current timer")
    finiteSwitch.durationSelectionNow = bannerTime + 25; finiteSwitch.chooseCompletionNoticeDuration(finite)
    check(finiteSwitch.completionNotices.banner?.expiresAt == bannerTime + 50, "reselecting checked duration does not reset the timer")
    finiteSwitch.chooseCompletionNoticeDuration(resetDuration)
    let summary = SessionMenuRules.summary([MenuSessionSnapshot(id: "r", project: "", state: "tool"), MenuSessionSnapshot(id: "d", project: "", state: "done", unread: true)])
    check(summary == "1 Running · 1 Done", "visible summary counts unread completions")
    check(SessionMenuRules.status(state: "done").tone == .none && SessionMenuRules.status(state: "done", unread: true).tone == .green, "green means unread completion only")
    var rowEvidence: [[String: Any]] = []
    for (theme, appearance) in [("light", NSAppearance.Name.aqua), ("dark", NSAppearance.Name.darkAqua)] {
        let canvas = RowPreviewCanvas(frame: NSRect(x: 0, y: 0, width: 840, height: 120))
        canvas.appearance = NSAppearance(named: appearance)
        for (index, state) in ["thinking", "permission", "needs_input", "done", "idle"].enumerated() {
            let unread = state == "done"
            for selected in [false, true] {
            let row = SessionRowView(id: state, width: 420)
            row.frame.origin = NSPoint(x: selected ? 420 : 0, y: CGFloat(index * 24)); canvas.addSubview(row)
            row.configure(name: state + " completion preview", timer: nil, provider: "codex", sourceIcon: nil,
                status: SessionMenuRules.status(state: state, unread: unread), isCLI: false, unread: unread,
                attentionSymbol: SessionMenuRules.attentionSymbol(state: state))
            row.setHover(selected)
            let title = row.subviews.compactMap { $0 as? NSTextField }.first!
            let dot = row.subviews.compactMap { $0 as? SessionStatusDotView }.first!
            let marker = row.subviews.compactMap { $0 as? SessionAttentionSymbolView }.first!
            let expectedSymbol = state == "permission" ? "hand.raised.fill" : state == "needs_input" ? "questionmark.bubble.fill" : nil
            check(marker.symbolName == expectedSymbol && marker.isHidden == (expectedSymbol == nil), theme + " correct attention symbol " + state)
            if expectedSymbol != nil {
                check(marker.frame.minX >= title.frame.maxX + 4 && marker.frame.maxX <= 348,
                      theme + " attention symbol follows truncated title without overlapping timer selected=\\(selected)")
                let rendered = marker.bitmapImageRepForCachingDisplay(in: marker.bounds)!
                canvas.appearance?.performAsCurrentDrawingAppearance { marker.cacheDisplay(in: marker.bounds, to: rendered) }
                var matchingPixels = 0, whitePixels = 0
                for x in 0..<rendered.pixelsWide { for y in 0..<rendered.pixelsHigh {
                    let pixel = rendered.colorAt(x: x, y: y)!.usingColorSpace(.deviceRGB)!
                    if pixel.alphaComponent > 0.2 && pixel.redComponent > 0.6 && pixel.redComponent - pixel.blueComponent > 0.25 { matchingPixels += 1 }
                    if pixel.alphaComponent > 0.1 && min(pixel.redComponent, pixel.greenComponent, pixel.blueComponent) > 0.9 { whitePixels += 1 }
                } }
                check(matchingPixels > 8, theme + " attention SF Symbol preserves red or orange pixels selected=\\(selected)")
                if selected { check(whitePixels > 0, theme + " attention SF Symbol has selected white halo") }
                rowEvidence.append(["theme": theme, "symbol": expectedSymbol!, "selected": selected, "colorPixels": matchingPixels, "whitePixels": whitePixels])
            }
            check(NSFontManager.shared.traits(of: title.font!).contains(.boldFontMask) == unread, theme + " unread title bold only when unread " + state)
            let expectedColor: NSColor? = state == "thinking" ? .systemBlue : state == "permission" ? .systemRed : state == "needs_input" ? .systemOrange : unread ? .systemGreen : nil
            check(dot.color == expectedColor, theme + " " + state + " retains state color selected=\\(selected)")
            let bitmap = dot.bitmapImageRepForCachingDisplay(in: dot.bounds)!
            canvas.appearance?.performAsCurrentDrawingAppearance { dot.cacheDisplay(in: dot.bounds, to: bitmap) }
            if let color = dot.color?.usingColorSpace(.deviceRGB), !dot.isHidden {
                var expected = color
                canvas.appearance?.performAsCurrentDrawingAppearance { expected = expectedColor!.usingColorSpace(.deviceRGB)! }
                let actual = bitmap.colorAt(x: bitmap.pixelsWide / 2, y: bitmap.pixelsHigh / 2)!.usingColorSpace(.deviceRGB)!
                check(abs(actual.redComponent - expected.redComponent) < 0.06 && abs(actual.greenComponent - expected.greenComponent) < 0.06 && abs(actual.blueComponent - expected.blueComponent) < 0.06, theme + " state-colored center pixels " + state + " selected=\\(selected)")
                let ring = bitmap.colorAt(x: bitmap.pixelsWide / 2, y: 1)!.usingColorSpace(.deviceRGB)!
                var expectedRing = NSColor.white
                canvas.appearance?.performAsCurrentDrawingAppearance { expectedRing = (selected ? NSColor.white : NSColor.windowBackgroundColor).usingColorSpace(.deviceRGB)! }
                check(abs(ring.redComponent - expectedRing.redComponent) < 0.06 && abs(ring.greenComponent - expectedRing.greenComponent) < 0.06 && abs(ring.blueComponent - expectedRing.blueComponent) < 0.06, theme + " selected white or normal background ring " + state + " selected=\\(selected)")
            }
            rowEvidence.append(["theme": theme, "state": state, "unread": unread, "selected": selected])
            }
        }
        let bitmap = canvas.bitmapImageRepForCachingDisplay(in: canvas.bounds)!
        canvas.appearance?.performAsCurrentDrawingAppearance { canvas.cacheDisplay(in: canvas.bounds, to: bitmap) }
        if ${saveScreenshots} { try bitmap.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: directory + "/menu-" + theme + ".png")) }
    }
    let report: [String: Any] = ["checks": checks, "rows": rowEvidence, "passed": !checks.contains { $0["passed"] as? Bool == false }]
    try JSONSerialization.data(withJSONObject: report, options: [.prettyPrinted,.sortedKeys]).write(to: URL(fileURLWithPath: directory + "/report.json"))
    if checks.contains(where: { $0["passed"] as? Bool == false }) { exit(1) }
 }
}
`;
fs.writeFileSync(path.join(dir, "Replay.swift"), source);
const sources = ["RuntimeEnvironment", "SettingsPanelRules", "SettingsPanelView", "SettingsChoicePanel", "GlobalShortcutRules", "GlobalShortcutUI", "NotificationSoundRules", "StatusBarTitleRules", "CompletionNoticeRules", "CompletionUnreadStore", "SessionMenuRules", "MenuViews",
  "TaskTimingStore", "SessionStateRules", "TranscriptStateRules", "ClaudeSessionMetadataStore", "ClaudeSessionMetadataRules", "ThreadMetadataStore", "StatusItemBitmapRenderer", "StatusBarIconRules", "ApplicationStatusIconRenderer"];
try {
  run("/usr/bin/swiftc", [...sources.map(name => path.join(root, "Sources", name + ".swift")), path.join(dir, "Replay.swift"), "-o", path.join(dir, "replay"), "-framework", "Cocoa"]);
  console.log(run(path.join(dir, "replay"), []));
} finally { console.log("Report: " + path.join(dir, "report.json")); }
