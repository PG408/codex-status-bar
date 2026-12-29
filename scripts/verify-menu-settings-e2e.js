#!/usr/bin/env node
// 失败方式：汇总漏掉权限/输入切换；分组/排序改变；相对时间误用 Prompt 时间；长标题遮挡时间；
// 自适应行宽遗漏、字体测量不一致、屏幕上限漏算、打开期间横跳、计时增长溢出、Quit 截断；
// 浅深色标签不可读；设置仍有嵌套菜单；控件选择关闭父菜单或未保存；
// Never 语义丢失；快捷键冲突不显示；Reset/目录/录制入口断开；旧 Pet 偏好继续生效。
// 截图验收风险：标签末字裁切、非 key 菜单开关失色、时间文字像素右边缘错位、组标题基线不齐、页脚分隔间距与圆心偏移。
// 使用真实 writer、完整生产控制器和原生菜单视图；偏好、状态与报告全部放在临时 HOME。
// 分组/排序风险：默认行为漂移、状态顺序被活动覆盖、目录合并回归、打开时重排、设置未持久化；
// 对齐风险：把字段框当成文字起点、忽略单元格内边距、选中背景边界不同、Settings 标签重复内缩。
const assert = require("assert/strict");
const cp = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const root = path.resolve(__dirname, "..");
const output = path.join(root, ".tmp/menu-settings-e2e");
fs.mkdirSync(output, { recursive: true });
const dir = fs.mkdtempSync(path.join(output, "run-"));
const home = path.join(dir, "home");
const dataRoot = path.join(home, ".agent-status-bar");
const env = { ...process.env, HOME: home, CFFIXED_USER_HOME: home, AGENT_STATUSBAR_DIR: dataRoot,
  AGENT_STATUSBAR_DISABLE_AUTO_LAUNCH: "1", AGENT_STATUSBAR_DISABLE_SELF_REPAIR: "1",
  CODEX_SESSION_INDEX_PATH: path.join(home, ".codex/session_index.jsonl") };
delete env.CLAUDECODE;
const now = Date.now() / 1000;
const fixtures = [["run", "codex", "thinking", 0], ["auth", "codex", "permission", 0],
  ["input", "claude", "needs_input", 0], ["done", "claude", "done", 0],
  ["recent", "codex", "idle", 10], ["minutes", "codex", "idle", 300],
  ["hours", "codex", "idle", 7200], ["days", "codex", "idle", 259200], ["fallback", "codex", "idle", 120]];
fs.mkdirSync(path.dirname(env.CODEX_SESSION_INDEX_PATH), { recursive: true });
fs.writeFileSync(env.CODEX_SESSION_INDEX_PATH, fixtures.filter(f => f[1] === "codex").map(f => JSON.stringify({ id: f[0] })).join("\n"));
function run(command, args, extra = {}) {
  const result = cp.spawnSync(command, args, { cwd: root, env, encoding: "utf8", timeout: 180000, ...extra });
  assert.equal(result.status, 0, result.error?.message || result.stdout + result.stderr);
  return result.stdout;
}
const ids = {};
for (const [id, provider, state, age] of fixtures) {
  const host = "local_" + crypto.randomUUID();
  const hookEnv = { ...env, ...(provider === "claude" ? { CLAUDE_CODE_ENTRYPOINT: "claude-desktop", CLAUDE_CODE_HOST_SESSION_ID: host } : {}) };
  const name = "A deliberately long session title 长标题 ".repeat(6);
  if (provider === "claude") {
    const metadata = path.join(home, "Library/Application Support/Claude/claude-code-sessions/account/org", host + ".json");
    fs.mkdirSync(path.dirname(metadata), { recursive: true });
    fs.writeFileSync(metadata, JSON.stringify({ sessionId: host, cliSessionId: id, title: name }));
  }
  const payload = { session_id: id, prompt_id: "turn-" + id, turn_id: "turn-" + id, session_title: name,
    cwd: "/projects/agent-status-bar", transcript_path: path.join(dir, id + ".jsonl") };
  fs.writeFileSync(payload.transcript_path, "");
  function event(event, fields = {}) {
    run(process.execPath, ["scripts/agent-status-writer.js", event, "--provider", provider], { env: hookEnv, input: JSON.stringify({ ...payload, ...fields }) });
  }
  event("UserPromptSubmit");
  if (state === "permission") event("PermissionRequest", { tool_name: "Bash", tool_use_id: "permission-tool" });
  else if (state === "needs_input") event("PreToolUse", { tool_name: "AskUserQuestion", tool_use_id: "question" });
  else if (["done", "idle"].includes(state)) event("Stop");
  const key = provider === "claude" ? "claude-" + host : id;
  ids[id] = key;
  const file = path.join(dataRoot, "state.d", key + ".json");
  const value = JSON.parse(fs.readFileSync(file));
  Object.assign(value, { threadName: name, project: "agent-status-bar", entrypoint: provider === "claude" ? "claude-desktop" : "codex-desktop",
    lastPromptAt: now - age - 30, lastActivityAt: now - age, ts: now - age, pid: process.pid });
  if (id === "fallback") { delete value.lastActivityAt; value.lastPromptAt = now - 900; }
  fs.writeFileSync(file, JSON.stringify(value));
}
const main = fs.readFileSync(path.join(root, "Sources/main.swift"), "utf8");
function block(signature) {
  const start = main.indexOf(signature); assert.ok(start >= 0, signature);
  let end = main.indexOf("{", start), depth = 1;
  while (depth && ++end < main.length) { if (main[end] === "{") depth++; if (main[end] === "}") depth--; }
  assert.equal(depth, 0); return main.slice(start, end + 1);
}
const initialization = block("    override init()");
const restore = initialization.slice(initialization.indexOf("        let defaults = UserDefaults.standard"), initialization.indexOf("        installStatusMenu()"));
let controller = main.slice(main.indexOf("final class StatusController"), main.lastIndexOf("\nRuntimeEnvironment.clearInheritedAgentEnvironment()"));
controller = controller.replace(initialization, "    override init() { super.init()\n" + restore + "\n globalShortcut = GlobalShortcutPreferences.load()\n }");
controller = controller.replace(block("    @objc func setSessionShortcut()"), "    @objc func setSessionShortcut() { shortcutRequests += 1 }");
controller = controller.replace(block("    @objc func revealStateFile()"), "    @objc func revealStateFile() { directoryRequests += 1 }");
controller = controller.replace(block("    func playSystemSound(named"), "    func playSystemSound(named name: String) {} ");
controller = controller.replace(block("    func codexDesktopProcessExists("), "    func codexDesktopProcessExists(now: Double = Date().timeIntervalSince1970) -> Bool { true }");
controller = controller.replace(block("    func claudeDesktopProcessExists("), "    func claudeDesktopProcessExists(now: Double = Date().timeIntervalSince1970) -> Bool { true }");
controller = controller.replace(block("    func menuScreenVisibleWidth("), "    func menuScreenVisibleWidth() -> CGFloat { replayScreenWidth }");
controller = controller.replace("var menuLayoutFrozen = false", "var menuLayoutFrozen = false; var replayScreenWidth: CGFloat = 2000");
controller = controller.replace("private static let mainStatusItemAutosaveName", "var shortcutRequests = 0; var directoryRequests = 0\n    private static let mainStatusItemAutosaveName");
assert.ok(!controller.includes("IconStyle") && !controller.includes("loadPets") && !controller.includes("selectedPetId"));
const source = `
import Cocoa
import Darwin
final class UserDefaults {
    static let standard = UserDefaults()
    let path = ${JSON.stringify(path.join(home, "settings.plist"))}
    func values() -> [String: Any] {
        guard let data = FileManager.default.contents(atPath: path) else { return [:] }
        return (try? PropertyListSerialization.propertyList(from: data, format: nil)) as? [String: Any] ?? [:]
    }
    func object(forKey key: String) -> Any? { values()[key] }
    func bool(forKey key: String) -> Bool { object(forKey: key) as? Bool ?? false }
    func double(forKey key: String) -> Double { (object(forKey: key) as? NSNumber)?.doubleValue ?? 0 }
    func string(forKey key: String) -> String? { object(forKey: key) as? String }
    func persistentDomain(forName name: String) -> [String: Any]? { nil }
    func set(_ value: Any, forKey key: String) {
        var data = values(); data[key] = value
        try! PropertyListSerialization.data(fromPropertyList: data, format: .binary, options: 0).write(to: URL(fileURLWithPath: path), options: .atomic)
    }
    func removeObject(forKey key: String) {
        var data = values(); data.removeValue(forKey: key)
        try! PropertyListSerialization.data(fromPropertyList: data, format: .binary, options: 0).write(to: URL(fileURLWithPath: path), options: .atomic)
    }
}
final class TrackingObserver: NSObject, NSMenuDelegate {
    var closed = false
    func menuDidClose(_ menu: NSMenu) { closed = true }
}
final class ReferenceSwatch: NSView {
    var color: NSColor = .clear
    override func draw(_ dirtyRect: NSRect) { color.setFill(); bounds.fill() }
}
${controller}
@main struct Replay {
    static func main() throws {
        _ = NSApplication.shared
        guard NSHomeDirectory() == ${JSON.stringify(home)} else { fatalError("Temporary HOME not honored") }
        let directory = ${JSON.stringify(dir)}
        let ids = ${JSON.stringify(ids)}
        var checks: [[String: Any]] = []
        var evidence: [[String: Any]] = []
        var measurements: [[String: Any]] = []
        func check(_ value: Bool, _ name: String) {
            checks.append(["name": name, "passed": value]); print((value ? "PASS " : "FAIL ") + name)
        }
        let preferences = UserDefaults.standard
        preferences.set(604800.0, forKey: "hideIdleAfter")
        preferences.set("pet", forKey: "iconStyle"); preferences.set("obsolete-pet", forKey: "selectedPetId")
        let c = StatusController()
        func choose(_ view: SettingsPanelView, _ action: SettingsPanelAction, _ value: SettingsChoiceValue?,
                    cancel: String? = nil, keyboard: Bool = false, accessibilityOption: Bool = false, onOpen: ((SettingsChoicePanel) -> Void)? = nil) {
            func execute() {
                let timer = Timer(timeInterval: 0.03, repeats: false) { _ in
                    guard let popup = view.choicePanel, let window = view.window else {
                        check(false, "choice panel appears while native menu tracks " + action.rawValue); view.dismissChoices(); return
                    }
                    let choices = SettingsPanelRules.choices(for: action)
                    check(popup.choices == choices && popup.buttons.count == choices.count, "choice panel lists every option " + action.rawValue)
                    let selected = SettingsPanelRules.selectedValue(for: action, state: c.settingsPanelState())
                    check(popup.buttons.enumerated().filter { $0.element.state == .on }.map { choices[$0.offset].value } == [selected!],
                          "choice panel checkmark matches current value " + action.rawValue)
                    let anchor = view.buttons[action]!.frame
                    let selectedRow = popup.buttons.first { $0.state == .on }!
                    let desiredY = anchor.midY - selectedRow.frame.midY
                    let clampedY = max(8, min(desiredY, view.bounds.height-8-popup.bounds.height))
                    check(abs(popup.frame.minY-clampedY) < 0.01,
                          "selected row overlaps value row or shifts only to fit edges " + action.rawValue)
                    check(abs((popup.frame.minY+selectedRow.frame.midY)-anchor.midY) < 0.01 || abs(desiredY-clampedY) > 0,
                          "selected option is vertically aligned whenever space permits " + action.rawValue)
                    check(popup.buttons.allSatisfy { CompactMenuText.width($0.title, font: $0.font!) <= $0.bounds.width-32 }
                        && popup.frame.minX >= 0 && popup.frame.maxX <= view.bounds.width && popup.frame.minY >= 0 && popup.frame.maxY <= view.bounds.height,
                          "option text fits panel and panel fits unchanged Settings width " + action.rawValue)
                    check(popup.buttons.allSatisfy { !$0.isFlipped }, "CoreText choice labels use upright drawing coordinates " + action.rawValue)
                    let backing = popup.bitmapImageRepForCachingDisplay(in: popup.bounds)!
                    popup.cacheDisplay(in: popup.bounds, to: backing)
                    let sx = CGFloat(backing.pixelsWide)/popup.bounds.width, sy = CGFloat(backing.pixelsHigh)/popup.bounds.height
                    check(backing.colorAt(x: Int(2*sx), y: Int(16*sy))!.alphaComponent > 0.99,
                          "option panel has opaque backing over underlying settings " + action.rawValue)
                    check(view.buttons[action]!.accessibilityRole() == .popUpButton && popup.buttons.allSatisfy { $0.accessibilityLabel() == $0.title },
                          "selection trigger and options retain accessible roles and labels " + action.rawValue)
                    onOpen?(popup)
                    func key(_ code: UInt16, _ text: String) {
                        NSApp.postEvent(NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
                            windowNumber: window.windowNumber, context: nil, characters: text, charactersIgnoringModifiers: text, isARepeat: false, keyCode: code)!, atStart: false)
                    }
                    if cancel == "escape" { key(53, "\\u{1b}"); return }
                    let point: NSPoint
                    if cancel == "outside" { point = view.convert(NSPoint(x: 2, y: 2), to: nil) }
                    else {
                        let index = choices.firstIndex { $0.value == value }!
                        if accessibilityOption { check(popup.buttons[index].accessibilityPerformPress(), "accessible option press selects value " + action.rawValue); return }
                        if keyboard {
                            let steps = (index-popup.focusedIndex+choices.count)%choices.count
                            for _ in 0..<steps { key(125, "\\u{f701}") }
                            key(36, "\\r"); return
                        }
                        let button = popup.buttons[index]
                        point = button.convert(NSPoint(x: button.bounds.midX, y: button.bounds.midY), to: nil)
                    }
                    for type in [NSEvent.EventType.leftMouseDown, .leftMouseUp] {
                        NSApp.postEvent(NSEvent.mouseEvent(with: type, location: point, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
                            windowNumber: window.windowNumber, context: nil, eventNumber: 0, clickCount: 1, pressure: 1)!, atStart: false)
                    }
                }
                RunLoop.main.add(timer, forMode: .eventTracking)
                if keyboard { check(view.buttons[action]!.accessibilityPerformPress(), "accessible activation opens choice " + action.rawValue) }
                else { view.buttons[action]!.performClick(nil) }
                timer.invalidate()
                check(view.choicePanel == nil && view.window?.isVisible == true, "choice closes while Settings stays visible " + action.rawValue)
            }
            if view.window?.isVisible == true { execute(); return }
            let menu = NSMenu(); menu.autoenablesItems = false
            let item = NSMenuItem(); item.view = view; menu.addItem(item)
            let observer = TrackingObserver(); menu.delegate = observer
            let open = Timer(timeInterval: 0.03, repeats: false) { _ in
                execute(); check(!observer.closed, "selection does not cancel tracked parent menu " + action.rawValue)
                menu.cancelTrackingWithoutAnimation()
            }
            let failsafe = Timer(timeInterval: 2, repeats: false) { _ in view.dismissChoices(); menu.cancelTrackingWithoutAnimation() }
            RunLoop.main.add(open, forMode: .eventTracking); RunLoop.main.add(failsafe, forMode: .eventTracking)
            menu.popUp(positioning: nil, at: NSPoint(x: 500, y: 500), in: nil)
            failsafe.invalidate()
        }
        check(c.menuGrouping == .project && c.menuSorting == .prompt, "missing preferences retain project and recent-input defaults")
        preferences.set("invalid", forKey: "sessionMenuGrouping"); preferences.set("invalid", forKey: "sessionMenuSorting")
        check(StatusController().menuGrouping == .project && StatusController().menuSorting == .prompt, "invalid grouping and sort preferences fall back to defaults")
        preferences.removeObject(forKey: "sessionMenuGrouping"); preferences.removeObject(forKey: "sessionMenuSorting")
        c.menuNeedsUpdate(c.statusMenu)
        let done = ids["done"]!
        c.completionNotices.unread[done] = UnreadCompletion(turnId: c.sessions[done]!.notificationTurnId, completedAt: ${now})
        c.refreshOpenMenuRows(codexRunning: true)
        check(c.statusMenu.items.suffix(2).map(\\.title) == ["Settings", "Quit Agent Status Bar"], "first layer ends with only Settings and Quit")
        check(c.statusMenu.items.last?.keyEquivalent == "q" && c.statusMenu.items.last?.keyEquivalentModifierMask == .command, "Quit retains Command Q")
        let submenu = c.statusMenu.items.first { $0.title == "Settings" }!.submenu!
        let panel = submenu.items.first!.view as! SettingsPanelView
        check(submenu.numberOfItems == 1 && submenu.items.allSatisfy { $0.submenu == nil } && panel.frame.width == 260,
              "Settings is one 260pt custom view without nested menus")
        check(c.settingsPanelState().version != "—" && !c.settingsPanelState().version.isEmpty, "Settings reads existing application version without changing it")
        check(c.sessionMenuWidth == 560 && c.statusMenu.items.compactMap(\\.view).allSatisfy { $0.frame.width == c.sessionMenuWidth }, "long content stops at 560pt and every custom view shares width")
        // 经真实状态栏图标连续打开两次：内容变窄后，菜单窗口必须立即变窄，不能沿用上次宽度。
        c.menuDidClose(c.statusMenu); c.installStatusMenu()
        for (screen, expected) in [(CGFloat(2000), CGFloat(560)), (1000, 400)] {
            c.replayScreenWidth = screen
            var opened: CGFloat = 0
            let probe = Timer(timeInterval: 0.3, repeats: false) { _ in
                opened = c.statusMenu.items.compactMap(\\.view).first?.window?.contentView?.bounds.width ?? 0
                c.statusMenu.cancelTrackingWithoutAnimation()
            }
            RunLoop.main.add(probe, forMode: .common)
            c.statusItem.button!.performClick(nil)
            RunLoop.main.run(until: Date().addingTimeInterval(0.5))
            check(opened == expected && c.sessionMenuWidth == expected, "status item menu reopens at current content width " + String(describing: opened))
        }
        c.menuNeedsUpdate(c.statusMenu)
        check(c.sessionMenuWidth == 400, "screen visible width limits menu to forty percent")
        c.menuDidClose(c.statusMenu); c.replayScreenWidth = 2000; c.menuNeedsUpdate(c.statusMenu)
        let tags = (c.statusMenu.items.first!.view as! SessionSummaryView).subviews.compactMap { $0 as? SessionSummaryTagView }
        check(tags.map { $0.summaryTag.text } == ["1 Running", "1 Done", "1 Needs auth", "1 Needs input"], "summary has separate nonzero state labels")
        check(SessionMenuRules.summaryTags([]) == [MenuSummaryTag(text: "All idle", tone: .none)], "empty summary has one gray All idle tag")
        let rowById = Dictionary(uniqueKeysWithValues: c.sessionMenuItems.map { ($0.id, $0.item.view as! SessionRowView) })
        for (key, text) in [("recent", "now"), ("minutes", "5m"), ("hours", "2h"), ("days", "3d"), ("fallback", "2m")] {
            let fields = rowById[ids[key]!]!.subviews.compactMap { $0 as? NSTextField }
            check(fields.contains { $0.stringValue == text }, "production row relative time " + key + " = " + text)
        }
        check(rowById[ids["run"]!]!.subviews.compactMap { $0 as? NSTextField }.contains { $0.stringValue.hasSuffix("s") && !$0.isHidden }, "running row retains its elapsed timer")
        check(c.displayedSections.flatMap(\\.ids) == c.sessionMenuItems.map(\\.id), "project grouping and prompt ordering still drive rows")
        for (action, key) in [(SettingsPanelAction.timer, "showTimer"), (.sessionName, "showSessionName"), (.statusText, "showStatusText"), (.sounds, "playNotificationSounds")] {
            let control = panel.switches[action]!
            _ = control.sendAction(control.action, to: control.target)
            let saved = preferences.bool(forKey: key)
            let restored = StatusController().settingsPanelState()
            let value = action == .timer ? restored.timer : action == .sessionName ? restored.sessionName : action == .statusText ? restored.statusText : restored.sounds
            check(control.state == (saved ? .on : .off) && value == saved, "native switch applies and persists " + key)
        }
        for option in SettingsPanelRules.noticeOptions.reversed() {
            choose(panel, .noticeDuration, .seconds(option.value))
            let saved = preferences.double(forKey: "completionNoticeDuration")
            check(StatusController().completionNoticeDuration == option.value && saved == option.value && panel.buttons[.noticeDuration]!.title == option.title, "notice choice persists " + String(saved))
        }
        for option in SettingsPanelRules.idleOptions {
            choose(panel, .hideIdle, .seconds(option.value))
            let saved = preferences.double(forKey: "hideIdleAfter")
            check(c.hideIdleAfter == option.value && saved == option.value && panel.buttons[.hideIdle]!.title == option.title, "idle choice persists " + String(saved))
        }
        for grouping in SessionMenuGrouping.allCases {
            choose(panel, .grouping, .grouping(grouping))
            let restored = StatusController()
            check(restored.menuGrouping == c.menuGrouping && preferences.string(forKey: "sessionMenuGrouping") == c.menuGrouping.rawValue
                && c.menuGrouping == grouping && panel.buttons[.grouping]!.title == c.menuGrouping.title, "Group by choice applies and persists " + c.menuGrouping.rawValue)
            check(c.displayedSections == SessionMenuRules.sections(c.menuSnapshots(c.visibleMenuSessions()), grouping: c.menuGrouping, sort: c.menuSorting) && c.displayedSections.flatMap(\\.ids) == c.sessionMenuItems.map(\\.id), "grouping setting rebuilds open menu " + grouping.rawValue)
        }
        for sorting in SessionMenuSort.allCases {
            choose(panel, .sorting, .sorting(sorting), keyboard: true)
            check(StatusController().menuSorting == c.menuSorting && preferences.string(forKey: "sessionMenuSorting") == c.menuSorting.rawValue,
                  "Sort by keyboard choice applies and persists " + c.menuSorting.rawValue)
            check(c.displayedSections == SessionMenuRules.sections(c.menuSnapshots(c.visibleMenuSessions()), grouping: c.menuGrouping, sort: c.menuSorting) && c.displayedSections.flatMap(\\.ids) == c.sessionMenuItems.map(\\.id), "sort setting rebuilds open menu " + sorting.rawValue)
        }
        for action in [SettingsPanelAction.noticeDuration, .hideIdle, .grouping, .sorting] {
            for cancel in ["escape", "outside"] {
                let before = preferences.values()
                choose(panel, action, nil, cancel: cancel)
                check(NSDictionary(dictionary: preferences.values()).isEqual(to: before), cancel + " cancels without preference changes " + action.rawValue)
            }
        }
        choose(panel, .grouping, .grouping(.project), accessibilityOption: true); choose(panel, .sorting, .sorting(.prompt))
        panel.buttons[.shortcut]!.performClick(nil)
        check(c.shortcutRequests == 1, "Shortcut opens existing recorder entry")
        c.shortcutRegistered = false; panel.configure(c.settingsPanelState())
        check(panel.buttons[.shortcut]!.title == "Unavailable" && panel.buttons[.shortcut]!.contentTintColor == .systemRed, "shortcut registration failure is red in panel")
        panel.buttons[.stateFolder]!.performClick(nil)
        check(c.directoryRequests == 1, "State folder invokes existing reveal action")
        let migration = PreferenceMigrationRules.makePlan(legacyDomains: [["iconStyle": "pet", "selectedPetId": "legacy"]], currentDomain: [:])
        check(migration.valuesToWrite.isEmpty && preferences.string(forKey: "iconStyle") == "pet" && c.icon(for: .idle, frame: 0).isTemplate == false,
              "old Pet preferences are ignored and not migrated; provider image stays active")
        check(!panel.subviews.contains { $0 is NSVisualEffectView }, "Settings has no full-row selection material")
        func bitmap(_ view: NSView) -> NSBitmapImageRep {
            view.layoutSubtreeIfNeeded()
            let image = view.bitmapImageRepForCachingDisplay(in: view.bounds)!
            view.effectiveAppearance.performAsCurrentDrawingAppearance { view.cacheDisplay(in: view.bounds, to: image) }
            let converted = image.converting(to: .sRGB, renderingIntent: .default) ?? image
            converted.size = image.size
            return converted
        }
        func saveChoiceScreenshot(_ view: NSView, _ filename: String) {
            let raw = bitmap(view)
            let image = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: raw.pixelsWide, pixelsHigh: raw.pixelsHigh,
                bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
            image.size = view.bounds.size
            var background = NSColor.windowBackgroundColor
            view.effectiveAppearance.performAsCurrentDrawingAppearance { background = NSColor.windowBackgroundColor.usingColorSpace(.sRGB)! }
            let bytes = image.bitmapData!
            for y in 0..<raw.pixelsHigh { for x in 0..<raw.pixelsWide {
                let color = raw.colorAt(x: x, y: y)!.usingColorSpace(.sRGB)!, alpha = raw.colorAt(x: x, y: y)!.alphaComponent
                let offset = y*image.bytesPerRow+x*4
                for (index, pair) in [(color.redComponent, background.redComponent), (color.greenComponent, background.greenComponent), (color.blueComponent, background.blueComponent)].enumerated() {
                    bytes[offset+index] = UInt8(max(0, min(255, ((pair.0*alpha+pair.1*(1-alpha))*255).rounded())))
                }
                bytes[offset+3] = 255
            } }
            try! image.retagging(with: .sRGB)!.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: directory+"/"+filename))
            evidence.append(["file": filename, "width": view.bounds.width, "height": view.bounds.height])
        }
        func close(_ a: NSColor, _ b: NSColor) -> Bool {
            let a = a.usingColorSpace(.sRGB)!, b = b.usingColorSpace(.sRGB)!
            return abs(a.redComponent-b.redComponent) < 0.08 && abs(a.greenComponent-b.greenComponent) < 0.08 && abs(a.blueComponent-b.blueComponent) < 0.08
        }
        func coloredPixels(_ image: NSBitmapImageRep, color: NSColor) -> Int {
            var count = 0
            for y in 0..<image.pixelsHigh { for x in 0..<image.pixelsWide {
                if let pixel = image.colorAt(x: x, y: y), pixel.alphaComponent > min(0.5, color.alphaComponent * 0.5), close(pixel, color) { count += 1 }
            } }
            return count
        }
        func renderedColor(_ color: NSColor, in host: NSView) -> NSColor {
            let reference = ReferenceSwatch(frame: NSRect(x: 0, y: 0, width: 8, height: 8))
            reference.color = color; reference.appearance = host.effectiveAppearance
            host.addSubview(reference)
            let image = bitmap(reference)
            let result = image.colorAt(x: image.pixelsWide / 2, y: image.pixelsHigh / 2)!.usingColorSpace(.sRGB)!
            reference.removeFromSuperview()
            return result
        }
        func visibleTextPixels(_ view: NSView) -> Int {
            let image = bitmap(view)
            var background = NSColor.windowBackgroundColor
            view.effectiveAppearance.performAsCurrentDrawingAppearance { background = NSColor.windowBackgroundColor.usingColorSpace(.deviceRGB)! }
            var count = 0
            for y in 0..<image.pixelsHigh { for x in 0..<image.pixelsWide {
                guard let pixel = image.colorAt(x: x, y: y)?.usingColorSpace(.deviceRGB) else { continue }
                let alpha = pixel.alphaComponent
                let contrast = max(abs(pixel.redComponent-background.redComponent), abs(pixel.greenComponent-background.greenComponent), abs(pixel.blueComponent-background.blueComponent)) * alpha
                if contrast > 0.08 { count += 1 }
            } }
            return count
        }
        func ink(_ view: NSView) -> (bounds: NSRect, pixels: Int) {
            let image = bitmap(view)
            var minX = image.pixelsWide, minY = image.pixelsHigh, maxX = -1, maxY = -1, count = 0
            for y in 0..<image.pixelsHigh { for x in 0..<image.pixelsWide {
                if image.colorAt(x: x, y: y)!.alphaComponent > 0.05 {
                    minX = min(minX, x); minY = min(minY, y); maxX = max(maxX, x); maxY = max(maxY, y); count += 1
                }
            } }
            guard count > 0 else { return (.zero, 0) }
            let sx = view.bounds.width / CGFloat(image.pixelsWide), sy = view.bounds.height / CGFloat(image.pixelsHigh)
            return (NSRect(x: CGFloat(minX)*sx, y: CGFloat(minY)*sy, width: CGFloat(maxX-minX+1)*sx, height: CGFloat(maxY-minY+1)*sy), count)
        }
        func textInset(_ field: NSTextField) -> CGFloat {
            (field.cell!.cellSize.width - (field.stringValue as NSString).size(withAttributes: [.font: field.font!]).width) / 2
        }
        func descendants(_ view: NSView) -> [NSView] { [view] + view.subviews.flatMap(descendants) }
        let initialFiles = try FileManager.default.contentsOfDirectory(atPath: c.stateDir).filter { $0.hasSuffix(".json") }
        let initialStates = try Dictionary(uniqueKeysWithValues: initialFiles.map {
            ($0, try Data(contentsOf: URL(fileURLWithPath: c.stateDir + "/" + $0)))
        })
        let mixedNames = ["run": "[CC] agent-status-bar", "auth": "权限 Auth test", "input": "输入 Input 需要确认",
            "done": "Unread 完成需读", "recent": "A normal title with words", "minutes": "CLI mixed 中英文"]
        let groupKeys = ["run", "auth", "input", "done", "recent", "minutes"]
        let groupProjects = ["run": "Beta", "auth": "Alpha", "input": "Alpha", "done": "Beta", "recent": "Gamma", "minutes": "Gamma"]
        let activityRanks = ["run": 20, "auth": 10, "input": 30, "done": 60, "recent": 40, "minutes": 50]
        func scenarioName(_ key: String, _ scenario: String) -> String {
            if scenario == "user-title" { return "[CC] agent-status-bar" }
            if scenario == "mixed" || scenario.hasPrefix("group-") { return mixedNames[key] ?? "Short title" }
            return "Review"
        }
        for scenario in ["long", "summary", "mixed", "user-title", "short", "group-project-prompt", "group-project-activity",
                         "group-status-prompt", "group-status-activity", "group-none-prompt", "group-none-activity"] {
            if scenario != "long" {
                let files = try FileManager.default.contentsOfDirectory(atPath: c.stateDir).filter { $0.hasSuffix(".json") }
                for file in files { try FileManager.default.removeItem(atPath: c.stateDir + "/" + file) }
                for (file, data) in initialStates {
                    let url = URL(fileURLWithPath: c.stateDir + "/" + file)
                    if scenario == "short" && ![ids["run"]! + ".json", ids["recent"]! + ".json"].contains(file) { continue }
                    if scenario == "user-title" && file != ids["run"]! + ".json" { continue }
                    var value = try JSONSerialization.jsonObject(with: data) as! [String: Any]
                    let key = ids.first { $0.value + ".json" == file }!.key
                    if scenario.hasPrefix("group-") && !groupKeys.contains(key) { continue }
                    value["threadName"] = scenarioName(key, scenario); value["project"] = "app"
                    if scenario.hasPrefix("group-") {
                        value["project"] = groupProjects[key]!
                        value["lastPromptAt"] = Date().timeIntervalSince1970 - 100 + Double(60-groupKeys.firstIndex(of: key)!*10)
                        value["lastActivityAt"] = Date().timeIntervalSince1970 - 100 + Double(activityRanks[key]!)
                        value["ts"] = Date().timeIntervalSince1970
                    }
                    if scenario == "mixed" && key == "minutes" { value["entrypoint"] = "cli"; value["termProgram"] = "Apple_Terminal" }
                    try JSONSerialization.data(withJSONObject: value).write(to: url, options: .atomic)
                }
                let metadata = FileManager.default.enumerator(atPath: c.claudeMetadataPath)
                while let file = metadata?.nextObject() as? String {
                    guard file.hasSuffix(".json") else { continue }
                    let url = URL(fileURLWithPath: c.claudeMetadataPath + "/" + file)
                    var value = try JSONSerialization.jsonObject(with: Data(contentsOf: url)) as! [String: Any]
                    value["title"] = scenarioName(value["cliSessionId"] as? String ?? "", scenario)
                    try JSONSerialization.data(withJSONObject: value).write(to: url, options: .atomic)
                }
                if scenario.hasPrefix("group-") {
                    let parts = scenario.split(separator: "-")
                    let grouping = SessionMenuGrouping(rawValue: String(parts[1]))!, sorting = SessionMenuSort(rawValue: String(parts[2]))!
                    let settings = c.makeSettingsPanel()
                    choose(settings, .grouping, .grouping(grouping))
                    choose(settings, .sorting, .sorting(sorting))
                }
                c.menuDidClose(c.statusMenu); c.menuNeedsUpdate(c.statusMenu)
                if scenario == "summary" || scenario == "mixed" || scenario.hasPrefix("group-") { c.completionNotices.unread[done] = UnreadCompletion(turnId: c.sessions[done]!.notificationTurnId, completedAt: ${now}) }
                c.menuDidClose(c.statusMenu); c.menuNeedsUpdate(c.statusMenu)
            }
            if scenario.hasPrefix("group-") {
                let prompt = c.menuSorting == .prompt
                let expected: [[String]]
                switch c.menuGrouping {
                case .project: expected = prompt ? [["run", "done"], ["auth", "input"], ["recent", "minutes"]]
                    : [["done", "run"], ["minutes", "recent"], ["input", "auth"]]
                case .status: expected = prompt ? [["auth", "input"], ["run"], ["done"], ["recent", "minutes"]]
                    : [["input", "auth"], ["run"], ["done"], ["minutes", "recent"]]
                case .none: expected = [prompt ? groupKeys : ["done", "minutes", "recent", "input", "run", "auth"]]
                }
                check(c.displayedSections.map(\\.ids) == expected.map { $0.map { ids[$0]! } }, scenario + " actual production six-way grouping and sorting result")
                if c.menuGrouping == .status {
                    check(c.displayedSections.map(\\.title) == ["Needs You", "Running", "Done", "Other"], scenario + " fixed state group order")
                    let onlyDone = c.menuSnapshots(c.visibleMenuSessions()).filter { $0.id == done }
                    check(SessionMenuRules.sections(onlyDone, grouping: .status, sort: c.menuSorting).map(\\.title) == ["Done"], "status grouping omits empty groups")
                }
                check(c.statusMenu.items.compactMap { $0.view as? SessionGroupHeaderView }.count == (c.menuGrouping == .none ? 0 : expected.count),
                      scenario + " flat mode removes only group headers")
            }
            if scenario == "summary" {
                let views = (c.statusMenu.items.first!.view as! SessionSummaryView).subviews
                let tagsWidth = SessionMenuRules.contentInset + views.map { $0.frame.width }.reduce(0, +) + CGFloat(views.count-1)*6 + 14
                check(views.count == 4 && c.sessionMenuWidth == ceil(tagsWidth) && c.sessionMenuWidth > 260 && c.sessionMenuWidth < 560,
                      "four summary tags determine width when all titles are short")
            }
            if scenario == "short" { check(c.sessionMenuWidth == 260, "short titles fit at the 260pt lower bound") }
            if scenario == "user-title" || scenario == "mixed" {
                check(c.sessionMenuWidth < 560 && c.statusMenu.size.width == c.sessionMenuWidth,
                      scenario + " content fits below cap and native menu matches calculated width")
            }
            check(c.sessionMenuWidth >= c.nativeMenuItemsWidth(font: c.statusMenu.font), scenario + " native Settings arrow and Quit Command Q fit without truncation")
            measurements.append(["scenario": scenario, "width": c.sessionMenuWidth, "timeColumn": c.sessionMenuTimeWidth,
                "nativeItemsWidth": c.nativeMenuItemsWidth(font: c.statusMenu.font)])
        for (theme, appearance) in [("light", NSAppearance.Name.aqua), ("dark", NSAppearance.Name.darkAqua)] {
            c.menuDidClose(c.statusMenu)
            c.menuNeedsUpdate(c.statusMenu)
            c.refreshOpenMenuRows(codexRunning: true)
            let menu = c.statusMenu
            menu.appearance = NSAppearance(named: appearance)
            for item in menu.items { item.view?.appearance = menu.appearance }
            let summary = menu.items.first!.view as! SessionSummaryView
            for tag in summary.subviews.compactMap({ $0 as? SessionSummaryTagView }) {
                var expected = NSColor.secondaryLabelColor
                tag.effectiveAppearance.performAsCurrentDrawingAppearance { expected = (SessionStatusDrawing.color(tag.summaryTag.tone) ?? .secondaryLabelColor).usingColorSpace(.sRGB)! }
                expected = renderedColor(expected, in: tag)
                check(coloredPixels(bitmap(tag), color: expected) > 3, theme + " summary label has state-colored pixels " + tag.summaryTag.text)
                let reference = CompactMenuTextField(labelWithString: tag.summaryTag.text)
                reference.font = tag.label.font; reference.textColor = tag.label.textColor; reference.appearance = tag.effectiveAppearance
                reference.frame = NSRect(x: 0, y: 0, width: tag.label.frame.width + 50, height: tag.label.frame.height)
                let actual = ink(tag.label), full = ink(reference)
                check(abs(actual.bounds.width-full.bounds.width) < 0.6 && actual.pixels == full.pixels,
                      theme + " summary complete glyph pixels match unconstrained text " + tag.summaryTag.text)
                check(tag.frame.width == tag.label.intrinsicContentSize.width + 12 && tag.label.frame.minX == 6 && tag.label.frame.maxX == tag.bounds.maxX-6,
                      theme + " summary has measured width and symmetric padding " + tag.summaryTag.text)
            }
            let groupViews = menu.items.compactMap { $0.view as? SessionGroupHeaderView }
            for group in groupViews {
                group.layoutSubtreeIfNeeded()
                let fields = group.subviews.compactMap { $0 as? NSTextField }
                check(fields[1].alignment == .right && abs(fields[1].frame.maxX - (c.sessionMenuWidth-14)) < 0.1 && fields[0].frame.maxX < fields[1].frame.minX,
                      theme + " project count right aligned with reserved title space")
                check(visibleTextPixels(fields[1]) > 0, theme + " project count has visible muted pixels")
                let title = fields[0] as! CompactMenuTextField, count = fields[1] as! CompactMenuTextField
                check(title.font == count.font && abs(title.frame.minY+title.textBaseline-count.frame.minY-count.textBaseline) < 0.01,
                      theme + " project name and count share font and drawn baseline")
            }
            var timeRights: [CGFloat] = []
            var timeFonts: [NSFont] = []
            for (item, id) in c.sessionMenuItems {
                let row = item.view as! SessionRowView
                row.layoutSubtreeIfNeeded()
                let fields = row.subviews.compactMap { $0 as? NSTextField }
                let title = fields[0], time = fields[1]
                check(row.frame.width == c.sessionMenuWidth && title.frame.maxX + 24 <= time.frame.minX && title.lineBreakMode == .byTruncatingTail,
                      theme + " adaptive row reserves title time gap " + id)
                let titleWidth = SessionRowView.requiredTitleWidth(title)
                if scenario == "long" { check(titleWidth > title.frame.width, theme + " long title uses tail truncation at upper limit " + id) }
                if ["short", "user-title", "mixed"].contains(scenario) {
                    check(titleWidth <= title.frame.width, theme + " " + scenario + " cell padding and complete title fit " + id)
                }
                check(visibleTextPixels(time) > 0, theme + " time has visible pixels " + id)
                timeRights.append(time.frame.minX + ink(time).bounds.maxX)
                timeFonts.append(time.font!)
            }
            check(timeRights.max()!-timeRights.min()! <= 0.6, theme + " running and relative time glyphs share right pixel column")
            check(timeFonts.allSatisfy { $0 == timeFonts[0] && $0.pointSize == 11 }, theme + " running and relative times share font size and weight")
            measurements.append(["theme": theme, "timeGlyphRightMin": timeRights.min()!, "timeGlyphRightMax": timeRights.max()!])
            func capture(_ target: NSMenu, filename: String, click: Bool) {
                let observer = TrackingObserver(); target.delegate = observer
                target.appearance = NSAppearance(named: appearance)
                for item in target.items { item.view?.appearance = target.appearance }
                let timer = Timer(timeInterval: 0.15, repeats: false) { _ in
                    @MainActor func verifyFrozenLayout() {
                        let frozen = c.sessionMenuWidth, timeWidth = c.sessionMenuTimeWidth
                        let openingOrder = c.displayedSections
                        let window = target.items.compactMap(\\.view).first?.window
                        let original = c.sessions[ids["run"]!]!
                        var changed = original
                        changed.threadName = String(repeating: "W", count: 200)
                        changed.mainStartedAt = Date().timeIntervalSince1970 - 35999
                        changed.startedAt = changed.mainStartedAt
                        changed.lastPromptAt = Date().timeIntervalSince1970 + 100
                        changed.lastActivityAt = changed.lastPromptAt
                        c.sessions[changed.id] = changed
                        c.refreshOpenMenuRows(codexRunning: true)
                        check(c.displayedSections == openingOrder, theme + " " + scenario + " prompt activity and state changes preserve open order")
                        if let row = c.sessionMenuItems.first(where: { $0.id == changed.id })?.item.view as? SessionRowView {
                            let time = row.subviews.compactMap { $0 as? NSTextField }[1]
                            let full = CompactMenuTextField(labelWithString: time.stringValue)
                            full.font = time.font; full.textColor = time.textColor; full.appearance = row.effectiveAppearance
                            full.frame = NSRect(x: 0, y: 0, width: time.frame.width+50, height: time.frame.height)
                            check(time.stringValue.hasPrefix("599m") || time.stringValue.hasPrefix("600m"), theme + " production timer grows to hours " + scenario)
                            check(CompactMenuText.width(time.stringValue, font: time.font!) <= time.frame.width
                                && abs(ink(time).bounds.width-ink(full).bounds.width) <= 1 && time.frame.maxX <= frozen-12,
                                  theme + " grown timer renders complete glyphs within reserved column " + scenario)
                        } else { check(false, "running row remains available") }
                        changed.state = .permission; changed.mainState = .permission; changed.effectiveState = .permission
                        c.sessions[changed.id] = changed
                        c.refreshOpenMenuRows(codexRunning: true)
                        check(c.sessionMenuWidth == frozen && c.sessionMenuTimeWidth == timeWidth && target.minimumWidth == frozen
                            && target.items.compactMap(\\.view).allSatisfy { $0.frame.width == frozen } && window?.contentView?.bounds.width == frozen,
                            theme + " title timer state and summary refresh keep opened menu width frozen " + scenario)
                        let summary = target.items.first!.view as! SessionSummaryView
                        check(summary.subviews.allSatisfy { $0.frame.minX >= SessionMenuRules.contentInset && $0.frame.maxX <= frozen-14 },
                              theme + " new summary labels remain within frozen width " + scenario)
                        c.sessions[original.id] = original; c.refreshOpenMenuRows(codexRunning: true)
                        if scenario.hasPrefix("group-") {
                            var arrived = original
                            arrived.id = "arrived"; arrived.sessionId = "arrived"
                            c.indexedSessionIds.insert(arrived.id); c.sessions[arrived.id] = arrived
                            c.refreshOpenMenuRows(codexRunning: true)
                            let beforeIds = openingOrder.flatMap(\\.ids)
                            let afterIds = c.sessionMenuItems.map(\\.id)
                            check(afterIds.contains("arrived") && afterIds.filter { $0 != "arrived" } == beforeIds,
                                  theme + " " + scenario + " newly visible row preserves existing relative order")
                            c.sessions["arrived"] = nil; c.indexedSessionIds.remove("arrived")
                            let restingId = ids["recent"]!, resting = c.sessions[ids["recent"]!]!
                            c.sessions[restingId]?.lastActivityAt = Date().timeIntervalSince1970 - 604801
                            c.refreshOpenMenuRows(codexRunning: true)
                            check(c.sessionMenuItems.map(\\.id) == beforeIds.filter { $0 != restingId },
                                  theme + " " + scenario + " idle visibility still removes expired row without reordering others")
                            c.sessions[restingId] = resting; c.refreshOpenMenuRows(codexRunning: true)
                        }
                    }
                    if click, let view = target.items.first?.view as? SettingsPanelView {
                        let before = c.completionNoticeDuration
                        let option = SettingsPanelRules.noticeOptions.first { $0.value != before }!
                        choose(view, .noticeDuration, .seconds(option.value))
                        check(c.completionNoticeDuration == option.value && !observer.closed, theme + " option selection applies inside tracking menu without closing it")
                    }
                    if let content = target.items.compactMap(\\.view).first?.window?.contentView {
                        if !click {
                            let native = descendants(content).compactMap { $0 as? NSTextField }.filter { ["Settings", "Quit Agent Status Bar"].contains($0.stringValue) }
                            let starts = native.map { $0.convert($0.bounds, to: content).minX + textInset($0) }
                            check(starts.count == 2 && starts.allSatisfy { abs($0-SessionMenuRules.contentInset) < 0.01 },
                                  theme + " " + scenario + " measured native title origins equal shared content inset")
                            measurements.append(["theme": theme, "scenario": scenario, "nativeTitleOrigins": starts])
                            let summary = target.items.first!.view as! SessionSummaryView
                            check(summary.subviews.first!.frame.minX == starts[0], theme + " summary edge aligns with native title origin")
                            for item in target.items {
                                if let group = item.view as? SessionGroupHeaderView {
                                    let field = group.subviews.compactMap { $0 as? CompactMenuTextField }.first!
                                    check(field.frame.minX + CompactMenuText.horizontalInset == starts[0], theme + " project or state heading aligns with native title")
                                }
                                if let header = item.view as? MenuSectionHeaderView {
                                    let field = header.subviews.compactMap { $0 as? NSTextField }.first!
                                    check(field.frame.minX + textInset(field) == starts[0], theme + " Sessions heading aligns with native title")
                                }
                            }
                            c.sessionMenuWidth = content.bounds.width - 0.5
                            c.reconcileMenuWidth(target)
                            check(c.sessionMenuWidth == content.bounds.width,
                                  theme + " " + scenario + " native width corrects fractional model discrepancy")
                            for (item, id) in c.sessionMenuItems {
                                let row = item.view as! SessionRowView
                                row.layoutSubtreeIfNeeded()
                                let title = row.subviews.compactMap { $0 as? NSTextField }[0]
                                check(row.subviews.compactMap { $0 as? NSImageView }.first!.frame.minX == starts[0],
                                      theme + " source icon frame aligns with native title " + id)
                                check(row.bounds.width == c.sessionMenuWidth && row.bounds.width == content.bounds.width,
                                      theme + " " + scenario + " actual tracked menu and row bounds share width " + id)
                                if scenario != "long" {
                                    check(SessionRowView.requiredTitleWidth(title) <= title.frame.width,
                                          theme + " " + scenario + " native tracked title has no ellipsis " + id)
                                }
                            }
                        }
                        if let view = target.items.first?.view as? SettingsPanelView {
                            for action in [SettingsPanelAction.noticeDuration, .hideIdle, .grouping, .sorting] {
                                let value = view.buttons[action] as! SettingsValueButton
                                value.layoutSubtreeIfNeeded()
                                let pixels = ink(value.indicator)
                                // NSBitmapImageRep 原点在左上，值按钮原点在左下。
                                let symbolY = value.indicator.frame.maxY-pixels.bounds.midY
                                check(value.indicator.image != nil && pixels.pixels > 0 && pixels.bounds.height <= 10,
                                      theme + " value uses small rendered SF Symbol " + action.rawValue)
                                check(abs(symbolY-value.valueInkCenterY) <= 0.75,
                                      theme + " SF Symbol pixels align to value text visual center " + action.rawValue)
                                check(value.indicator.contentTintColor == .secondaryLabelColor && !value.title.contains("⌄"),
                                      theme + " indicator uses secondary color without text chevron " + action.rawValue)
                                let indicatorPoint = value.convert(NSPoint(x: value.indicator.frame.midX, y: value.indicator.frame.midY), to: view)
                                check(value.hitTest(indicatorPoint) === value, theme + " clicking SF Symbol targets value button " + action.rawValue)
                                measurements.append(["theme": theme, "setting": action.rawValue, "symbolCenterY": symbolY,
                                    "textCenterY": value.valueInkCenterY, "symbolHeight": pixels.bounds.height])
                            }
                            let labels = view.subviews.compactMap { $0 as? NSTextField }.filter { ["Menu bar", "Timer", "Notices", "List", "Group by", "Sort by"].contains($0.stringValue) }
                            check(labels.count == 6 && labels.allSatisfy { abs($0.frame.minX+textInset($0)-SessionMenuRules.contentInset) < 0.01 },
                                  theme + " Settings headings and option labels share native text origin")
                            check(content.window?.isKeyWindow == false, theme + " settings is tested in non-key menu window")
                            var accent = NSColor.controlAccentColor
                            view.effectiveAppearance.performAsCurrentDrawingAppearance { accent = NSColor.controlAccentColor.usingColorSpace(.sRGB)! }
                            accent = renderedColor(accent, in: view)
                            for (action, control) in view.switches {
                                let controlBitmap = bitmap(control)
                                let count = coloredPixels(controlBitmap, color: accent)
                                if control.state == .on {
                                    let sampled = controlBitmap.colorAt(x: controlBitmap.pixelsWide / 4, y: controlBitmap.pixelsHigh / 2)!.usingColorSpace(.sRGB)!
                                    measurements.append(["theme": theme, "switch": action.rawValue, "accentPixels": count,
                                        "accent": [accent.redComponent, accent.greenComponent, accent.blueComponent],
                                        "sampled": [sampled.redComponent, sampled.greenComponent, sampled.blueComponent, sampled.alphaComponent]])
                                }
                                check(control.state == .on ? count > 10 : count == 0,
                                      theme + " switch accent on gray off in non-key menu " + action.rawValue)
                            }
                            let footer = view.subviews.filter { $0 is CompactMenuTextField || $0 is MenuFooterButton || $0 is MenuFooterSeparator }.sorted { $0.frame.minX < $1.frame.minX }
                            let gaps = zip(footer, footer.dropFirst()).map { $1.frame.minX - $0.frame.maxX }
                            check(footer.count == 5 && gaps.allSatisfy { abs($0-8) < 0.01 } && footer.allSatisfy { $0.frame.midY == footer[0].frame.midY },
                                  theme + " footer measured widths and uniform eight-point gaps")
                            for dot in footer.compactMap({ $0 as? MenuFooterSeparator }) {
                                let pixels = ink(dot)
                                check(abs(pixels.bounds.midY-dot.bounds.midY) <= 0.5, theme + " footer separator pixels vertically centered")
                            }
                        }
                        let raw = bitmap(content)
                        // 菜单的振动材质由 WindowServer 合成；缓存位图保留透明度，在对应外观背景上合成截图。
                        let image = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: raw.pixelsWide, pixelsHigh: raw.pixelsHigh,
                            bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
                        image.size = content.bounds.size
                        var background = NSColor.windowBackgroundColor
                        content.effectiveAppearance.performAsCurrentDrawingAppearance { background = NSColor.windowBackgroundColor.usingColorSpace(.sRGB)! }
                        let pixels = image.bitmapData!
                        func byte(_ component: CGFloat) -> UInt8 { UInt8(max(0, min(255, (component * 255).rounded()))) }
                        for y in 0..<raw.pixelsHigh { for x in 0..<raw.pixelsWide {
                            let pixel = raw.colorAt(x: x, y: y)!.usingColorSpace(.sRGB)!
                            let alpha = pixel.alphaComponent
                            let offset = y * image.bytesPerRow + x * 4
                            pixels[offset] = byte(pixel.redComponent * alpha + background.redComponent * (1-alpha))
                            pixels[offset + 1] = byte(pixel.greenComponent * alpha + background.greenComponent * (1-alpha))
                            pixels[offset + 2] = byte(pixel.blueComponent * alpha + background.blueComponent * (1-alpha))
                            pixels[offset + 3] = 255
                        } }
                        let screenshot = image.retagging(with: .sRGB)!
                        try! screenshot.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: directory + "/" + filename))
                        evidence.append(["file": filename, "width": content.bounds.width, "height": content.bounds.height, "pixelsWide": image.pixelsWide])
                        check(image.pixelsWide > 0 && image.pixelsHigh > 0, theme + " native menu window screenshot " + filename)
                        check(content.bounds.width == (click ? 260 : c.sessionMenuWidth), theme + " native menu window width " + filename)
                        check(screenshot.colorAt(x: 0, y: 0)!.alphaComponent == 1 && close(screenshot.colorAt(x: 0, y: 0)!, background),
                              theme + " screenshot uses opaque appearance background " + filename)
                    } else { check(false, "native menu window available " + filename) }
                    if !click { MainActor.assumeIsolated { verifyFrozenLayout() } }
                    target.cancelTrackingWithoutAnimation()
                }
                RunLoop.main.add(timer, forMode: .eventTracking)
                target.popUp(positioning: nil, at: NSPoint(x: 500, y: 500), in: nil)
            }
            capture(menu, filename: "menu-" + scenario + "-" + theme + ".png", click: false)
            if scenario == "long" || scenario == "group-none-activity" {
                let settings = menu.items.first { $0.title == "Settings" }!.submenu!
                capture(settings, filename: (scenario == "long" ? "settings-" : "settings-group-options-") + theme + ".png", click: true)
            }
        }
        }
        for (theme, appearance) in [("light", NSAppearance.Name.aqua), ("dark", NSAppearance.Name.darkAqua)] {
            let referenceMenu = NSMenu(); referenceMenu.autoenablesItems = false
            referenceMenu.appearance = NSAppearance(named: appearance)
            let anchor = NSMenuItem(); anchor.view = NSView(frame: NSRect(x: 0, y: 0, width: 300, height: 1))
            anchor.isEnabled = false; referenceMenu.addItem(anchor)
            let native = NSMenuItem(title: "Settings", action: nil, keyEquivalent: "")
            referenceMenu.addItem(native)
            let move = Timer(timeInterval: 0.05, repeats: false) { _ in
                let event = NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
                    windowNumber: anchor.view!.window!.windowNumber, context: nil, characters: "\\u{f701}", charactersIgnoringModifiers: "\\u{f701}", isARepeat: false, keyCode: 125)!
                NSApp.postEvent(event, atStart: false)
            }
            let sample = Timer(timeInterval: 0.2, repeats: false) { _ in
                check(referenceMenu.highlightedItem === native, theme + " keyboard selects real native menu item")
                let content = anchor.view!.window!.contentView!, image = bitmap(anchor.view!.window!.contentView!)
                var left = image.pixelsWide, right = -1
                for y in 0..<image.pixelsHigh { for x in 0..<image.pixelsWide {
                    let pixel = image.colorAt(x: x, y: y)!.usingColorSpace(.sRGB)!
                    if pixel.alphaComponent > 0.9 && pixel.blueComponent-pixel.redComponent > 0.25 && pixel.blueComponent-pixel.greenComponent > 0.15 {
                        left = min(left, x); right = max(right, x)
                    }
                } }
                let scale = CGFloat(image.pixelsWide)/content.bounds.width
                let nativeLeft = CGFloat(left)/scale, nativeRight = content.bounds.width-CGFloat(right+1)/scale
                check(right >= left && nativeLeft == SessionMenuRules.selectionInset && nativeRight == SessionMenuRules.selectionInset,
                      theme + " native selected pixels measure five-point symmetric highlight insets")
                let row = SessionRowView(id: "selection-alignment", width: 300)
                row.configure(name: "Selection", timer: "1m", provider: "codex", sourceIcon: nil, status: SessionMenuRules.status(state: "thinking"), isCLI: false)
                row.setHover(true); row.layoutSubtreeIfNeeded()
                let selected = row.subviews.compactMap { $0 as? NSVisualEffectView }.first!
                check(selected.frame.minX == nativeLeft && 300-selected.frame.maxX == nativeRight,
                      theme + " session selection uses measured native left and right bounds")
                measurements.append(["theme": theme, "nativeSelectionLeft": nativeLeft, "nativeSelectionRight": nativeRight])
                referenceMenu.cancelTrackingWithoutAnimation()
            }
            RunLoop.main.add(move, forMode: .eventTracking); RunLoop.main.add(sample, forMode: .eventTracking)
            referenceMenu.popUp(positioning: nil, at: NSPoint(x: 500, y: 500), in: nil)
        }
        for (theme, appearance) in [("light", NSAppearance.Name.aqua), ("dark", NSAppearance.Name.darkAqua)] {
            c.menuDidClose(c.statusMenu); c.menuNeedsUpdate(c.statusMenu)
            let root = c.statusMenu; root.appearance = NSAppearance(named: appearance)
            let entry = root.items.first { $0.title == "Settings" }!, settings = root.items.first { $0.title == "Settings" }!.submenu!
            let view = settings.items.first!.view as! SettingsPanelView
            settings.appearance = root.appearance; view.appearance = root.appearance
            let rootObserver = TrackingObserver(), settingsObserver = TrackingObserver()
            root.delegate = rootObserver; settings.delegate = settingsObserver
            func postArrow(_ code: UInt16, _ character: String) {
                NSApp.postEvent(NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
                    windowNumber: root.items.compactMap(\\.view).first!.window!.windowNumber, context: nil, characters: character, charactersIgnoringModifiers: character, isARepeat: false, keyCode: code)!, atStart: false)
            }
            let highlight = Timer(timeInterval: 0.04, repeats: false) { _ in postArrow(1, "s") }
            let expand = Timer(timeInterval: 0.08, repeats: false) { _ in postArrow(124, "\\u{f703}") }
            let exercise = Timer(timeInterval: 0.2, repeats: false) { _ in
                check(view.window?.isVisible == true && !rootObserver.closed, theme + " real first-level Settings submenu is expanded")
                guard view.window?.isVisible == true else { root.cancelTrackingWithoutAnimation(); return }
                // 最长选项列表选首项时会触及底边，用真实 Hide idle 行覆盖整体上移。
                choose(view, .hideIdle, .seconds(300))
                let order = c.displayedSections
                choose(view, .sorting, .sorting(.prompt))
                saveChoiceScreenshot(view, "choices-collapsed-"+theme+".png")
                for action in [SettingsPanelAction.noticeDuration, .hideIdle, .grouping, .sorting] {
                    let current = SettingsPanelRules.selectedValue(for: action, state: c.settingsPanelState())!
                    choose(view, action, current, onOpen: { popup in
                        check(popup.window === view.window && view.window?.isKeyWindow == false, theme + " choice panel stays inside tracked non-key Settings menu")
                        if action == .hideIdle {
                            check(abs(popup.frame.maxY-(view.bounds.maxY-8)) < 0.01,
                                  theme + " bottom setting moves whole option panel up without clipping")
                        }
                        saveChoiceScreenshot(view, "choices-"+action.rawValue+"-"+theme+".png")
                    })
                    check(!rootObserver.closed && !settingsObserver.closed && view.window?.isVisible == true,
                          theme + " choosing " + action.rawValue + " keeps first-level and Settings menus open")
                }
                let topButton = view.buttons[.grouping]!, savedFrame = view.buttons[.grouping]!.frame
                topButton.frame.origin.y = 8
                choose(view, .grouping, .grouping(c.menuGrouping), onOpen: { popup in
                    check(abs(popup.frame.minY-8) < 0.01, theme + " top edge shifts whole panel down without clipping")
                })
                topButton.frame = savedFrame
                for cancel in ["escape", "outside"] {
                    let before = preferences.values()
                    choose(view, .grouping, nil, cancel: cancel)
                    check(!rootObserver.closed && !settingsObserver.closed && NSDictionary(dictionary: preferences.values()).isEqual(to: before),
                          theme + " " + cancel + " cancels only choice panel in real menu chain")
                }
                let restingId = ids["recent"]!, resting = c.sessions[ids["recent"]!]!, idleBefore = c.hideIdleAfter
                c.sessions[restingId]?.lastActivityAt = Date().timeIntervalSince1970 - 1000
                choose(view, .hideIdle, .seconds(300))
                check(!rootObserver.closed && !settingsObserver.closed && !c.sessionMenuItems.contains { $0.id == restingId },
                      theme + " hide-idle selection updates real first-level rows without closing either menu")
                c.sessions[restingId] = resting; choose(view, .hideIdle, .seconds(idleBefore))
                choose(view, .grouping, .grouping(c.menuGrouping == .project ? .status : .project))
                check(!rootObserver.closed && !settingsObserver.closed && c.displayedSections == SessionMenuRules.sections(c.menuSnapshots(c.visibleMenuSessions()), grouping: c.menuGrouping, sort: c.menuSorting)
                      && c.displayedSections.flatMap(\\.ids) == c.sessionMenuItems.map(\\.id), theme + " live grouping selection rebuilds first-level rows without closing either menu")
                root.cancelTrackingWithoutAnimation()
            }
            let failsafe = Timer(timeInterval: 15, repeats: false) { _ in view.dismissChoices(); root.cancelTrackingWithoutAnimation() }
            for timer in [highlight, expand, exercise, failsafe] { RunLoop.main.add(timer, forMode: .eventTracking) }
            root.popUp(positioning: nil, at: NSPoint(x: 400, y: 500), in: nil)
            failsafe.invalidate()
        }
        let resetPanel = c.makeSettingsPanel(); resetPanel.buttons[.reset]!.performClick(nil)
        check(c.sessions.isEmpty && c.stateFileNames().isEmpty && c.completionNotices.unread.isEmpty, "Reset retains existing direct cleanup semantics in temporary state folder")
        let report: [String: Any] = ["checks": checks, "screenshots": evidence, "measurements": measurements, "passed": !checks.contains { $0["passed"] as? Bool == false },
            "controlMode": "in-menu-choice-panel"]
        try JSONSerialization.data(withJSONObject: report, options: [.prettyPrinted, .sortedKeys]).write(to: URL(fileURLWithPath: directory + "/report.json"))
        if checks.contains(where: { $0["passed"] as? Bool == false }) { exit(1) }
    }
}
`;
// 字典文本使用 Swift 语法；生产控制器本身不作替换。
const idsJSON = JSON.stringify(ids);
const idsSwift = "[" + Object.entries(ids).map(([key, value]) => JSON.stringify(key) + ": " + JSON.stringify(value)).join(", ") + "]";
fs.writeFileSync(path.join(dir, "Replay.swift"), source.replace("let ids = " + idsJSON, "let ids = " + idsSwift));
const sources = fs.readdirSync(path.join(root, "Sources")).filter(file => file.endsWith(".swift") && file !== "main.swift").map(file => path.join(root, "Sources", file));
const bundle = path.join(dir, "MenuSettingsReplay.app/Contents");
fs.mkdirSync(path.join(bundle, "MacOS"), { recursive: true });
const version = fs.readFileSync(path.join(root, "build.sh"), "utf8").match(/<key>CFBundleShortVersionString<\/key><string>([^<]+)<\/string>/)[1];
fs.writeFileSync(path.join(bundle, "Info.plist"), `<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>com.local.agent-menu-settings-replay</string><key>CFBundleExecutable</key><string>replay</string><key>CFBundleShortVersionString</key><string>${version}</string><key>LSUIElement</key><true/></dict></plist>`);
const binary = path.join(bundle, "MacOS/replay");
try {
  run("/usr/bin/swiftc", [...sources, path.join(dir, "Replay.swift"), "-o", binary, "-framework", "Cocoa"]);
  console.log(run(binary, []));
} finally { console.log("Report: " + path.join(dir, "report.json")); }
