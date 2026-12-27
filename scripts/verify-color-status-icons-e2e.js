#!/usr/bin/env node
const assert = require("assert/strict");
const cp = require("child_process");
const fs = require("fs");
const path = require("path");
// 本轮风险：角标超过 6pt、透明环仍被填成背景色、clear 擦掉父背景、
// 抗锯齿掩盖透明度错误、完成提示漏改几何、颜色/动画或列表行发生回归。
// 会话名风险：默认值或持久化错误、段落间距重叠、Unicode 截断错误、主会话切换缓存旧名、
// 无可见会话仍显示名字、idle/done/waiting 泄漏名字、完成提示受开关干扰。
// 五状态风险：原始工具文案泄漏、已读 done/等待误显绿点、失败误显蓝点、
// 菜单栏/行/tooltip 颜色或文案分叉、长工具仍快闪、合并运行状态影响原有声音与计时。
// 裁边风险：按逻辑尺寸而非像素测量、上下翻转、缓存串 bundle、误裁列表图标、
// 非正方形图标拉伸或偏心、空图标不兜底、角标仍贴画布而非可见图标、透明环擦除父背景。
// 主体测量风险：阴影被算进尺寸、低分辨率裁剪残留边距、只测画布而漏掉按钮缩放、
// 橙色主体仍小于 alpha 边界、角标使主体缩小。用实际菜单栏按钮的像素截图复核。
// 模板风险：资源缺失不回退、两个标志视觉尺寸不同、壁纸/高亮切换不重绘、状态点被整体染色、误改菜单行。
const root = path.resolve(__dirname, "..");
const output = path.join(root, ".tmp/color-status-icons-e2e");
fs.mkdirSync(output, { recursive: true });
const dir = fs.mkdtempSync(path.join(output, "run-")), home = path.join(dir, "home");
const env = { ...process.env, HOME: home, CFFIXED_USER_HOME: home, AGENT_STATUSBAR_DIR: path.join(home, ".agent-status-bar"),
  AGENT_STATUSBAR_DISABLE_AUTO_LAUNCH: "1", AGENT_STATUSBAR_DISABLE_SELF_REPAIR: "1", CODEX_SESSION_INDEX_PATH: path.join(home, ".codex/session_index.jsonl") };
fs.mkdirSync(path.dirname(env.CODEX_SESSION_INDEX_PATH), { recursive: true });
fs.writeFileSync(env.CODEX_SESSION_INDEX_PATH, JSON.stringify({ id: "codex" }));
function run(command, args, options = {}) {
  const result = cp.spawnSync(command, args, { env, cwd: root, encoding: "utf8", timeout: 120000, ...options });
  assert.equal(result.status, 0, result.stdout + result.stderr); return result.stdout;
}
const states = {};
for (const provider of ["codex", "claude"]) {
  const host = "local_11111111-1111-4111-8111-111111111111";
  if (provider === "claude") {
    const metadata = path.join(home, "Library/Application Support/Claude/claude-code-sessions/account/org", host + ".json");
    fs.mkdirSync(path.dirname(metadata), { recursive: true });
    fs.writeFileSync(metadata, JSON.stringify({ sessionId: host, cliSessionId: provider }));
  }
  run(process.execPath, ["scripts/agent-status-writer.js", "UserPromptSubmit", ...(provider === "claude" ? ["--provider", "claude"] : [])], {
    env: { ...env, CLAUDE_CODE_ENTRYPOINT: "claude-desktop", CLAUDE_CODE_HOST_SESSION_ID: "local_11111111-1111-4111-8111-111111111111" },
    input: JSON.stringify({ session_id: provider, entrypoint: "codex-desktop", transcript_path: path.join(dir, provider + ".jsonl") }),
  });
  run(process.execPath, ["scripts/agent-status-writer.js", "PreToolUse", ...(provider === "claude" ? ["--provider", "claude"] : [])], {
    env: { ...env, CLAUDE_CODE_ENTRYPOINT: "claude-desktop", CLAUDE_CODE_HOST_SESSION_ID: host },
    input: JSON.stringify({ session_id: provider, tool_name: "Bash", tool_use_id: "display-tool", entrypoint: "codex-desktop" }),
  });
  states[provider] = JSON.parse(fs.readFileSync(path.join(env.AGENT_STATUSBAR_DIR, "state.d", provider === "claude" ? "claude-" + host + ".json" : provider + ".json")));
  assert.equal(states[provider].state, "tool");
  assert.notEqual(states[provider].label, "Running", "writer keeps the internal detailed tool label");
}
fs.writeFileSync(path.join(dir, "states.json"), JSON.stringify(states));
const main = fs.readFileSync(path.join(root, "Sources/main.swift"), "utf8");
function block(signature) {
  const start = main.indexOf(signature); assert.ok(start >= 0, signature);
  let end = main.indexOf("{", start), depth = 1;
  while (depth && ++end < main.length) { if (main[end] === "{") depth++; if (main[end] === "}") depth--; }
  assert.equal(depth, 0); return main.slice(start, end + 1);
}
const methods = ["updateStatusIconSource(lead:", "render(state:", "synchronizeIconAnimation()", "advanceIconAnimation()",
  "icon(for", "applyTitle()", "applyIconOnlyStatus(to", "applyCompletionBanner(_", "applyAccessibility(to", "applyStatusImage(_",
  "statusTitleLayout(label:", "statusTitleFont()", "statusTitleAttributes()", "measuredTextWidth(_", "currentStatusTimer()", "currentElapsedSeconds()", "elapsed(_",
  "sessionName(for", "statusIcon(provider:", "statusIconForeground()", "installStatusAppearanceObservation()", "menuWillOpen(_"];
const source = `
import AppKit
typealias NSStatusBarButton = NSButton
final class TestStatusItem { var button: NSButton? = NSButton(frame: NSRect(x: 0, y: 0, width: 24, height: 24)); var length: CGFloat = 24 }
final class Canvas: NSView { override func draw(_ rect: NSRect) { NSColor.windowBackgroundColor.setFill(); rect.fill() } }
final class TemporaryDefaults {
    let path: String
    var values: [String: Any] = [:]
    init(path: String) {
        self.path = path
        if let data = FileManager.default.contents(atPath: path) {
            values = (try? PropertyListSerialization.propertyList(from: data, format: nil)) as? [String: Any] ?? [:]
        }
    }
    func object(forKey key: String) -> Any? { values[key] }
    func bool(forKey key: String) -> Bool { values[key] as? Bool ?? false }
    func set(_ value: Bool, forKey key: String) {
        values[key] = value
        try! PropertyListSerialization.data(fromPropertyList: values, format: .binary, options: 0)
            .write(to: URL(fileURLWithPath: path), options: .atomic)
    }
}
enum UserDefaults { static var standard = TemporaryDefaults(path: ${JSON.stringify(path.join(dir, "preferences.plist"))}) }
final class RecordingBitmapRenderer {
    let renderer = StatusItemBitmapRenderer()
    var content: StatusItemBitmapContent?
    func image(cacheKey: String, content: StatusItemBitmapContent) -> NSImage {
        self.content = content
        return renderer.image(cacheKey: cacheKey, content: content)
    }
}
final class ReplayController: NSObject, NSMenuDelegate {
    func menuDidClose(_ menu: NSMenu) { menuIsOpen = false; applyTitle() }
    func reconcileMenuWidth(_ menu: NSMenu) {}
${["enum State:", "struct Session {", "struct StatusTitleLayout {", "var defaultIconTone:"].map(name => block("    " + name)).join("\n")}
    var sessions: [String: Session] = [:]
    var visibleIds: Set<String> = []
    func visibleMenuSessions() -> [Session] { sessions.values.filter { visibleIds.contains($0.id) } }
    func isDisplayableSession(_ session: Session) -> Bool { visibleIds.contains(session.id) }
    let statusItem = TestStatusItem()
    let statusBitmapRenderer = RecordingBitmapRenderer()
    var showSessionName = false
    let defaultThreadName = "Unknown"
    var claudeThreadMetadata: [String: ClaudeSessionMetadata] = [:]
    func restoreSessionNamePreference() {
        let defaults = UserDefaults.standard
${block('        if defaults.object(forKey: "showSessionName") != nil {')}
    }
    var activeProvider = "codex"
    var activeSessionId: String?
    var activeHasVisibleSession = false
    var activeState: State = .idle
    var activeStartedAt: Double = 0
    var showTimer = true, showStatusText = true
    var frameIndex = 0
    var iconAnimationTimer: Timer?
    var completionNotices = CompletionNoticeState()
    var menuIsOpen = false
    var statusAppearanceObservation: NSKeyValueObservation?
    var statusAppearanceRefresh = StatusAppearanceRefreshGate()
    var useInstalledIcons = false
    let statusIconWidth: CGFloat = 18, statusIconLeftInset: CGFloat = 1, statusIconTextGap: CGFloat = 5,
        statusIconTimerGap: CGFloat = 2, statusTextTimerGap: CGFloat = 6, statusTimerSafetyPadding: CGFloat = 1, statusVerticalInset: CGFloat = 2
    var loads: [String] = []
    lazy var applicationIcons: ApplicationIconStore = {
      if useInstalledIcons { return ApplicationIconStore() }
      return ApplicationIconStore(load: { [unowned self] bundle in
        self.loads.append(bundle)
        let color = bundle.contains("anthropic") ? NSColor(srgbRed: 0.9, green: 0.3, blue: 0.1, alpha: 1) : NSColor(srgbRed: 0.2, green: 0.7, blue: 0.4, alpha: 1)
        return NSImage(size: NSSize(width: 16, height: 16), flipped: false) { rect in
            color.setFill(); rect.fill()
            NSColor.systemPurple.setFill(); NSRect(x: 0, y: 0, width: 4, height: 16).fill(); return true
        }
      }, loadTemplate: { _ in nil })
    }()
    func playSoundIfNeeded(for state: State) {}
${methods.map(name => block("    func " + name)).join("\n")}
${block("func toggleSessionName()")}
}
@main struct Replay {
 static func main() throws {
    _ = NSApplication.shared
    let directory = ${JSON.stringify(dir)}
    let states = try JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: directory + "/states.json"))) as! [String: [String: Any]]
    let c = ReplayController()
    c.sessions = Dictionary(uniqueKeysWithValues: states.map { ($0.key, ReplayController.Session(json: $0.value, id: $0.key)) })
    c.visibleIds = ["codex", "claude"]
    var checks: [[String: Any]] = []
    var badgeMeasurements: [[String: Any]] = []
    var cropMeasurements: [[String: Any]] = []
    var templateMeasurements: [[String: Any]] = []
    func check(_ passed: Bool, _ name: String) { checks.append(["name": name, "passed": passed]); print((passed ? "PASS " : "FAIL ") + name) }
    let preference = ReplayController()
    preference.restoreSessionNamePreference()
    check(!preference.showSessionName, "session name preference defaults off")
    preference.toggleSessionName()
    UserDefaults.standard = TemporaryDefaults(path: UserDefaults.standard.path)
    let restored = ReplayController(); restored.restoreSessionNamePreference()
    check(restored.showSessionName && UserDefaults.standard.bool(forKey: "showSessionName"), "production toggle persists enabled preference across controller restart in temporary plist")
    restored.toggleSessionName()
    UserDefaults.standard = TemporaryDefaults(path: UserDefaults.standard.path)
    let disabled = ReplayController(); disabled.restoreSessionNamePreference()
    check(!disabled.showSessionName, "disabled preference also persists across restart")
    let layoutController = ReplayController()
    layoutController.sessions = c.sessions
    layoutController.sessions["codex"]?.threadName = "1234567890123456789012345"
    layoutController.sessions["claude"]?.threadName = "Claude switched session"
    layoutController.visibleIds = ["codex", "claude"]
    layoutController.updateStatusIconSource(lead: layoutController.sessions["codex"])
    let shortName = "1234567890123456789…"
    check(StatusBarTitleRules.truncatedName(String(repeating: "中", count: 20)).count == 20 &&
          StatusBarTitleRules.truncatedName(String(repeating: "👩🏽‍💻", count: 21)) == String(repeating: "👩🏽‍💻", count: 19) + "…",
          "shared completion and session name truncation preserves twenty-character boundary and whole Unicode graphemes")
    for (theme, appearance) in [("light", NSAppearance.Name.aqua), ("dark", NSAppearance.Name.darkAqua)] {
        layoutController.statusItem.button!.appearance = NSAppearance(named: appearance)
        let canvas = Canvas(frame: NSRect(x: 0, y: 0, width: 580, height: 8 * 28))
        canvas.appearance = NSAppearance(named: appearance)
        for mask in 0..<8 {
            layoutController.showSessionName = mask & 4 != 0
            layoutController.showStatusText = mask & 2 != 0
            layoutController.showTimer = mask & 1 != 0
            layoutController.statusBitmapRenderer.content = nil
            layoutController.render(state: .tool, startedAt: Date().timeIntervalSince1970 - 65)
            let image = layoutController.statusItem.button!.image!
            if mask == 0 {
                check(layoutController.statusBitmapRenderer.content == nil && layoutController.statusItem.length == NSStatusItem.squareLength,
                      theme + " all three switches off uses only icon")
            } else {
                let content = layoutController.statusBitmapRenderer.content!
                check(content.sessionName == (mask & 4 != 0 ? shortName : "") &&
                      content.label == (mask & 2 != 0 ? "Running" : "") &&
                      content.timer.isEmpty == (mask & 1 == 0), theme + " title segments follow switch mask \\(mask)")
                var previousRight = content.iconRect.maxX
                var textSeen = false
                for (text, rect) in [(content.sessionName, content.sessionNameRect), (content.label, content.labelRect), (content.timer, content.timerRect)] where !text.isEmpty {
                    check(rect.minX >= previousRight + (textSeen ? 6 : 2) && rect.maxX <= content.size.width,
                          theme + " title segments remain ordered with existing gaps and no overlap mask \\(mask)")
                    previousRight = rect.maxX; textSeen = true
                    for scale in [1, 2] {
                        let bitmap = image.representations.compactMap { $0 as? NSBitmapImageRep }.first { $0.pixelsHigh == Int(image.size.height) * scale }!
                        let xs = Int(rect.minX * CGFloat(scale))..<min(bitmap.pixelsWide, Int(rect.maxX * CGFloat(scale)))
                        check(xs.contains { x in (0..<bitmap.pixelsHigh).contains { y in bitmap.colorAt(x: x, y: y)!.alphaComponent > 0.1 } },
                              theme + " \\(scale)x nonempty title segment has visible pixels mask \\(mask)")
                    }
                }
            }
            let preview = NSImageView(frame: NSRect(x: 10, y: mask * 28 + 3, width: Int(image.size.width), height: Int(image.size.height)))
            preview.image = image; canvas.addSubview(preview)
        }
        let bitmap = canvas.bitmapImageRepForCachingDisplay(in: canvas.bounds)!
        canvas.appearance?.performAsCurrentDrawingAppearance { canvas.cacheDisplay(in: canvas.bounds, to: bitmap) }
        try bitmap.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: directory + "/session-name-" + theme + ".png"))
    }
    layoutController.showSessionName = true; layoutController.showStatusText = false; layoutController.showTimer = false
    layoutController.updateStatusIconSource(lead: layoutController.sessions["claude"])
    for (state, label): (ReplayController.State, String) in [(.thinking, "Thinking"), (.tool, "Running cmd"), (.compacting, "Compacting"), (.thinking, "Subagent")] {
        layoutController.render(state: state, startedAt: 1)
        check(!(layoutController.statusBitmapRenderer.content?.sessionName.isEmpty ?? true), label + " retains running lead name")
    }
    layoutController.render(state: .thinking, startedAt: 0)
    check(layoutController.statusBitmapRenderer.content?.sessionName == StatusBarTitleRules.truncatedName("Claude switched session") &&
          layoutController.statusItem.button!.toolTip == "Claude switched session — Running", "session name follows actual icon lead and tooltip retains full title")
    let previousNameImage = layoutController.statusItem.button!.image!
    layoutController.sessions["claude"]?.threadName = "Renamed session"
    layoutController.applyTitle()
    check(layoutController.statusBitmapRenderer.content?.sessionName == "Renamed session" && layoutController.statusItem.button!.image !== previousNameImage,
          "same-lead rename invalidates title bitmap cache")
    for state in [ReplayController.State.idle, .done, .waiting] {
        layoutController.showStatusText = true; layoutController.showTimer = true
        layoutController.statusBitmapRenderer.content = nil
        layoutController.render(state: state, startedAt: 1)
        check(layoutController.statusBitmapRenderer.content == nil && layoutController.statusItem.length == NSStatusItem.squareLength,
              state.rawValue + " hides name and all ordinary text even when switches are enabled")
    }
    layoutController.visibleIds = []; layoutController.updateStatusIconSource(lead: nil)
    layoutController.statusBitmapRenderer.content = nil; layoutController.applyTitle()
    check(layoutController.statusBitmapRenderer.content == nil, "no visible lead suppresses name despite retained source icon")
    layoutController.completionNotices.banner = CompletionNoticeBanner(sessionId: "codex", provider: "codex", name: "Completed banner", expiresAt: Date().timeIntervalSince1970 + 8, additionalCount: 2)
    layoutController.applyTitle()
    check(layoutController.statusBitmapRenderer.content?.label == "Completed banner +2" && layoutController.statusBitmapRenderer.content?.sessionName == "",
          "completion banner overrides all three enabled text switches")
    layoutController.iconAnimationTimer?.invalidate()
    let raster = StatusItemBitmapRenderer()
    var key = 0
    func pixels(_ icon: NSImage, scale: Int = 2) -> NSBitmapImageRep {
        key += 1
        let image = raster.image(cacheKey: String(key), content: StatusItemBitmapContent(size: NSSize(width: 18, height: 18), icon: icon,
            iconRect: NSRect(x: 0, y: 0, width: 18, height: 18), label: "", labelRect: .zero, timer: "", timerRect: .zero,
            font: .systemFont(ofSize: 11), textColor: .labelColor))
        return image.representations.compactMap { $0 as? NSBitmapImageRep }.first { $0.pixelsWide == 18 * scale }!
    }
    func color(_ bitmap: NSBitmapImageRep, _ x: Double, _ y: Double) -> NSColor {
        let scale = Double(bitmap.pixelsWide) / 18
        return bitmap.colorAt(x: Int(x * scale), y: bitmap.pixelsHigh - 1 - Int(y * scale))!.usingColorSpace(.deviceRGB)!
    }
    func close(_ a: NSColor, _ b: NSColor) -> Bool {
        let a = a.usingColorSpace(.deviceRGB)!, b = b.usingColorSpace(.deviceRGB)!
        return abs(a.redComponent - b.redComponent) < 0.06 && abs(a.greenComponent - b.greenComponent) < 0.06 && abs(a.blueComponent - b.blueComponent) < 0.06
    }
    func visibleBounds(_ bitmap: NSBitmapImageRep) -> NSRect? {
        var xs: [Int] = [], ys: [Int] = []
        for y in 0..<bitmap.pixelsHigh { for x in 0..<bitmap.pixelsWide {
            if bitmap.colorAt(x: x, y: y)!.alphaComponent > 128.0 / 255 { xs.append(x); ys.append(y) }
        } }
        guard let minX = xs.min(), let maxX = xs.max(), let minY = ys.min(), let maxY = ys.max() else { return nil }
        let scale = CGFloat(bitmap.pixelsWide) / 18
        return NSRect(x: CGFloat(minX) / scale, y: 18 - CGFloat(maxY + 1) / scale,
            width: CGFloat(maxX - minX + 1) / scale, height: CGFloat(maxY - minY + 1) / scale)
    }
    let cropCases: [(String, NSRect)] = [
        ("standard", NSRect(x: 100, y: 100, width: 824, height: 824)),
        ("faint-shadow", NSRect(x: 100, y: 100, width: 824, height: 824)),
        ("strong-shadow", NSRect(x: 100, y: 100, width: 824, height: 824)),
        ("offset", NSRect(x: 80, y: 160, width: 760, height: 760)),
        ("portrait", NSRect(x: 160, y: 80, width: 400, height: 800)),
        ("landscape", NSRect(x: 80, y: 160, width: 800, height: 400)),
        ("opaque", NSRect(x: 0, y: 0, width: 1024, height: 1024))]
    let cropBottom = NSColor(srgbRed: 0.95, green: 0.45, blue: 0.1, alpha: 1)
    let cropTop = NSColor(srgbRed: 0.7, green: 0.3, blue: 0.8, alpha: 1)
    for (theme, appearance) in [("light", NSAppearance.Name.aqua), ("dark", NSAppearance.Name.darkAqua)] {
        let canvas = Canvas(frame: NSRect(x: 0, y: 0, width: 560, height: cropCases.count * 36))
        canvas.appearance = NSAppearance(named: appearance)
        for (index, entry) in cropCases.enumerated() {
            var loaded: [String] = []
            let store = ApplicationIconStore(load: { bundle in
                loaded.append(bundle)
                return NSImage(size: NSSize(width: 1024, height: 1024), flipped: false) { rect in
                    if entry.0 == "faint-shadow" { NSColor.black.withAlphaComponent(0.02).setFill(); rect.fill() }
                    if entry.0 == "strong-shadow" { NSColor.black.withAlphaComponent(0.4).setFill(); rect.fill() }
                    let target = NSRect(x: entry.1.minX / 1024 * rect.width, y: entry.1.minY / 1024 * rect.height,
                        width: entry.1.width / 1024 * rect.width, height: entry.1.height / 1024 * rect.height)
                    cropBottom.setFill(); target.fill()
                    cropTop.setFill()
                    NSRect(x: target.minX, y: target.midY, width: target.width, height: target.height / 2).fill()
                    return true
                }
            })
            let rowSource = store.image(provider: "claude")!
            let raw = ApplicationStatusIconRenderer.image(source: rowSource, provider: "claude", tone: .none)
            let before = pixels(raw).representation(using: .png, properties: [:])!
            let cropped = store.menuBarImage(provider: "claude")!
            let cached = store.menuBarImage(provider: "claude")!
            let icon = ApplicationStatusIconRenderer.image(source: cropped, provider: "claude", tone: .none)
            let iconRect = ApplicationIconGeometryRules.iconRect(sourceSize: cropped.size)
            let badge = ApplicationIconGeometryRules.badgeRect(iconRect: iconRect)
            let badged = ApplicationStatusIconRenderer.image(source: cropped, provider: "claude", tone: .red)
            check(cropped === cached && loaded.count == 1 && store.image(provider: "claude") === rowSource,
                  theme + " " + entry.0 + " cropped source is cached by bundle without replacing row source")
            check(rowSource.size == NSSize(width: 16, height: 16) && pixels(raw).representation(using: .png, properties: [:]) == before,
                  theme + " " + entry.0 + " row geometry and pixels remain unchanged")
            _ = store.menuBarImage(provider: "codex")
            check(loaded.count == 2 && Set(loaded).count == 2 && store.menuBarSourceBounds.count == 2,
                  theme + " " + entry.0 + " distinct bundles maintain independent crop caches")
            canvas.appearance?.performAsCurrentDrawingAppearance {
                for scale in [1, 2] {
                    let body = visibleBounds(pixels(icon, scale: scale))!
                    check(abs(max(body.width, body.height) - 16) <= 0.5 && abs(body.midX - 9) <= 0.5 && abs(body.midY - 9) <= 0.5,
                          theme + " " + entry.0 + " \\(scale)x visible body is approximately 16pt and centered")
                    check(abs(body.width / body.height - entry.1.width / entry.1.height) < 0.08,
                          theme + " " + entry.0 + " \\(scale)x cropping retains source aspect ratio")
                    let source = pixels(icon, scale: scale)
                    check(close(color(source, Double(iconRect.midX), Double(iconRect.minY + 2)), cropBottom) &&
                          close(color(source, Double(iconRect.midX), Double(iconRect.maxY - 2)), cropTop),
                          theme + " " + entry.0 + " \\(scale)x crop preserves top and bottom orientation")
                    let bitmap = pixels(badged, scale: scale)
                    check(close(color(bitmap, Double(badge.midX), Double(badge.midY)), .systemRed) && badge.maxX == iconRect.maxX + 1 && badge.minY == iconRect.minY - 1,
                          theme + " " + entry.0 + " \\(scale)x badge follows visible bottom-right corner")
                    let gap = color(bitmap, Double(badge.minX - 0.5), Double(badge.midY)).alphaComponent
                    check(gap < (scale == 1 ? 0.15 : 0.03), theme + " " + entry.0 + " \\(scale)x badge gap stays transparent")
                    if entry.0 == "standard" {
                        let row = visibleBounds(pixels(raw, scale: scale))!
                        check(row.height <= 14 && body.height >= 15.5, theme + " \\(scale)x original padded row stays about 13pt while menu bar grows to 16pt")
                    }
                    cropMeasurements.append(["theme": theme, "case": entry.0, "scale": scale, "visibleWidthPt": body.width,
                        "visibleHeightPt": body.height, "centerY": body.midY, "badgeX": badge.minX, "badgeY": badge.minY, "gapAlpha": gap])
                }
            }
            let label = NSTextField(labelWithString: entry.0 + " (row / bar / badge)")
            label.frame = NSRect(x: 12, y: index * 36 + 7, width: 270, height: 20); canvas.addSubview(label)
            for (column, preview) in [raw, icon, badged].enumerated() {
                let imageView = NSImageView(frame: NSRect(x: 300 + column * 65, y: index * 36 + 7, width: 18, height: 18))
                imageView.image = preview; canvas.addSubview(imageView)
            }
        }
        let bitmap = canvas.bitmapImageRepForCachingDisplay(in: canvas.bounds)!
        canvas.appearance?.performAsCurrentDrawingAppearance { canvas.cacheDisplay(in: canvas.bounds, to: bitmap) }
        try bitmap.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: directory + "/crop-" + theme + ".png"))
    }
    let emptyStore = ApplicationIconStore(load: { _ in NSImage(size: NSSize(width: 16, height: 16), flipped: false) { _ in true } })
    let empty = emptyStore.menuBarImage(provider: "claude")!
    check(emptyStore.menuBarSourceBounds["com.anthropic.claudefordesktop"] == ApplicationIconGeometryRules.fallbackBounds && empty === emptyStore.menuBarImage(provider: "claude"),
          "unmeasurable transparent image uses cached standard 100/1024 inset")
    check(visibleBounds(pixels(ApplicationStatusIconRenderer.image(source: empty, provider: "claude", tone: .none))) == nil,
          "empty fallback does not invent opaque source pixels")
    let installed = ApplicationIconStore()
    for provider in ["codex", "claude"] {
        if let source = installed.menuBarImage(provider: provider) {
            let icon = ApplicationStatusIconRenderer.image(source: source, provider: provider, tone: .none)
            let original = ApplicationStatusIconRenderer.image(source: installed.image(provider: provider), provider: provider, tone: .none)
            for scale in [1, 2] {
                if let visible = visibleBounds(pixels(icon, scale: scale)) {
                    let rowBounds = visibleBounds(pixels(original, scale: scale))!
                    let measured = installed.menuBarSourceBounds[SessionMenuRules.applicationBundleId(provider: provider)]!
                    cropMeasurements.append(["case": "installed-" + provider, "scale": scale,
                        "visibleWidthPt": visible.width, "visibleHeightPt": visible.height, "centerY": visible.midY,
                        "originalVisibleWidthPt": rowBounds.width, "originalVisibleHeightPt": rowBounds.height,
                        "sourceBounds": [measured.minX, measured.minY, measured.width, measured.height]])
                    check(visible.height >= rowBounds.height && visible.width >= rowBounds.width,
                          "installed " + provider + " \\(scale)x trim does not shrink visible source")
                    for (name, image) in [("original", original), ("cropped", icon)] {
                        try! pixels(image, scale: scale).representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: directory + "/installed-" + provider + "-" + name + "-\\(scale)x.png"))
                    }
                    check(visible.height == 16 && abs(visible.midY - 9) <= 0.5,
                          "installed " + provider + " \\(scale)x icon reaches approximately sixteen visible points and stays centered")
                }
            }
        }
    }
    func nativeMenuBarPixels(_ icon: NSImage, appearance: NSAppearance.Name) -> (NSBitmapImageRep, NSRect)? {
        let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        defer { NSStatusBar.system.removeStatusItem(item) }
        guard let button = item.button else { return nil }
        button.appearance = NSAppearance(named: appearance)
        button.image = icon; button.imagePosition = .imageOnly
        button.imageScaling = .scaleProportionallyDown
        RunLoop.main.run(until: Date().addingTimeInterval(0.05))
        guard let bitmap = button.bitmapImageRepForCachingDisplay(in: button.bounds) else { return nil }
        button.effectiveAppearance.performAsCurrentDrawingAppearance { button.cacheDisplay(in: button.bounds, to: bitmap) }
        return (bitmap, button.bounds)
    }
    func subjectPixels(_ bitmap: NSBitmapImageRep, matching: (NSColor) -> Bool) -> NSRect? {
        var xs: [Int] = [], ys: [Int] = []
        for y in 0..<bitmap.pixelsHigh { for x in 0..<bitmap.pixelsWide {
            let pixel = bitmap.colorAt(x: x, y: y)!.usingColorSpace(.deviceRGB)!
            if pixel.alphaComponent > 128.0 / 255 && matching(pixel) { xs.append(x); ys.append(y) }
        } }
        guard let x = xs.min(), let y = ys.min() else { return nil }
        return NSRect(x: x, y: y, width: xs.max()! - x + 1, height: ys.max()! - y + 1)
    }
    func isBadgeRed(_ color: NSColor) -> Bool {
        color.redComponent - color.greenComponent > 0.25 && color.redComponent - color.blueComponent > 0.25 &&
            abs(color.greenComponent - color.blueComponent) < 0.07
    }
    for provider in ["codex", "claude"] {
        guard let source = installed.menuBarImage(provider: provider) else { continue }
        let icon = ApplicationStatusIconRenderer.image(source: source, provider: provider, tone: .none)
        for (theme, appearance) in [("light", NSAppearance.Name.aqua), ("dark", NSAppearance.Name.darkAqua)] {
            if let (bitmap, bounds) = nativeMenuBarPixels(icon, appearance: appearance) {
                let subject = subjectPixels(bitmap) { _ in true }!
                let scale = CGFloat(bitmap.pixelsHigh) / bounds.height
                cropMeasurements.append(["case": "native-menu-bar-" + provider, "theme": theme, "scale": scale,
                    "subjectWidthPx": subject.width, "subjectHeightPx": subject.height, "canvasHeightPx": bitmap.pixelsHigh])
                check(subject.height == 16 * scale && subject.width == 16 * scale,
                      "native menu bar " + provider + " " + theme + " solid body is sixteen points square")
                if provider == "claude" {
                    let orange = subjectPixels(bitmap) { c in
                        c.redComponent > 0.6 && c.redComponent - c.greenComponent > 0.13 &&
                        c.greenComponent - c.blueComponent > 0.035 && c.blueComponent < 0.59
                    }!
                    cropMeasurements.append(["case": "native-orange-body-claude", "theme": theme, "scale": scale,
                        "subjectWidthPx": orange.width, "subjectHeightPx": orange.height])
                    check(orange.width == 16 * scale && orange.height == 16 * scale,
                          "native Claude orange body itself is thirty-two Retina pixels square")
                }
                try bitmap.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: directory + "/native-menu-bar-" + provider + "-" + theme + ".png"))
                let badged = ApplicationStatusIconRenderer.image(source: source, provider: provider, tone: .red)
                if let (badgeBitmap, _) = nativeMenuBarPixels(badged, appearance: appearance) {
                    try badgeBitmap.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: directory + "/native-menu-bar-" + provider + "-" + theme + "-badge.png"))
                    guard let badge = subjectPixels(badgeBitmap, matching: isBadgeRed),
                          let body = subjectPixels(badgeBitmap, matching: { !isBadgeRed($0) }) else {
                        check(false, "native " + provider + " " + theme + " badge and body pixels are present")
                        continue
                    }
                    check(body == subject, "native " + provider + " " + theme + " badge does not reserve space or shrink body")
                    check(abs(badge.maxX - subject.maxX - scale) <= 1 && abs(badge.maxY - subject.maxY - scale) <= 1,
                          "native " + provider + " " + theme + " badge extends one point beyond body bottom-right")
                    cropMeasurements.append(["case": "native-badged-" + provider, "theme": theme, "scale": scale,
                        "subjectWidthPx": body.width, "subjectHeightPx": body.height,
                        "badgeRightPx": badge.maxX, "badgeBottomPx": badge.maxY, "subjectRightPx": subject.maxX, "subjectBottomPx": subject.maxY])
                } else { check(false, "native badge screenshot available") }
            } else { check(false, "native menu bar screenshot available for " + provider + " " + theme) }
        }
    }
    // 通过生产取图与渲染路径，把安装中的官方资源显示在真正的 NSStatusBarButton 上。
    let templateController = ReplayController()
    templateController.useInstalledIcons = true
    templateController.sessions = c.sessions
    templateController.visibleIds = ["codex", "claude"]
    templateController.showTimer = false; templateController.showStatusText = false
    let realItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
    templateController.statusItem.button = realItem.button
    templateController.installStatusAppearanceObservation()
    let button = realItem.button!
    func captureTemplateButton(settle: Bool = true) -> NSBitmapImageRep {
        if settle { RunLoop.main.run(until: Date().addingTimeInterval(0.06)) }
        let bitmap = button.bitmapImageRepForCachingDisplay(in: button.bounds)!
        button.effectiveAppearance.performAsCurrentDrawingAppearance { button.cacheDisplay(in: button.bounds, to: bitmap) }
        return bitmap.converting(to: .sRGB, renderingIntent: .default) ?? bitmap
    }
    func monochrome(_ color: NSColor, white: Bool) -> Bool {
        abs(color.redComponent-color.greenComponent) < 0.025 && abs(color.greenComponent-color.blueComponent) < 0.025 &&
            (white ? color.redComponent > 0.9 : color.redComponent < 0.1)
    }
    func saveEnlarged(_ bitmap: NSBitmapImageRep, filename: String, dark: Bool) throws {
        let raw = NSImage(size: button.bounds.size); raw.addRepresentation(bitmap)
        let enlarged = NSImage(size: NSSize(width: button.bounds.width*8, height: button.bounds.height*8), flipped: false) { rect in
            (dark ? NSColor(srgbRed: 0.12, green: 0.12, blue: 0.12, alpha: 1) : .white).setFill(); rect.fill()
            NSGraphicsContext.current?.imageInterpolation = .none
            raw.draw(in: rect); return true
        }
        try NSBitmapImageRep(data: enlarged.tiffRepresentation!)!.representation(using: .png, properties: [:])!
            .write(to: URL(fileURLWithPath: directory + "/" + filename))
    }
    for provider in ["codex", "claude"] {
        guard let template = templateController.applicationIcons.menuBarTemplateImage(provider: provider) else {
            templateMeasurements.append(["provider": provider, "installed": false]); continue
        }
        let resource = StatusBarIconRules.templateResource(provider: provider)
        check(template === templateController.applicationIcons.menuBarTemplateImage(provider: provider), provider + " template is cached by installed application bundle")
        check(!template.isTemplate && templateController.applicationIcons.image(provider: provider) === templateController.applicationIcons.image(provider: provider),
              provider + " template uses separate pixels and leaves cached menu row source intact")
        templateController.updateStatusIconSource(lead: templateController.sessions[provider])
        for (theme, appearance) in [("light", NSAppearance.Name.aqua), ("dark", NSAppearance.Name.darkAqua)] {
            let dark = theme == "dark"
            templateController.completionNotices.unread[provider] = nil
            button.highlight(false); button.appearance = NSAppearance(named: appearance)
            templateController.render(state: .idle, startedAt: 0)
            let bitmap = captureTemplateButton()
            let scale = CGFloat(bitmap.pixelsHigh)/button.bounds.height
            let body = subjectPixels(bitmap) { monochrome($0, white: dark) }
            check(body != nil && abs(max(body!.width, body!.height)-16*scale) <= 1,
                  provider + " " + theme + " official monochrome body longest side is sixteen points in real status bar")
            if let body {
                check(abs(body.midY/scale-button.bounds.midY) <= 0.75 && abs(body.midX/scale-button.bounds.midX) <= 0.75,
                      provider + " " + theme + " template body is centered in status bar button")
                templateMeasurements.append(["provider": provider, "theme": theme, "installed": true,
                    "bundle": resource.bundleId, "effectiveAppearance": button.effectiveAppearance.name.rawValue,
                    "widthPx": body.width, "heightPx": body.height, "buttonHeightPt": button.bounds.height, "scale": scale])
            }
            let plainPixels = pixels(button.image!, scale: 2)
            check(subjectPixels(plainPixels) { !monochrome($0, white: dark) } == nil,
                  provider + " " + theme + " all opaque source pixels use correct menu bar foreground")
            for (tone, state) in [(SessionRowStatus.Tone.red, ReplayController.State.permission), (.orange, .needsInput), (.blue, .tool), (.green, .done)] {
                if tone == .green { templateController.completionNotices.unread[provider] = UnreadCompletion(turnId: "template-turn", completedAt: Date().timeIntervalSince1970) }
                templateController.render(state: state, startedAt: 0)
                let badged = captureTemplateButton()
                let cx = Int((button.bounds.midX+6)*scale), cy = Int((button.bounds.midY+6)*scale)
                let actual = badged.colorAt(x: cx, y: cy)!.usingColorSpace(.sRGB)!
                var expected = NSColor.clear
                button.effectiveAppearance.performAsCurrentDrawingAppearance { expected = SessionStatusDrawing.color(tone)!.usingColorSpace(.sRGB)! }
                check(abs(actual.redComponent-expected.redComponent) < 0.15 && abs(actual.greenComponent-expected.greenComponent) < 0.15 && abs(actual.blueComponent-expected.blueComponent) < 0.15,
                      provider + " " + theme + " template tint preserves " + tone.rawValue + " badge pixels")
                if tone == .red {
                    try saveEnlarged(badged, filename: "template-" + provider + "-" + theme + "-badge-8x.png", dark: dark)
                    try badged.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: directory + "/template-" + provider + "-" + theme + "-native.png"))
                }
            }
            button.highlight(true)
            templateController.applyTitle()
            check(templateController.statusIconForeground() == .white && subjectPixels(pixels(button.image!)) { monochrome($0, white: true) } != nil,
                  provider + " " + theme + " highlighted button renders white template")
            try saveEnlarged(captureTemplateButton(), filename: "template-" + provider + "-" + theme + "-highlight-8x.png", dark: dark)
            button.highlight(false)
            templateController.render(state: .permission, startedAt: 0)
            let trackingMenu = NSMenu(); trackingMenu.delegate = templateController
            trackingMenu.addItem(NSMenuItem(title: "Template foreground verification", action: nil, keyEquivalent: ""))
            realItem.menu = trackingMenu
            var capturedTrackingMenu = false
            let trackingTimer = Timer(timeInterval: 0.1, repeats: false) { _ in
                capturedTrackingMenu = true
                let native = captureTemplateButton(settle: false)
                check(templateController.menuIsOpen && templateController.statusIconForeground() == .white
                    && subjectPixels(pixels(button.image!)) { monochrome($0, white: true) } != nil,
                    provider + " " + theme + " real opened status menu uses white template foreground")
                let scale = CGFloat(native.pixelsHigh)/button.bounds.height
                let dot = native.colorAt(x: Int((button.bounds.midX+6)*scale), y: Int((button.bounds.midY+6)*scale))!.usingColorSpace(.sRGB)!
                check(isBadgeRed(dot), provider + " " + theme + " real opened status menu retains red badge")
                try! saveEnlarged(native, filename: "template-" + provider + "-" + theme + "-menu-open-8x.png", dark: dark)
                trackingMenu.cancelTrackingWithoutAnimation()
            }
            RunLoop.main.add(trackingTimer, forMode: .eventTracking)
            button.performClick(nil)
            check(capturedTrackingMenu, provider + " " + theme + " actual status button opens native menu")
            trackingTimer.invalidate(); realItem.menu = nil
            button.appearance = NSAppearance(named: dark ? .aqua : .darkAqua)
            _ = captureTemplateButton()
            check(subjectPixels(pixels(button.image!)) { monochrome($0, white: !dark) } != nil,
                  provider + " appearance observation redraws source without session or timer changes")
        }
    }
    button.appearance = nil; button.highlight(false)
    templateController.completionNotices.unread.removeAll()
    templateController.render(state: .idle, startedAt: 0)
    let actualAppearance = button.effectiveAppearance.name.rawValue
    let foreground = templateController.statusIconForeground()
    let automatic = captureTemplateButton()
    templateMeasurements.append(["case": "automatic-menu-bar-appearance", "appearance": actualAppearance, "foreground": foreground.rawValue])
    check(subjectPixels(automatic) { monochrome($0, white: foreground == .white) } != nil,
          "unforced real menu bar appearance supplies current foreground")
    NSStatusBar.system.removeStatusItem(realItem)
    for failure in ["missing", "invalid", "transparent"] {
        var attempts = 0
        let unavailable = ApplicationIconStore(load: { _ in c.applicationIcons.image(provider: "claude") }, loadTemplate: { _ in
            attempts += 1
            if failure == "invalid" { return NSImage(data: Data("invalid image".utf8)) }
            if failure == "transparent" { return NSImage(size: NSSize(width: 24, height: 24), flipped: false) { _ in true } }
            return nil
        })
        for provider in ["claude", "codex"] {
            check(unavailable.menuBarTemplateImage(provider: provider) == nil && unavailable.menuBarTemplateImage(provider: provider) == nil,
                  failure + " " + provider + " template safely declines and caches unavailable resource")
            let fallback = ApplicationStatusIconRenderer.image(source: unavailable.menuBarImage(provider: provider), provider: provider, tone: .none)
            check(subjectPixels(pixels(fallback)) { abs($0.redComponent-$0.greenComponent) > 0.15 } != nil,
                  failure + " " + provider + " template falls back to existing colored application pixels")
        }
        check(attempts == 2, failure + " templates do not reload missing files on every animation frame")
    }
    let aliases: [(String, Bool, String, SessionRowStatus.Tone)] = [
        ("thinking",false,"Running",.blue), ("tool",false,"Running",.blue), ("compacting",false,"Running",.blue), ("subagent",false,"Running",.blue),
        ("permission",false,"Needs auth",.red), ("needs_input",false,"Needs input",.orange),
        ("done",true,"Done",.green), ("done",false,"Idle",.none), ("idle",false,"Idle",.none),
        ("idle",true,"Idle",.none), ("waiting",false,"Idle",.none), ("waiting",true,"Idle",.none),
        ("interrupted",false,"Idle",.none), ("failed",false,"Idle",.none)]
    for (state, unread, text, tone) in aliases {
        let status = SessionMenuRules.status(state: state, unread: unread)
        check(status.text == text && status.tone == tone, "single mapping covers " + state + " unread=\\(unread)")
        let parts = StatusBarTitleRules.parts(name: "A session", hasVisibleSession: true, state: state, unread: unread, timer: "10s",
            showSessionName: true, showStatusText: true, showTimer: true)
        check(parts.label.isEmpty || parts.label == text, "Show Status Text uses only shared display name for " + state)
        check(!["Idle", "Done"].contains(text) || parts.sessionName.isEmpty, "resting alias cannot leak session name for " + state)
    }
    let cases: [(ReplayController.State, Bool, String)] = [(.permission,false,"Needs auth"),(.needsInput,false,"Needs input"),
        (.thinking,false,"Running"),(.tool,false,"Running"),(.compacting,false,"Running"),(.done,true,"Done"),
        (.done,false,"Idle"),(.idle,false,"Idle"),(.idle,true,"Idle"),(.waiting,false,"Idle")]
    for (theme, name) in [("light", NSAppearance.Name.aqua), ("dark", NSAppearance.Name.darkAqua)] {
        let canvas = Canvas(frame: NSRect(x: 0, y: 0, width: 570, height: CGFloat(cases.count * 26)))
        canvas.appearance = NSAppearance(named: name)
        for (index, test) in cases.enumerated() {
            let label = NSTextField(labelWithString: test.0.rawValue + (test.1 ? " unread" : "")); label.frame = NSRect(x: 10, y: CGFloat(index * 26 + 4), width: 140, height: 18); canvas.addSubview(label)
            for (column, provider) in ["codex", "claude"].enumerated() {
                c.updateStatusIconSource(lead: c.sessions[provider])
                c.completionNotices.unread = test.1 ? [provider: UnreadCompletion(turnId: "turn", completedAt: Date().timeIntervalSince1970)] : [:]
                c.frameIndex = 0
                c.render(state: test.0, startedAt: 100)
                check(c.statusItem.button!.toolTip == test.2 && (c.statusItem.button!.accessibilityValue() as? String)?.hasPrefix(test.2) == true,
                      theme + " " + provider + " tooltip and accessibility use " + test.2)
                if test.2 == "Running" {
                    check(c.statusBitmapRenderer.content?.label == "Running" && c.sessions[provider]!.label != "Running",
                          theme + " raw writer label cannot reach displayed status text")
                }
                let rowTone = SessionMenuRules.status(state: test.0.rawValue, unread: test.1).tone
                check(c.defaultIconTone == rowTone, theme + " " + provider + " " + test.0.rawValue + " shares menu row tone")
                let icon = c.icon(for: test.0, frame: 0)
                check(!icon.isTemplate && icon.size == NSSize(width: 18, height: 18), theme + " color icon retains menu-bar dimensions")
                canvas.appearance?.performAsCurrentDrawingAppearance {
                    for scale in [1,2] {
                        let bitmap = pixels(icon, scale: scale)
                        let expectedSource = provider == "claude" ? NSColor(srgbRed: 0.9, green: 0.3, blue: 0.1, alpha: 1) : NSColor(srgbRed: 0.2, green: 0.7, blue: 0.4, alpha: 1)
                        check(close(color(bitmap, 8, 12), expectedSource), theme + " \\(scale)x source colors remain unchanged")
                        if let expected = SessionStatusDrawing.color(rowTone) {
                            let dot = color(bitmap, 15, 3), gap = color(bitmap, 11.5, 3)
                            let columns = (0..<bitmap.pixelsWide).filter { x in
                                let pixel = bitmap.colorAt(x: x, y: bitmap.pixelsHigh - 1 - 3 * scale)!
                                return pixel.alphaComponent > 0.5 && close(pixel, expected)
                            }
                            let diameter = Double(columns.count) / Double(scale)
                            check(close(dot, expected) && dot.alphaComponent > 0.99, theme + " \\(scale)x rendered state badge color matches row")
                            check(gap.alphaComponent < (scale == 1 ? 0.15 : 0.03) && color(bitmap, 10.5, 3).alphaComponent > 0.99,
                                  theme + " \\(scale)x one-point gap is transparent without erasing adjacent source pixels")
                            check(diameter >= 5.6 && diameter <= 6.4, theme + " \\(scale)x badge diameter is 35–40 percent of the 16pt icon")
                            check(columns.last.map { Double($0 + 1) / Double(scale) > 17 } == true,
                                  theme + " \\(scale)x badge extends slightly beyond the source icon corner")
                            badgeMeasurements.append(["theme": theme, "provider": provider, "state": test.0.rawValue,
                                "unread": test.1, "scale": scale, "diameterPt": diameter, "gapAlpha": gap.alphaComponent,
                                "dotAlpha": dot.alphaComponent])
                        } else {
                            check(close(color(bitmap, 15, 3), expectedSource) && color(bitmap, 11.5, 3).alphaComponent > 0.99,
                                  theme + " \\(scale)x resting read session has no badge or gap")
                        }
                    }
                }
                let imageView = NSImageView(frame: NSRect(x: 160 + column * 200, y: index * 26 + 3, width: 18, height: 18)); imageView.image = icon; canvas.addSubview(imageView)
                let caption = NSTextField(labelWithString: provider); caption.frame = NSRect(x: 185 + column * 200, y: index * 26 + 4, width: 100, height: 18); canvas.addSubview(caption)
            }
        }
        let bitmap = canvas.bitmapImageRepForCachingDisplay(in: canvas.bounds)!
        canvas.appearance?.performAsCurrentDrawingAppearance { canvas.cacheDisplay(in: canvas.bounds, to: bitmap) }
        try bitmap.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: directory + "/icons-" + theme + ".png"))
        canvas.appearance?.performAsCurrentDrawingAppearance {
            let icon = ApplicationStatusIconRenderer.image(source: c.applicationIcons.image(provider: "claude"), provider: "claude", tone: .blue)
            for background in [NSColor.windowBackgroundColor, NSColor(srgbRed: 0.35, green: 0.28, blue: 0.58, alpha: 1)] {
                let composite = NSImage(size: NSSize(width: 18, height: 18), flipped: false) { rect in
                    background.setFill(); rect.fill(); icon.draw(in: rect); return true
                }
                for scale in [1, 2] {
                    let gap = color(pixels(composite, scale: scale), 11.5, 3)
                    check(gap.alphaComponent > 0.99 && close(gap, background),
                          theme + " \\(scale)x transparent gap reveals parent background without clearing it")
                }
            }
        }
    }
    check(c.loads.count == 2, "bar and row share one cached source lookup per provider")
    c.updateStatusIconSource(lead: c.sessions["codex"])
    c.completionNotices = CompletionNoticeState()
    c.render(state: .tool, startedAt: Date().timeIntervalSince1970 - 60)
    check(c.iconAnimationTimer?.timeInterval == 0.2, "running default schedules low-rate dot-only animation")
    let origin = c.activeStartedAt
    c.frameIndex = 0; c.applyTitle(); let before = c.statusItem.button!.image!
    c.iconAnimationTimer?.fire(); let after = c.statusItem.button!.image!
    check(before !== after && c.frameIndex == 1 && c.activeStartedAt == origin && c.statusBitmapRenderer.content?.label == "Running", "animation invalidates bitmap cache without changing task timing or label")
    let breath = (0..<16).map { StatusBarIconRules.opacity(tone: .blue, frame: $0) }
    check(breath.min()! >= 0.59 && breath.max()! == 1 && Set(breath).count > 4, "breathing uses a gentle 3.2-second opacity cycle")
    c.render(state: .tool, startedAt: Date().timeIntervalSince1970 - 600)
    for frame in 0..<16 {
        let pixel = color(pixels(c.icon(for: .tool, frame: frame)), 15, 3)
        check(pixel.alphaComponent >= 0.59, "long-running tool stays gently breathing without a rapid near-off flash")
    }
    c.frameIndex = 5; c.render(state: .tool, startedAt: origin)
    check(c.frameIndex == 5, "regular evaluation does not reset breathing or blink phase")
    c.render(state: .permission, startedAt: 0)
    check(c.iconAnimationTimer == nil, "attention stops running animation")
    c.sessions["codex"]?.ts = 10; c.sessions["claude"]?.ts = 20
    c.visibleIds = []; c.updateStatusIconSource(lead: nil)
    check(c.activeProvider == "claude" && c.defaultIconTone == .none, "empty visible menu keeps most recently active provider without dot")
    c.sessions = [:]; c.updateStatusIconSource(lead: nil)
    check(c.activeProvider == "codex" && c.defaultIconTone == .none, "no retained sessions falls back to Codex without dot")
    check(ApplicationStatusIconRenderer.image(source: nil, provider: "claude", tone: .none).tiffRepresentation != nil, "missing installed app has neutral source abbreviation fallback")
    c.sessions = Dictionary(uniqueKeysWithValues: states.map { ($0.key, ReplayController.Session(json: $0.value, id: $0.key)) }); c.visibleIds = ["codex", "claude"]
    c.updateStatusIconSource(lead: c.sessions["codex"])
    c.render(state: .tool, startedAt: origin)
    c.completionNotices.banner = CompletionNoticeBanner(sessionId: "claude", provider: "claude", name: "Claude completion", expiresAt: Date().timeIntervalSince1970 + 8, additionalCount: 1)
    check(c.completionNotices.banner!.label == "Claude completion +1" && c.completionNotices.banner!.iconTone == .green, "completion title has no checkmark and its notice tone is green")
    for (theme, name) in [("light", NSAppearance.Name.aqua), ("dark", NSAppearance.Name.darkAqua)] {
        c.statusItem.button!.appearance = NSAppearance(named: name)
        c.applyTitle(); let banner = c.statusItem.button!.image!
        let bitmap = banner.representations.compactMap { $0 as? NSBitmapImageRep }.first { $0.pixelsHigh == Int(banner.size.height * 2) }!
        let scale = CGFloat(bitmap.pixelsHigh) / banner.size.height
        let centerX = Int((c.statusIconLeftInset + 15) * scale)
        let dotY = (banner.size.height - c.statusIconWidth) / 2 + 3
        let centerY = bitmap.pixelsHigh - 1 - Int(dotY * scale)
        c.statusItem.button!.effectiveAppearance.performAsCurrentDrawingAppearance {
            check(close(bitmap.colorAt(x: centerX, y: centerY)!, .systemGreen), theme + " completion notice has static green center pixels")
            let gap = bitmap.colorAt(x: Int((c.statusIconLeftInset + 11.5) * scale), y: centerY)!
            check(gap.alphaComponent < 0.03, theme + " completion notice uses a transparent badge gap")
        }
        let export = NSImage(size: banner.size, flipped: false) { rect in
            c.statusItem.button!.effectiveAppearance.performAsCurrentDrawingAppearance {
                NSColor.windowBackgroundColor.setFill(); rect.fill(); banner.draw(in: rect)
            }
            return true
        }
        try NSBitmapImageRep(data: export.tiffRepresentation!)!.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: directory + "/banner-" + theme + ".png"))
        c.iconAnimationTimer?.fire()
        check(c.statusItem.button!.image === banner && c.statusItem.button!.toolTip == "Claude completion — Done", theme + " animation cannot blink or replace completion notice")
    }
    let banner = c.statusItem.button!.image!
    c.completionNotices.banner = nil; c.applyTitle()
    check(c.statusItem.button!.image !== banner && c.activeStartedAt == origin, "banner dismissal restores normal colored status and timer")
    c.iconAnimationTimer?.invalidate()
    let report: [String: Any] = ["checks": checks, "badgeMeasurements": badgeMeasurements, "cropMeasurements": cropMeasurements, "templateMeasurements": templateMeasurements,
        "passed": !checks.contains { $0["passed"] as? Bool == false }]
    try JSONSerialization.data(withJSONObject: report, options: [.prettyPrinted,.sortedKeys]).write(to: URL(fileURLWithPath: directory + "/report.json"))
    if checks.contains(where: { $0["passed"] as? Bool == false }) { exit(1) }
 }
}
`;
fs.writeFileSync(path.join(dir, "Replay.swift"), source);
try {
  const sources = ["ApplicationIconStore", "ApplicationStatusIconRenderer", "StatusBarIconRules", "StatusItemBitmapRenderer", "StatusAppearanceRefreshGate", "SessionMenuRules", "SessionStateRules", "TranscriptStateRules", "StatusBarTitleRules", "CompletionNoticeRules", "NotificationSoundRules", "ClaudeSessionMetadataStore", "ClaudeSessionMetadataRules"];
  run("/usr/bin/swiftc", [...sources.map(name => path.join(root, "Sources", name + ".swift")), path.join(dir, "Replay.swift"), "-o", path.join(dir, "replay"), "-framework", "Cocoa"]);
  console.log(run(path.join(dir, "replay"), []));
} finally { console.log("Report: " + path.join(dir, "report.json")); }
