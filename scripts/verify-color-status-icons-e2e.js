#!/usr/bin/env node
const assert = require("assert/strict");
const cp = require("child_process");
const fs = require("fs");
const path = require("path");
// 本轮风险：角标超过 6pt、透明环仍被填成背景色、clear 擦掉父背景、
// 抗锯齿掩盖透明度错误、完成提示漏改几何、颜色/动画或列表行发生回归。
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
  states[provider] = JSON.parse(fs.readFileSync(path.join(env.AGENT_STATUSBAR_DIR, "state.d", provider === "claude" ? "claude-" + host + ".json" : provider + ".json")));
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
  "icon(for", "applyTitle()", "applyIconOnlyStatus(to", "applyCompletionBanner(_", "applyAccessibility(to",
  "statusTitleLayout(label:", "statusTitleFont()", "statusTitleAttributes()", "measuredTextWidth(_", "currentStatusTimer()", "currentElapsedSeconds()", "elapsed(_",
  "petIcon(source:", "shouldAnimate(state:", "petAnimation(for"];
const source = `
import AppKit
typealias NSStatusBarButton = NSButton
final class TestStatusItem { let button: NSButton? = NSButton(frame: NSRect(x: 0, y: 0, width: 24, height: 24)); var length: CGFloat = 24 }
final class Canvas: NSView { override func draw(_ rect: NSRect) { NSColor.windowBackgroundColor.setFill(); rect.fill() } }
final class ReplayController {
${["enum State:", "enum IconStyle:", "struct Session {", "struct PetInfo {", "struct PetAnimation {", "struct StatusTitleLayout {", "var defaultIconTone:"].map(name => block("    " + name)).join("\n")}
    var sessions: [String: Session] = [:]
    var visibleIds: Set<String> = []
    func visibleMenuSessions() -> [Session] { sessions.values.filter { visibleIds.contains($0.id) } }
    func isDisplayableSession(_ session: Session) -> Bool { visibleIds.contains(session.id) }
    let statusItem = TestStatusItem()
    let statusBitmapRenderer = StatusItemBitmapRenderer()
    var activeProvider = "codex", activeLabel = "", selectedPetId = ""
    var activeSessionId: String?
    var activeHasVisibleSession = false
    var activeState: State = .idle
    var activeStartedAt: Double = 0
    var activeIconWarning = false, showTimer = true, showStatusText = true
    var frameIndex = 0
    var iconStyle: IconStyle = .default
    var iconAnimationTimer: Timer?
    var completionNotices = CompletionNoticeState()
    let statusIconWidth: CGFloat = 18, statusIconLeftInset: CGFloat = 1, statusIconTextGap: CGFloat = 2,
        statusIconTimerGap: CGFloat = 2, statusTextTimerGap: CGFloat = 6, statusTimerSafetyPadding: CGFloat = 1, statusVerticalInset: CGFloat = 2
    let amber = NSColor(srgbRed: 0.95, green: 0.70, blue: 0.16, alpha: 1)
    var loads: [String] = []
    lazy var applicationIcons = ApplicationIconStore(load: { [unowned self] bundle in
        self.loads.append(bundle)
        let color = bundle.contains("anthropic") ? NSColor(srgbRed: 0.9, green: 0.3, blue: 0.1, alpha: 1) : NSColor(srgbRed: 0.2, green: 0.7, blue: 0.4, alpha: 1)
        return NSImage(size: NSSize(width: 16, height: 16), flipped: false) { rect in
            color.setFill(); rect.fill()
            NSColor.systemPurple.setFill(); NSRect(x: 0, y: 0, width: 4, height: 16).fill(); return true
        }
    })
    func playSoundIfNeeded(for state: State) {}
    func effectivePet() -> PetInfo? { PetInfo(id: "test", displayName: "test", spritesheetPath: "") }
    let sprite = NSImage(size: NSSize(width: 192 * 6, height: 208 * 9), flipped: false) { rect in NSColor.systemPink.setFill(); rect.fill(); return true }
    func petImage(for pet: PetInfo) -> NSImage? { sprite }
${methods.map(name => block("    func " + name)).join("\n")}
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
    func check(_ passed: Bool, _ name: String) { checks.append(["name": name, "passed": passed]); print((passed ? "PASS " : "FAIL ") + name) }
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
    let cases: [(ReplayController.State, Bool)] = [(.permission,false),(.needsInput,false),(.thinking,false),(.tool,false),(.compacting,false),(.done,true),(.done,false),(.idle,false),(.waiting,false)]
    for (theme, name) in [("light", NSAppearance.Name.aqua), ("dark", NSAppearance.Name.darkAqua)] {
        let canvas = Canvas(frame: NSRect(x: 0, y: 0, width: 570, height: CGFloat(cases.count * 26)))
        canvas.appearance = NSAppearance(named: name)
        for (index, test) in cases.enumerated() {
            let label = NSTextField(labelWithString: test.0.rawValue + (test.1 ? " unread" : "")); label.frame = NSRect(x: 10, y: CGFloat(index * 26 + 4), width: 140, height: 18); canvas.addSubview(label)
            for (column, provider) in ["codex", "claude"].enumerated() {
                c.updateStatusIconSource(lead: c.sessions[provider])
                c.completionNotices.unread = test.1 ? [provider: UnreadCompletion(turnId: "turn", completedAt: Date().timeIntervalSince1970)] : [:]
                c.frameIndex = 0
                c.render(state: test.0, label: "Running cmd", startedAt: 100)
                let rowTone = SessionMenuRules.status(state: test.0.rawValue, label: "", unread: test.1).tone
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
    c.render(state: .tool, label: "Running cmd", startedAt: Date().timeIntervalSince1970 - 60)
    check(c.iconAnimationTimer?.timeInterval == 0.2, "running default schedules low-rate dot-only animation")
    let origin = c.activeStartedAt
    c.frameIndex = 0; c.applyTitle(); let before = c.statusItem.button!.image!
    c.iconAnimationTimer?.fire(); let after = c.statusItem.button!.image!
    check(before !== after && c.frameIndex == 1 && c.activeStartedAt == origin && c.activeLabel == "Running cmd", "animation invalidates bitmap cache without changing task timing or label")
    let breath = (0..<16).map { StatusBarIconRules.opacity(tone: .blue, warning: false, frame: $0) }
    check(breath.min()! >= 0.59 && breath.max()! == 1 && Set(breath).count > 4, "breathing uses a gentle 3.2-second opacity cycle")
    check(!SessionStateRules.isLongRunningTool(state: "tool", ts: 100, now: 280) && SessionStateRules.isLongRunningTool(state: "tool", ts: 100, now: 280.1), "tool warning threshold remains more than three minutes")
    c.activeIconWarning = true
    let warningOn = pixels(c.icon(for: .tool, frame: 0)), warningOff = pixels(c.icon(for: .tool, frame: 1))
    check(color(warningOn, 15, 3).alphaComponent > 0.99 && abs(color(warningOff, 15, 3).alphaComponent - 0.12) < 0.02 &&
          close(color(warningOn, 8, 12), color(warningOff, 8, 12)), "fast warning blinks badge opacity only and keeps source icon unchanged")
    c.frameIndex = 5; c.render(state: .tool, label: "Running cmd", startedAt: origin, iconWarning: true)
    check(c.frameIndex == 5, "regular evaluation does not reset breathing or blink phase")
    c.render(state: .permission, label: "Awaiting permission", startedAt: 0)
    check(c.iconAnimationTimer == nil, "attention stops running animation")
    c.sessions["codex"]?.ts = 10; c.sessions["claude"]?.ts = 20
    c.visibleIds = []; c.updateStatusIconSource(lead: nil)
    check(c.activeProvider == "claude" && c.defaultIconTone == .none, "empty visible menu keeps most recently active provider without dot")
    c.sessions = [:]; c.updateStatusIconSource(lead: nil)
    check(c.activeProvider == "codex" && c.defaultIconTone == .none, "no retained sessions falls back to Codex without dot")
    check(ApplicationStatusIconRenderer.image(source: nil, provider: "claude", tone: .none).tiffRepresentation != nil, "missing installed app has neutral source abbreviation fallback")
    c.sessions = Dictionary(uniqueKeysWithValues: states.map { ($0.key, ReplayController.Session(json: $0.value, id: $0.key)) }); c.visibleIds = ["codex", "claude"]
    c.updateStatusIconSource(lead: c.sessions["codex"])
    c.iconStyle = .pet; c.render(state: .tool, label: "Running cmd", startedAt: origin)
    let pet = pixels(c.icon(for: .tool, frame: 0)).representation(using: .png, properties: [:])
    let originalPet = pixels(c.petIcon(source: c.sprite, state: .tool, frame: 0)).representation(using: .png, properties: [:])
    check(pet == originalPet && c.iconAnimationTimer == nil, "Pet rendering and frame behavior remain unchanged")
    c.iconStyle = .default; c.render(state: .tool, label: "Running cmd", startedAt: origin)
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
    let report: [String: Any] = ["checks": checks, "badgeMeasurements": badgeMeasurements, "passed": !checks.contains { $0["passed"] as? Bool == false }]
    try JSONSerialization.data(withJSONObject: report, options: [.prettyPrinted,.sortedKeys]).write(to: URL(fileURLWithPath: directory + "/report.json"))
    if checks.contains(where: { $0["passed"] as? Bool == false }) { exit(1) }
 }
}
`;
fs.writeFileSync(path.join(dir, "Replay.swift"), source);
try {
  const sources = ["ApplicationIconStore", "ApplicationStatusIconRenderer", "StatusBarIconRules", "StatusItemBitmapRenderer", "SessionMenuRules", "SessionStateRules", "TranscriptStateRules", "CompletionNoticeRules", "NotificationSoundRules"];
  run("/usr/bin/swiftc", [...sources.map(name => path.join(root, "Sources", name + ".swift")), path.join(dir, "Replay.swift"), "-o", path.join(dir, "replay"), "-framework", "Cocoa"]);
  console.log(run(path.join(dir, "replay"), []));
} finally { console.log("Report: " + path.join(dir, "report.json")); }
