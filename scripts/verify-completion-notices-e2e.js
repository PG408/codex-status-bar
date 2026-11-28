#!/usr/bin/env node
const assert = require("assert/strict");
const cp = require("child_process");
const fs = require("fs");
const path = require("path");
// 失败方式：新轮次清未读时误删提示，权限/输入或其他运行抢占，声音被延迟；
// 重复观察延长 8 秒，新完成未续时/累加，点击其他行误撤提示，到期未恢复当前状态。
// 全部存储显式指向临时目录，回放生产写入器、规则和绘制方法。
const root = path.resolve(__dirname, "..");
const output = path.join(root, ".tmp", "completion-notices-e2e");
fs.mkdirSync(output, { recursive: true });
const dir = fs.mkdtempSync(path.join(output, "run-"));
const home = path.join(dir, "home");
const env = { ...process.env, HOME: home, CFFIXED_USER_HOME: home,
  AGENT_STATUSBAR_DIR: path.join(home, ".agent-status-bar"),
  AGENT_STATUSBAR_DISABLE_AUTO_LAUNCH: "1", AGENT_STATUSBAR_DISABLE_SELF_REPAIR: "1",
  CODEX_SESSION_INDEX_PATH: path.join(home, ".codex", "session_index.jsonl") };
fs.mkdirSync(path.dirname(env.CODEX_SESSION_INDEX_PATH), { recursive: true });
const ids = ["codex", "claude", "cli", "interrupted", "failed", "cleanup"];
fs.writeFileSync(env.CODEX_SESSION_INDEX_PATH, ids.map(id => JSON.stringify({ id })).join("\n"));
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
  if (!claude) fs.appendFileSync(transcript, JSON.stringify({ timestamp: new Date((now + 0.1) * 1000).toISOString(), type: "event_msg",
    payload: { type: id === "interrupted" ? "turn_aborted" : "task_complete", turn_id: "turn-1", completed_at: now + 0.1 } }) + "\n");
  hook(id === "failed" ? "StopFailure" : id === "cleanup" ? "SessionEnd" : "Stop");
  states[id] = JSON.parse(fs.readFileSync(path.join(env.AGENT_STATUSBAR_DIR, "state.d", claude ? "claude-" + host + ".json" : id + ".json")));
}
fs.writeFileSync(path.join(dir, "states.json"), JSON.stringify(states));
const db = path.join(home, ".codex", "state_5.sqlite");
run("sqlite3", [db, "pragma journal_mode=WAL; create table thread_read_receipts(thread_id text primary key,first_unread_turn integer,revision integer,last_published_turn integer); insert into thread_read_receipts values('codex',1,1,1),('cli',NULL,1,1);"]);
const metadata = path.join(home, "Library/Application Support/Claude/claude-code-sessions");
const metadataDir = path.join(metadata, "account", "org");
fs.mkdirSync(metadataDir, { recursive: true });
const appSource = fs.readFileSync(path.join(root, "Sources/main.swift"), "utf8");
function block(signature) {
  const start = appSource.indexOf(signature); assert.ok(start >= 0, signature);
  let end = appSource.indexOf("{", start), depth = 1;
  while (depth && ++end < appSource.length) { if (appSource[end] === "{") depth++; if (appSource[end] === "}") depth--; }
  assert.equal(depth, 0); return appSource.slice(start, end + 1);
}
const methods = ["notificationSnapshots()", "completionTimestamp(for", "playCompletionSoundIfNeeded()", "completionNoticeSessions()",
  "updateCompletionNotices(", "markCompletionRead(_", "refreshThreadMetadata()", "sessionName(for", "surfaceTag(for",
  "transcriptTerminalState(\n", "transcriptTail(ofFileAt", "applyTitle()", "applyCompletionBanner(_", "applyAccessibility(to",
  "refreshClaudeSessionMetadata(", "isDisappearedClaudeSession(_", "removeDeletedSessions()", "removeDeadSession(_", "statePathForSession(_", "isDeletedThread(_",
  "statusTitleLayout(label:", "statusTitleFont()", "statusTitleAttributes()", "measuredTextWidth(_",
  "render(state:", "playSoundIfNeeded(for"];
const source = `
import AppKit
import SQLite3
struct FrontmostApplication { let bundleIdentifier: String }
final class Workspace { var frontmostApplication: FrontmostApplication? }
enum NSWorkspace { static let shared = Workspace() }
final class RowPreviewCanvas: NSView {
    override func draw(_ rect: NSRect) { NSColor.windowBackgroundColor.setFill(); rect.fill() }
}
typealias NSStatusBarButton = NSButton
final class TestStatusItem { let button: NSButton? = NSButton(frame: NSRect(x: 0, y: 0, width: 24, height: 24)); var length: CGFloat = 24 }
final class TestIcons {
    func image(provider: String) -> NSImage? {
        NSImage(size: NSSize(width: 16, height: 16), flipped: false) { rect in
            (provider == "claude" ? NSColor.systemOrange : NSColor.systemGreen).setFill(); rect.fill(); return true
        }
    }
}
final class ReplayController {
${block("    enum State:")}
${block("    enum IconStyle:")}
${block("    struct Session {")}
${block("    struct StatusTitleLayout {")}
    var sessions: [String: Session] = [:]
    var completionNotices = CompletionNoticeState()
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
    let stateDir = ${JSON.stringify(path.join(env.AGENT_STATUSBAR_DIR, "state.d"))}
    var threadMetadata: [String: ThreadMetadata] = [:]
    let threadMetadataStore = ThreadMetadataStore(sqlitePath: ${JSON.stringify(db)})
    let claudeMetadataStore = ClaudeSessionMetadataStore(rootPath: ${JSON.stringify(metadata)})
    let defaultThreadName = "Unknown"
    var playNotificationSounds = false
    var lastSoundState: State = .idle
    var sounds: [String] = []
    let statusItem = TestStatusItem()
    let applicationIcons = TestIcons()
    let statusBitmapRenderer = StatusItemBitmapRenderer()
    var activeState: State = .done
    var activeProvider = "codex"
    var defaultIconTone: SessionRowStatus.Tone { .none }
    var activeLabel = ""
    var activeStartedAt: Double = 0
    var activeIconWarning = false
    var frameIndex = 0
    var iconStyle: IconStyle = .default
    var selectedPetId = ""
    var showTimer = false
    var showStatusText = false
    var normalRendered = false
    let statusIconWidth: CGFloat = 18, statusIconLeftInset: CGFloat = 1, statusIconTextGap: CGFloat = 2,
        statusIconTimerGap: CGFloat = 2, statusTextTimerGap: CGFloat = 6, statusTimerSafetyPadding: CGFloat = 1, statusVerticalInset: CGFloat = 2
    func currentStatusTimer() -> String { "" }
    func synchronizeIconAnimation() {}
    func icon(for state: State, frame: Int) -> NSImage { NSImage(size: NSSize(width: 16, height: 16)) }
    func applyIconOnlyStatus(to button: NSStatusBarButton) { normalRendered = true; statusItem.length = 24 }
    func isDisplayableSession(_ session: Session) -> Bool { true }
    func playSystemSound(named name: String) { sounds.append(name) }
    func refreshV2SubagentStates() {}
    func isSuppressedSession(_ session: Session) -> Bool { false }
    func isDesktopSession(_ session: Session) -> Bool { session.entrypoint != "cli" }
${methods.map(name => block("    func " + name)).join("\n")}
}
@main struct Replay {
 static func main() throws {
    _ = NSApplication.shared
    let directory = ${JSON.stringify(dir)}
    let data = try JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: directory + "/states.json"))) as! [String: [String: Any]]
    var checks: [[String: Any]] = []
    func check(_ passed: Bool, _ name: String) { checks.append(["name": name, "passed": passed]); print((passed ? "PASS " : "FAIL ") + name) }
    func controller(_ ids: [String]) -> ReplayController {
        let result = ReplayController()
        for id in ids { result.sessions[id] = ReplayController.Session(json: data[id]!, id: id) }
        return result
    }
    let c = controller(["codex", "claude", "cli", "interrupted", "failed", "cleanup"])
    c.playCompletionSoundIfNeeded()
    check(Set(c.completionNotices.unread.keys) == Set(["codex", "claude", "cli"]), "real writers authorize only normal completion; interruption failure and cleanup stay read")
    check(c.sounds.isEmpty && c.completionNotices.banner != nil, "muted sounds retain the visual completion notice")
    check(c.completionNotices.banner?.additionalCount == 2 && c.completionNotices.banner!.label.contains("+2"), "multiple completions coalesce into latest plus count")
    let received = c.completionNotices
    let bannerName = received.banner!.name
    let truncatedName = bannerName.count > 20 ? String(bannerName.prefix(19)) + "…" : bannerName
    check(received.banner!.label == truncatedName + " +2" && !received.banner!.label.hasPrefix("✓"), "completion title omits checkmark and preserves truncation and count")
    c.applyTitle()
    check(c.statusItem.length > 24 && c.statusItem.button?.image != nil && c.statusItem.button?.toolTip?.hasSuffix("Done") == true,
          "production bitmap renders source icon and completed name even with text and timer disabled")
    try c.statusItem.button!.image!.tiffRepresentation!.write(to: URL(fileURLWithPath: directory + "/completion-banner.tiff"))
    var attention = c.sessions["codex"]!
    attention.effectiveState = .permission
    c.sessions["attention"] = attention
    c.normalRendered = false; c.applyTitle()
    check(!c.normalRendered && c.statusItem.button?.toolTip?.hasSuffix(" — Done") == true, "production title renderer keeps banner above permission")
    c.sessions["attention"]?.effectiveState = .needsInput
    c.normalRendered = false; c.applyTitle()
    check(!c.normalRendered && c.statusItem.button?.toolTip?.hasSuffix(" — Done") == true, "production title renderer keeps banner above input")
    c.sessions["attention"] = nil
    c.completionNotices.banner = CompletionNoticeBanner(sessionId: "codex", provider: "codex", name: "Expired", expiresAt: 1, additionalCount: 0)
    c.normalRendered = false; c.applyTitle()
    check(c.normalRendered, "production title renderer restores normal output after expiry")
    c.completionNotices = received
    c.playNotificationSounds = true
    c.playCompletionSoundIfNeeded()
    check(c.sounds.isEmpty && c.completionNotices == received, "same turn is consumed once even after unmuting")
    let bannerTime = received.banner!.expiresAt - 8
    check(CompletionNoticeRules.visibleBanner(received, now: bannerTime + 7.9) != nil, "banner survives for eight seconds")
    check(CompletionNoticeRules.visibleBanner(received, now: bannerTime + 8) == nil, "expired banner restores normal rendering independent of timers")
    check(received.banner!.label.count < 30, "long Unicode completion name is truncated")
    let restarted = controller(["codex", "claude", "cli"])
    restarted.completionNotices.unread = restarted.completionUnreadStore.load()
    restarted.updateCompletionNotices()
    check(restarted.completionNotices.unread == received.unread && restarted.completionNotices.banner == nil, "unread survives real file reload without replaying a banner")
    restarted.markCompletionRead("cli")
    check(restarted.completionNotices.unread["cli"] == nil && restarted.completionUnreadStore.load()["cli"] == nil, "production menu click clears persisted unread")
    let bannerId = received.banner!.sessionId
    let otherId = bannerId == "codex" ? "claude" : "codex"
    for (state, label): (ReplayController.State, String) in [(.thinking,"Thinking"),(.tool,"Running cmd"),(.compacting,"Compacting"),(.thinking,"Subagent")] {
        let running = controller(["codex", "claude", "cli"])
        running.completionNotices = received
        running.sessions[bannerId]?.notificationTurnId = "next-turn"
        running.sessions[bannerId]?.mainState = state
        running.sessions[bannerId]?.effectiveState = state
        running.updateCompletionNotices(now: bannerTime + 2)
        running.render(state: state, label: label, startedAt: bannerTime + 2)
        check(running.completionNotices.banner == received.banner && running.statusItem.button!.toolTip == received.banner!.name + " — Done",
              "same-session " + label + " keeps original banner and expiry")
        check(running.completionNotices.unread[bannerId] == nil && running.completionUnreadStore.load()[bannerId] == nil,
              "same-session " + label + " still clears persisted unread immediately")
    }
    for (state, label): (ReplayController.State, String) in [(.thinking,"Thinking"),(.tool,"Running cmd"),(.compacting,"Compacting"),(.permission,"Awaiting permission"),(.needsInput,"Needs input")] {
        let waiting = controller(["codex", "claude", "cli"])
        waiting.completionNotices = received
        waiting.playNotificationSounds = true; waiting.showStatusText = true
        waiting.sessions[otherId]?.mainState = state
        waiting.sessions[otherId]?.effectiveState = state
        waiting.updateCompletionNotices(now: bannerTime + 7.9)
        waiting.render(state: state, label: label, startedAt: bannerTime + 1)
        let bannerImage = waiting.statusItem.button!.image!
        check(waiting.completionNotices.banner == received.banner && waiting.statusItem.button!.toolTip == received.banner!.name + " — Done",
              "other-session " + label + " cannot preempt banner before expiry")
        check(waiting.sounds == (state == .permission ? ["Ping"] : []), label + " retains immediate existing sound behavior during banner")
        waiting.updateCompletionNotices(now: bannerTime + 8)
        waiting.render(state: state, label: label, startedAt: bannerTime + 1)
        check(waiting.completionNotices.banner == nil && waiting.statusItem.button!.toolTip == "Agent Status Bar" &&
              waiting.statusItem.button!.image !== bannerImage && waiting.activeState == state &&
              waiting.statusItem.length == waiting.statusTitleLayout(label: label, timer: "").itemWidth,
              "expiry restores current " + label + " rendering without another sound")
        check(waiting.sounds == (state == .permission ? ["Ping"] : []), label + " is not replayed after banner expiry")
    }
    let clicked = controller(["codex", "claude", "cli"])
    clicked.completionNotices = received
    clicked.markCompletionRead(otherId)
    check(clicked.completionNotices.banner == received.banner, "clicking another session does not dismiss banner")
    clicked.markCompletionRead(bannerId)
    check(clicked.completionNotices.banner == nil && clicked.completionNotices.unread[bannerId] == nil &&
          clicked.statusItem.button!.toolTip == "Agent Status Bar", "clicking noticed session dismisses banner and clears unread immediately")
    let newer = controller(["claude"])
    newer.completionNotices = received
    newer.sessions["claude"]?.notificationTurnId = "next-completion"
    newer.sessions["claude"]?.completedAt = bannerTime + 7.5
    let nextKey = NotificationSoundRules.completionKey(sessionId: "claude", turnId: "next-completion")
    newer.updateCompletionNotices(newKeys: [nextKey], now: bannerTime + 7.9)
    let replaced = newer.completionNotices
    newer.applyTitle()
    check(replaced.banner?.sessionId == "claude" && replaced.banner?.additionalCount == received.banner!.additionalCount + 1 &&
          replaced.banner?.expiresAt == bannerTime + 7.9 + 8 && newer.statusItem.button!.toolTip == replaced.banner!.name + " — Done",
          "new normal completion replaces banner, increments count and restarts eight seconds")
    newer.updateCompletionNotices(now: bannerTime + 8.1)
    check(newer.completionNotices.banner == replaced.banner, "ordinary updates neither extend expiry nor increment completion count")
    check(CompletionNoticeRules.visibleBanner(newer.completionNotices, now: bannerTime + 8.1) != nil &&
          CompletionNoticeRules.visibleBanner(newer.completionNotices, now: replaced.banner!.expiresAt) == nil,
          "replacement outlives original expiry and ends exactly at renewed expiry")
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
    check(c.completionNotices.unread["claude"] == nil && c.completionNotices.banner == received.banner, "Claude focus clears unread without dismissing banner")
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
    let summary = SessionMenuRules.summary([MenuSessionSnapshot(id: "r", project: "", state: "tool"), MenuSessionSnapshot(id: "d", project: "", state: "done", unread: true)])
    check(summary == "1 running · 1 done", "visible summary counts unread completions")
    check(SessionMenuRules.status(state: "done", label: "").tone == .none && SessionMenuRules.status(state: "done", label: "", unread: true).tone == .green, "green means unread completion only")
    var rowEvidence: [[String: Any]] = []
    for (theme, appearance) in [("light", NSAppearance.Name.aqua), ("dark", NSAppearance.Name.darkAqua)] {
        let canvas = RowPreviewCanvas(frame: NSRect(x: 0, y: 0, width: 720, height: 120))
        canvas.appearance = NSAppearance(named: appearance)
        for (index, state) in ["thinking", "permission", "needs_input", "done", "idle"].enumerated() {
            let unread = state == "done"
            for selected in [false, true] {
            let row = SessionRowView(id: state, width: 360)
            row.frame.origin = NSPoint(x: selected ? 360 : 0, y: CGFloat(index * 24)); canvas.addSubview(row)
            row.configure(name: state + " completion preview", timer: nil, provider: "codex", sourceIcon: nil,
                status: SessionMenuRules.status(state: state, label: "", unread: unread), isCLI: false, unread: unread)
            row.setHover(selected)
            let title = row.subviews.compactMap { $0 as? NSTextField }.first!
            let dot = row.subviews.compactMap { $0 as? SessionStatusDotView }.first!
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
        try bitmap.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: directory + "/menu-" + theme + ".png"))
    }
    let report: [String: Any] = ["checks": checks, "rows": rowEvidence, "passed": !checks.contains { $0["passed"] as? Bool == false }]
    try JSONSerialization.data(withJSONObject: report, options: [.prettyPrinted,.sortedKeys]).write(to: URL(fileURLWithPath: directory + "/report.json"))
    if checks.contains(where: { $0["passed"] as? Bool == false }) { exit(1) }
 }
}
`;
fs.writeFileSync(path.join(dir, "Replay.swift"), source);
const sources = ["NotificationSoundRules", "CompletionNoticeRules", "CompletionUnreadStore", "SessionMenuRules", "MenuViews",
  "TaskTimingStore", "TranscriptStateRules", "ClaudeSessionMetadataStore", "ClaudeSessionMetadataRules", "ThreadMetadataStore", "StatusItemBitmapRenderer", "ApplicationStatusIconRenderer"];
try {
  run("/usr/bin/swiftc", [...sources.map(name => path.join(root, "Sources", name + ".swift")), path.join(dir, "Replay.swift"), "-o", path.join(dir, "replay"), "-framework", "Cocoa"]);
  console.log(run(path.join(dir, "replay"), []));
} finally { console.log("Report: " + path.join(dir, "report.json")); }
