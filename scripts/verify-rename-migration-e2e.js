#!/usr/bin/env node
const assert = require("assert/strict");
const cp = require("child_process");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const root = path.resolve(__dirname, "..");
const output = path.join(root, ".tmp", "rename-migration-e2e");
fs.mkdirSync(output, { recursive: true });
const dir = fs.mkdtempSync(path.join(output, "run-"));
const home = path.join(dir, "home");
const oldStates = path.join(home, ".codex", "statusbar", "state.d");
const newStates = path.join(home, ".agent-status-bar", "state.d");
const codexHooks = path.join(home, ".codex", "hooks.json");
const claudeSettings = path.join(home, ".claude", "settings.json");
const env = { ...process.env, HOME: home, CFFIXED_USER_HOME: home,
  AGENT_STATUSBAR_DISABLE_AUTO_LAUNCH: "1", AGENT_STATUSBAR_DISABLE_SELF_REPAIR: "1" };
for (const key of Object.keys(env)) {
  if (/^(AGENT_STATUSBAR|CODEX_STATUSBAR)_/.test(key) && !["AGENT_STATUSBAR_DISABLE_AUTO_LAUNCH", "AGENT_STATUSBAR_DISABLE_SELF_REPAIR"].includes(key)) delete env[key];
}
const results = [];
const report = { generatedAt: new Date().toISOString(), dir, home, results };
function writeJSON(file, value) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value, null, 2)); }
function readJSON(file) { return JSON.parse(fs.readFileSync(file)); }
function run(command, args, options = {}) {
  const value = cp.spawnSync(command, args, { cwd: root, env, encoding: "utf8", timeout: 120000, ...options });
  assert.equal(value.status, 0, value.error?.message || value.stdout + value.stderr);
  return value.stdout;
}
function check(name, action) {
  try { action(); results.push({ name, passed: true }); console.log(`PASS ${name}`); }
  catch (error) { results.push({ name, passed: false, error: error.stack }); console.error(`FAIL ${name}\n${error.stack}`); }
}
const now = Date.now() / 1000;
const originalHooks = { customSetting: { keep: true }, hooks: { Stop: [{ matcher: "", hooks: [
  { type: "command", command: "/old/codex-status-writer.js Stop" },
  { type: "command", command: "echo keep-user-hook >&2", timeout: 19 },
] }], SessionStart: [{ hooks: [{ type: "command", command: "/old/codex-lifecycle-writer.js SessionStart" }] }] } };
writeJSON(codexHooks, originalHooks);
writeJSON(claudeSettings, { ...originalHooks, model: "keep-model" });
const seed = (id, state, provider = "codex", label = "", age = 0) => ({ sessionId: id, state, provider, label,
  threadName: id + " — " + "A long session title 标题 ".repeat(8), project: "Project", ts: now - age,
  transcript: path.join(home, "isolated-transcript.jsonl"),
  hostSessionId: provider === "claude" ? "local_11111111-1111-4111-8111-111111111111" : "",
  startedAt: now - 20, turnId: "migration-turn", entrypoint: provider === "claude" ? "claude-desktop" : "codex-desktop" });
for (const [id, state, provider, label, age] of [
  ["thinking", "thinking", "codex", "Thinking", 0], ["claude-tool", "tool", "claude", "Running cmd", 0],
  ["permission", "permission", "codex", "Awaiting permission", 0], ["claude-input", "needs_input", "claude", "Needs input", 0],
  ["done", "done", "codex", "", 0], ["idle", "idle", "codex", "", 0],
  ["hidden", "idle", "codex", "", 14400], ["expired", "thinking", "codex", "Thinking", 8 * 86400],
  ["collision", "idle", "codex", "Old title", 0],
]) writeJSON(path.join(oldStates, id + ".json"), seed(id, state, provider, label, age));
fs.writeFileSync(path.join(oldStates, "corrupt.json"), "{partial");
fs.symlinkSync(path.join(oldStates, "thinking.json"), path.join(oldStates, "symlink.json"));
writeJSON(path.join(newStates, "collision.json"), { ...seed("collision", "idle"), threadName: "New version wins" });
const oldHash = () => Object.fromEntries(fs.readdirSync(oldStates).sort().map(file => [file,
  crypto.createHash("sha256").update(fs.readFileSync(path.join(oldStates, file))).digest("hex")]));
const beforeStates = oldHash();
const commands = settings => Object.values(settings.hooks || {}).flatMap(groups => groups.flatMap(group => group.hooks || [])).map(hook => hook.command || "");

check("installer replaces old hooks for both providers and preserves user entries", () => {
  run(process.execPath, ["scripts/install-agent-statusbar.js"]);
  for (const file of [codexHooks, claudeSettings]) {
    const value = readJSON(file), all = commands(value);
    assert.ok(all.some(command => command.includes("agent-status-writer.js")));
    assert.ok(all.some(command => command.includes("agent-lifecycle-writer.js")));
    assert.ok(all.filter(command => command.includes("agent-") && command.includes("writer.js")).every(command => command.includes(path.join(home, ".agent-status-bar", "bin")) && !command.includes("--app-path")));
    assert.ok(!all.some(command => command.includes("codex-status-writer.js") || command.includes("codex-lifecycle-writer.js")));
    assert.ok(all.includes("echo keep-user-hook >&2"));
    assert.deepEqual(value.customSetting, originalHooks.customSetting);
    assert.equal(readJSON(file + ".bak-agent-status-bar").hooks.Stop[0].hooks[0].command, "/old/codex-status-writer.js Stop");
  }
  assert.equal(readJSON(claudeSettings).model, "keep-model");
  const before = fs.readFileSync(claudeSettings, "utf8");
  run(process.execPath, ["scripts/install-agent-statusbar.js"]);
  assert.equal(fs.readFileSync(claudeSettings, "utf8"), before);
});
check("new default state root and old environment overrides both work", () => {
  const payload = JSON.stringify({ session_id: "environment-test", transcript_path: path.join(home, "transcript.jsonl") });
  run(process.execPath, ["scripts/agent-status-writer.js", "UserPromptSubmit"], { input: payload });
  assert.equal(readJSON(path.join(newStates, "environment-test.json")).state, "thinking");
  const legacyDir = path.join(dir, "legacy-override"), currentDir = path.join(dir, "new-override");
  run(process.execPath, ["scripts/agent-status-writer.js", "UserPromptSubmit"], { input: payload, env: { ...env, CODEX_STATUSBAR_DIR: legacyDir } });
  assert.ok(fs.existsSync(path.join(legacyDir, "state.d", "environment-test.json")));
  run(process.execPath, ["scripts/agent-status-writer.js", "UserPromptSubmit"], { input: payload,
    env: { ...env, CODEX_STATUSBAR_DIR: legacyDir, AGENT_STATUSBAR_DIR: currentDir } });
  assert.ok(fs.existsSync(path.join(currentDir, "state.d", "environment-test.json")));
  fs.unlinkSync(path.join(newStates, "environment-test.json"));
});
check("production native migration and menu rendering use only the temporary HOME", () => {
  const appSource = fs.readFileSync(path.join(root, "Sources", "main.swift"), "utf8");
  function block(signature) {
    const start = appSource.indexOf(signature);
    assert.ok(start >= 0, signature);
    let position = appSource.indexOf("{", start), depth = 1;
    while (depth && ++position < appSource.length) {
      if (appSource[position] === "{") depth++;
      if (appSource[position] === "}") depth--;
    }
    assert.equal(depth, 0, signature);
    return appSource.slice(start, position + 1);
  }
  const menuFunctions = ["header(_", "menuSnapshots(_", "addSessionsSection(to", "visibleMenuSessions()", "isDisplayableSession(_", "isSuppressedSession(_",
    "refreshOpenMenuRows(codexRunning:", "configureSessionRow(_", "sessionRowTime(_", "sessionName(for", "sessionTimer(for",
    "surfaceTag(for", "isDesktopSession(_", "priority(of", "presentationStartedAt(for", "activateSession(_"];
  const source = `
import AppKit
import Foundation
final class PreviewCanvas: NSView {
    override func draw(_ dirtyRect: NSRect) { NSColor.windowBackgroundColor.setFill(); dirtyRect.fill() }
}
final class MenuReplayController {
${block("    enum State:")}
${block("    struct Session {")}
    let statusMenu = NSMenu()
    var sessions: [String: Session] = [:]
    var sessionMenuItems: [(item: NSMenuItem, id: String)] = []
    var sessionSectionItemCount = 0
    var displayedSections: [MenuSessionSection] = []
    var menuSectionOrder: [MenuSessionSection] = []
    var menuOpeningGrouping: SessionMenuGrouping = .project
    var menuOpeningSorting: SessionMenuSort = .prompt
    var displayedSummary = ""
    var sessionMenuWidth: CGFloat = 420
    var sessionMenuTimeWidth: CGFloat = 74
    var completionNotices = CompletionNoticeState()
    func markCompletionRead(_ id: String) { completionNotices.unread[id] = nil }
    let applicationIcons = ApplicationIconStore(load: { _ in nil })
    let taskTimingStore = TaskTimingStore()
    let defaultThreadName = "Unknown"
    let hideIdleAfter: Double = 3600
    var claudeThreadMetadata: [String: ClaudeSessionMetadata] = [:]
    var threadMetadata: [String: ThreadMetadata] = [:]
    func refreshEffectiveSessionStates(codexRunning: Bool) {}
    var indexedSessionIds: Set<String> = []
    func isArchivedThread(_ session: Session) -> Bool { false }
    func isDeletedThread(_ session: Session) -> Bool { false }
    func isDisappearedClaudeSession(_ session: Session) -> Bool { false }
    func isHiddenSideChatMenuSession(_ session: Session, now: Double) -> Bool { false }
    func isCodexDesktopProcess(pid: Int32) -> Bool { false }
    func openSession(_ session: Session) {}
    func elapsed(_ seconds: Int) -> String { "\\(seconds)s" }
${menuFunctions.map(name => block("    func " + name)).join("\n")}
}
@main struct Replay {
    static func main() throws {
        let home = ${JSON.stringify(home)}
        guard NSHomeDirectory() == home else { fatalError("Temporary HOME was not honored; refusing preference writes") }
        let directory = ${JSON.stringify(dir)}
        let oldStates = ${JSON.stringify(oldStates)}
        let newStates = ${JSON.stringify(newStates)}
        var checks: [[String: Any]] = []
        func check(_ value: Bool, _ name: String) { checks.append(["name": name, "passed": value]) }
        let first = StateDirectoryMigrator.migrateIfNeeded(sourceDirectory: oldStates, targetDirectory: newStates, now: ${now})
        check(first.errors.isEmpty && first.copied == 7, "valid states copied and invalid, symlink and existing states skipped")
        check(!FileManager.default.fileExists(atPath: newStates + "/expired.json"), "expired state skipped")
        check(!FileManager.default.fileExists(atPath: newStates + "/corrupt.json"), "corrupt state skipped")
        let collision = try JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: newStates + "/collision.json"))) as! [String: Any]
        check(collision["threadName"] as? String == "New version wins", "destination state wins")
        let second = StateDirectoryMigrator.migrateIfNeeded(sourceDirectory: oldStates, targetDirectory: newStates, now: ${now})
        check(second.alreadyMigrated && second.copied == 0, "state migration is idempotent")
        let blocked = directory + "/blocked"
        try Data("file".utf8).write(to: URL(fileURLWithPath: blocked))
        let failed = StateDirectoryMigrator.migrateIfNeeded(sourceDirectory: oldStates, targetDirectory: blocked + "/state.d")
        check(!failed.errors.isEmpty, "migration failure returns without throwing or blocking startup")
        try FileManager.default.removeItem(atPath: blocked)
        let retry = StateDirectoryMigrator.migrateIfNeeded(sourceDirectory: oldStates, targetDirectory: blocked + "/state.d", now: ${now})
        check(retry.errors.isEmpty && retry.copied == 8, "failed migration can retry")
        let oldDomain = "gaobo.gl.codex-status-bar", newDomain = "gaobo.gl.agent-status-bar"
        let preferencesDirectory = URL(fileURLWithPath: home + "/Library/Preferences")
        try FileManager.default.createDirectory(at: preferencesDirectory, withIntermediateDirectories: true)
        func readDomain(_ domain: String) -> [String: Any]? {
            guard let data = try? Data(contentsOf: preferencesDirectory.appendingPathComponent(domain + ".plist")) else { return nil }
            return (try? PropertyListSerialization.propertyList(from: data, format: nil)) as? [String: Any]
        }
        func writeDomain(_ domain: String, _ values: [String: Any]) throws {
            try PropertyListSerialization.data(fromPropertyList: values, format: .xml, options: 0)
                .write(to: preferencesDirectory.appendingPathComponent(domain + ".plist"), options: .atomic)
        }
        var legacy: [String: Any] = ["showTimer": false, "showStatusText": true, "playNotificationSounds": false,
            "hideIdleAfter": 3600.0, "iconStyle": "codex", "selectedPetId": "legacy-pet",
            "NSStatusItem Preferred Position main-status-item-v1": 99,
            "NSStatusItem Visible main-status-item-v1": false, "globalShortcutEnabled": true]
        try writeDomain(oldDomain, legacy)
        try writeDomain(newDomain, ["selectedPetId": "new-pet"])
        var preferenceError: String?
        func migratePreferences() {
            LegacyPreferenceMigrator.migrateIfNeeded(currentDomainName: newDomain, readDomain: readDomain,
                writeValue: { key, value in
                    var current = readDomain(newDomain) ?? [:]
                    current[key] = value
                    do { try writeDomain(newDomain, current) } catch { preferenceError = error.localizedDescription }
                })
        }
        migratePreferences()
        check(preferenceError == nil, "temporary plist store accepted preference migration writes")
        let preferences = readDomain(newDomain)!
        check(preferences["showTimer"] as? Bool == false && preferences["playNotificationSounds"] as? Bool == false, "appearance and behavior preferences migrated")
        check(preferences["iconStyle"] == nil, "obsolete icon style is not migrated")
        check(preferences["selectedPetId"] as? String == "new-pet", "current preference wins")
        check(preferences["globalShortcutEnabled"] == nil && !preferences.keys.contains(where: { $0.hasPrefix("NSStatusItem") }), "shortcut and status item placement excluded")
        legacy["showTimer"] = true
        try writeDomain(oldDomain, legacy)
        migratePreferences()
        check(readDomain(newDomain)?["showTimer"] as? Bool == false, "preference migration is idempotent")
        let petPlan = PreferenceMigrationRules.makePlan(legacyDomains: [["iconStyle": "pet", "selectedPetId": "pet"]], currentDomain: [:])
        check(petPlan.valuesToWrite.isEmpty, "obsolete Pet preferences are not migrated")
        check(RuntimeEnvironment.dataRoot(home: home, environment: [:]) == home + "/.agent-status-bar", "native default path renamed")
        check(RuntimeEnvironment.value("DIR", environment: ["CODEX_STATUSBAR_DIR": "legacy"]) == "legacy", "native old environment compatible")
        check(RuntimeEnvironment.value("DIR", environment: ["CODEX_STATUSBAR_DIR": "legacy", "AGENT_STATUSBAR_DIR": "new"]) == "new", "native new environment wins")
        check(LegacyApplicationRules.shouldTerminate(bundleIdentifier: oldDomain, appName: "", executableName: "", pid: 1, currentPid: 2), "old status bar is selected for graceful exit")
        check(!LegacyApplicationRules.shouldTerminate(bundleIdentifier: "com.openai.codex", appName: "Codex.app", executableName: "Codex", pid: 1, currentPid: 2), "Codex provider is never selected for exit")
        check(!LegacyApplicationRules.shouldTerminate(bundleIdentifier: oldDomain, appName: "", executableName: "", pid: 2, currentPid: 2), "current process is never selected for exit")
        _ = NSApplication.shared
        var objects: [[String: Any]] = []
        for file in try FileManager.default.contentsOfDirectory(atPath: newStates).sorted() where file.hasSuffix(".json") {
            let object = try JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: newStates + "/" + file))) as! [String: Any]
            if !SessionStateRules.shouldHideSession(effectiveState: object["state"] as! String,
                lastActivityAt: SessionStateRules.activityTimestamp(in: object), now: ${now}, visibilityAfter: 3600) { objects.append(object) }
        }
        let snapshots = objects.map { MenuSessionSnapshot(id: $0["sessionId"] as! String, project: $0["project"] as? String ?? "", state: $0["state"] as! String) }
        let sections = SessionMenuRules.sections(snapshots)
        check(SessionMenuRules.summary(snapshots) == "2 Running · 1 Needs auth · 1 Needs input", "summary counts visible migrated sessions")
        check(!sections.contains { $0.title == "Needs You" }, "attention sessions share fixed project sections")
        let orderedIds = sections.flatMap(\\.ids)
        check(orderedIds.count == Set(orderedIds).count && Set(orderedIds) == Set(snapshots.map(\\.id)), "sections contain each visible session exactly once")
        check(SessionMenuRules.summary([]) == "All idle" && SessionMenuRules.summary([MenuSessionSnapshot(id: "rest", project: "", state: "done")]) == "All idle", "empty and resting menus say All idle")
        check(SessionMenuRules.applicationBundleId(provider: "claude") == "com.anthropic.claudefordesktop" &&
              SessionMenuRules.applicationBundleId(provider: "codex") == "com.openai.codex", "installed application icons remain the only source")
        check(SessionMenuRules.surfaceTag(provider: "codex", desktop: false, cli: false).isEmpty,
              "unknown surfaces do not acquire a CLI label")
        check(SessionMenuRules.surfaceTag(provider: "codex", desktop: false, cli: true) == "CLI",
              "terminal surfaces retain a CLI label")
        let controller = MenuReplayController()
        controller.sessions = Dictionary(uniqueKeysWithValues: objects.map { object in
            let id = object["sessionId"] as! String
            return (id, MenuReplayController.Session(json: object, id: id))
        })
        controller.addSessionsSection(to: controller.statusMenu)
        controller.statusMenu.addItem(NSMenuItem(title: "Keep options", action: nil, keyEquivalent: ""))
        check(controller.displayedSummary == "2 Running · 1 Needs auth · 1 Needs input" && controller.statusMenu.items.first?.view is SessionSummaryView, "production menu puts summary first")
        let rowIds = controller.sessionMenuItems.map(\\.id)
        check(rowIds == SessionMenuRules.sections(controller.menuSnapshots(controller.visibleMenuSessions())).flatMap(\\.ids), "production rows follow prompt-ordered project groups")
        check(rowIds.count == Set(rowIds).count, "production menu does not duplicate pinned rows")
        controller.sessions["permission"]?.effectiveState = .idle
        controller.refreshOpenMenuRows(codexRunning: true)
        check(controller.displayedSummary == "2 Running · 1 Needs input", "open menu refresh updates summary and sections")
        check(controller.statusMenu.items.last?.title == "Keep options", "live section rebuild preserves option items")
        controller.sessions["claude-input"]?.effectiveState = .done
        controller.refreshOpenMenuRows(codexRunning: true)
        check(!controller.displayedSections.contains(where: { $0.title == "Needs You" }), "Needs You disappears after both requests settle")
        check(controller.sessionMenuItems.count == rowIds.count, "live attention transitions keep each row once")
        var iconLoads = 0
        let icons = ApplicationIconStore(load: { _ in iconLoads += 1; return NSImage(size: NSSize(width: 16, height: 16)) })
        _ = icons.image(provider: "claude"); _ = icons.image(provider: "claude")
        check(iconLoads == 1, "installed source icon is cached")
        var misses = 0
        let missing = ApplicationIconStore(load: { _ in misses += 1; return nil })
        _ = missing.image(provider: "codex"); _ = missing.image(provider: "codex")
        check(misses == 1, "missing source app lookup is cached")
        _ = NSApplication.shared
        let previewObjects = objects + [
            ["state": "compacting", "provider": "claude", "label": "Compacting", "threadName": "Manual compaction"],
            ["state": "subagent", "provider": "codex", "label": "Subagent", "threadName": "Parallel agent"],
        ]
        let previewIcon = NSImage(size: NSSize(width: 16, height: 16), flipped: false) { rect in
            NSColor.systemPurple.setFill()
            NSBezierPath(roundedRect: rect, xRadius: 3, yRadius: 3).fill()
            return true
        }
        var rowEvidence: [[String: Any]] = []
        for (theme, appearanceName) in [("light", NSAppearance.Name.aqua), ("dark", NSAppearance.Name.darkAqua)] {
            let canvas = PreviewCanvas(frame: NSRect(x: 0, y: 0, width: 840, height: CGFloat(previewObjects.count * 24)))
            canvas.appearance = NSAppearance(named: appearanceName)
            for (index, object) in previewObjects.enumerated() {
                let state = object["state"] as! String, provider = object["provider"] as? String ?? "codex"
                let status = SessionMenuRules.status(state: state)
                let timer: String? = ["thinking", "tool", "compacting"].contains(state) ? "12m 34s" : nil
                for selected in [false, true] {
                    let row = SessionRowView(id: "row", width: 420)
                    row.frame.origin = NSPoint(x: selected ? 420 : 0, y: CGFloat(index * 24))
                    canvas.addSubview(row)
                    row.configure(name: object["threadName"] as! String, timer: timer, provider: provider,
                        sourceIcon: state == "tool" ? previewIcon : nil, status: status, isCLI: state == "thinking")
                    row.setHover(selected)
                    row.layoutSubtreeIfNeeded()
                    let fields = row.subviews.compactMap { $0 as? NSTextField }
                    let nameField = fields.first { $0.stringValue == object["threadName"] as! String }!
                    let dot = row.subviews.compactMap { $0 as? SessionStatusDotView }.first!
                    check(row.frame.height == 24 && !fields.contains(where: { $0.stringValue == status.text }), "\\(theme) \\(state) compact row has no status text field")
                    check(row.toolTip == status.text, "\\(theme) \\(state) full status is available in tooltip")
                    if let timerField = fields.first(where: { $0.stringValue == "12m 34s" }) {
                        check(nameField.frame.maxX < timerField.frame.minX && nameField.frame.midY == timerField.frame.midY, "\\(theme) \\(state) single-line title and timer do not overlap")
                    }
                    let resting = state == "idle" || state == "done"
                    let expectedTone: SessionRowStatus.Tone = state == "permission" ? .red : state == "needs_input" ? .orange : resting ? .none : .blue
                    let expectedColor: NSColor? = state == "permission" ? .systemRed : state == "needs_input" ? .systemOrange : resting ? nil : .systemBlue
                    check(status.tone == expectedTone && dot.color == expectedColor && dot.isHidden == resting, "\\(theme) \\(state) dot uses readable selected color=\\(selected)")
                    check(dot.frame == NSRect(x: SessionMenuRules.contentInset + 10, y: 2, width: 9, height: 9), "\\(theme) \\(state) dot overlays source bottom-right")
                    if let expectedColor {
                        let pixels = dot.bitmapImageRepForCachingDisplay(in: dot.bounds)!
                        canvas.appearance?.performAsCurrentDrawingAppearance {
                            dot.cacheDisplay(in: dot.bounds, to: pixels)
                            func matches(_ actual: NSColor?, _ expected: NSColor) -> Bool {
                                guard let actual = actual?.usingColorSpace(.deviceRGB), let target = expected.usingColorSpace(.deviceRGB) else { return false }
                                return abs(actual.redComponent - target.redComponent) < 0.06 && abs(actual.greenComponent - target.greenComponent) < 0.06 && abs(actual.blueComponent - target.blueComponent) < 0.06 && actual.alphaComponent > 0.9
                            }
                            check(matches(pixels.colorAt(x: pixels.pixelsWide / 2, y: pixels.pixelsHigh / 2), expectedColor), "\\(theme) \\(state) rendered dot pixels retain color selected=\\(selected)")
                            check(matches(pixels.colorAt(x: pixels.pixelsWide / 2, y: 1), selected ? .white : .windowBackgroundColor), "\\(theme) \\(state) rendered ring is white only while selected=\\(selected)")
                        }
                    }
                    rowEvidence.append(["theme": theme, "state": state, "selected": selected, "tone": status.tone.rawValue, "tooltip": row.toolTip ?? "", "height": row.frame.height])
                    if state == "tool" {
                        let image = row.subviews.compactMap { $0 as? NSImageView }.first!
                        check(image.image != nil && image.frame.intersects(dot.frame) && row.subviews.firstIndex(of: image)! < row.subviews.firstIndex(of: dot)!, "\\(theme) tool dot overlays a loaded source icon")
                    } else {
                        check(fields.contains(where: { $0.stringValue == SessionMenuRules.sourceAbbreviation(provider: provider) && !$0.isHidden }), "\\(theme) \\(state) missing icon has readable source abbreviation")
                    }
                    if selected { check(nameField.textColor == .selectedMenuItemTextColor, "\\(theme) selection uses readable text color") }
                }
            }
            let bitmap = canvas.bitmapImageRepForCachingDisplay(in: canvas.bounds)!
            canvas.appearance?.performAsCurrentDrawingAppearance { canvas.cacheDisplay(in: canvas.bounds, to: bitmap) }
            try bitmap.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: directory + "/menu-" + theme + ".png"))
        }
        let native: [String: Any] = ["checks": checks, "rows": rowEvidence, "preferences": preferences, "copied": first.copied,
            "summary": SessionMenuRules.summary(snapshots), "sections": sections.map { ["title": $0.title, "ids": $0.ids] as [String: Any] }]
        try JSONSerialization.data(withJSONObject: native, options: [.prettyPrinted, .sortedKeys]).write(to: URL(fileURLWithPath: directory + "/native.json"))
        if checks.contains(where: { $0["passed"] as? Bool == false }) { exit(1) }
    }
}
`;
  const sourcePath = path.join(dir, "Replay.swift");
  assert.ok(!source.includes("UserDefaults("), "native replay must not use system preference domains");
  fs.writeFileSync(sourcePath, source);
  const sources = ["RuntimeEnvironment", "PreferenceMigrationRules", "PreferenceMigrator", "StateMigrationStore",
    "SessionStateRules", "TranscriptStateRules", "SessionMenuRules", "MenuViews", "ApplicationIconStore",
    "TaskTimingStore", "ClaudeSessionMetadataStore", "ClaudeSessionMetadataRules", "ThreadMetadataStore", "SessionVisibilityRules", "StatusBarTitleRules", "CompletionNoticeRules", "NotificationSoundRules", "StatusBarIconRules", "ApplicationStatusIconRenderer"];
  run("/usr/bin/swiftc", [...sources.map(name => path.join(root, "Sources", name + ".swift")), sourcePath,
    "-o", path.join(dir, "native-replay"), "-framework", "Cocoa"]);
  const native = cp.spawnSync(path.join(dir, "native-replay"), [], { env, encoding: "utf8", timeout: 60000 });
  if (fs.existsSync(path.join(dir, "native.json"))) report.native = readJSON(path.join(dir, "native.json"));
  assert.equal(native.status, 0, native.stderr || JSON.stringify(report.native?.checks.filter(item => !item.passed)));
  assert.deepEqual(oldHash(), beforeStates, "legacy state files must remain unchanged");
});
check("uninstall removes both marker generations without touching user hooks", () => {
  run(process.execPath, ["scripts/uninstall-agent-statusbar.js"]);
  for (const file of [codexHooks, claudeSettings]) {
    const all = commands(readJSON(file));
    assert.deepEqual(all, ["echo keep-user-hook >&2"]);
  }
  assert.equal(fs.existsSync(path.join(home, ".agent-status-bar", "bin")), false);
  assert.equal(fs.existsSync(path.join(home, ".agent-status-bar", "hook-runtimes")), false);
});
report.passed = results.every(item => item.passed);
writeJSON(path.join(dir, "report.json"), report);
writeJSON(path.join(output, "latest.json"), report);
console.log(`Report: ${path.join(dir, "report.json")}`);
if (!report.passed) process.exitCode = 1;
