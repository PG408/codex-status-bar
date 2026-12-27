#!/usr/bin/env node
// Runs the production controller with a temporary home and hook installation
// disabled. The generated harness counts redraws and measures process CPU time.
const assert = require('node:assert/strict');
const cp = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-status-redraw-'));
const home = path.join(dir, 'home');
fs.mkdirSync(home);
const source = fs.readFileSync(path.join(root, 'Sources/main.swift'), 'utf8');
const marker = '\nlet app = NSApplication.shared';
assert.ok(source.includes(marker));
let controller = source.slice(0, source.lastIndexOf(marker));
controller = controller.replace('    func applyTitle() {', '    var regressionRedrawCount = 0\n    func applyTitle() {\n        regressionRedrawCount += 1');
const harness = `
let app = NSApplication.shared
app.setActivationPolicy(.accessory)
func require(_ condition: Bool, _ message: String) {
    guard condition else { fputs("FAIL " + message + "\\n", stderr); exit(1) }
    print("PASS " + message)
}
var gate = StatusAppearanceRefreshGate()
gate.recordRenderedAppearance("light")
require(gate.requestRefresh(), "first notification schedules a check")
for _ in 0..<10000 {
    if gate.requestRefresh() { fatalError("duplicate refresh was queued") }
}
require(!gate.resolveRefresh("light"), "temporary snapshot appearance causes no redraw")
require(gate.requestRefresh() && gate.resolveRefresh("dark"), "real theme change refreshes")
require(gate.requestRefresh() && !gate.resolveRefresh("dark"), "redraw does not refresh itself")
let c = StatusController()
c.pollTimer?.invalidate()
c.pollTimer = nil
let started = Date()
let cpuStart = clock()
var renderedStates = 0
for state in [StatusController.State.idle, .thinking, .permission, .done] {
    c.activeHasVisibleSession = true
    c.activeStartedAt = Date().timeIntervalSince1970
    c.render(state: state, startedAt: c.activeStartedAt)
    if state == .thinking {
        require(c.iconAnimationTimer?.timeInterval == StatusBarIconRules.animationInterval,
                "running state retains the existing animation")
    } else {
        require(c.iconAnimationTimer == nil, "non-running state stops animation")
    }
    let before = c.regressionRedrawCount
    RunLoop.current.run(until: Date().addingTimeInterval(0.7))
    require(c.regressionRedrawCount - before < 12, "bounded redraws for " + state.rawValue)
    renderedStates += 1
}
let beforeTheme = c.regressionRedrawCount
c.statusItem.button!.appearance = NSAppearance(named: .darkAqua)
RunLoop.current.run(until: Date().addingTimeInterval(0.5))
c.statusItem.button!.appearance = NSAppearance(named: .aqua)
RunLoop.current.run(until: Date().addingTimeInterval(0.5))
require(c.regressionRedrawCount > beforeTheme, "theme changes trigger redraws")
require(c.regressionRedrawCount - beforeTheme < 16, "theme changes settle without a redraw storm")
let wall = Date().timeIntervalSince(started)
let cpu = Double(clock() - cpuStart) / Double(CLOCKS_PER_SEC)
print(String(format: "Measured %.3fs CPU over %.3fs wall time; %d redraws", cpu, wall, c.regressionRedrawCount))
require(renderedStates == 4, "idle, running, attention, and completion rendered")
c.iconAnimationTimer?.invalidate()
let pollCPU = clock()
let pollWall = Date()
let pollRedraws = c.regressionRedrawCount
let polling = Timer(timeInterval: c.pollInterval, repeats: true) { _ in c.tick() }
RunLoop.main.add(polling, forMode: .common)
RunLoop.current.run(until: Date().addingTimeInterval(6))
polling.invalidate()
let pollSeconds = Double(clock() - pollCPU) / Double(CLOCKS_PER_SEC)
let pollElapsed = Date().timeIntervalSince(pollWall)
print(String(format: "Normal polling: %.3fs CPU over %.3fs wall time", pollSeconds, pollElapsed))
require(c.regressionRedrawCount - pollRedraws < 30, "normal polling has bounded redraws")
NSStatusBar.system.removeStatusItem(c.statusItem)
`;
fs.writeFileSync(path.join(dir, 'main.swift'), controller + harness);
const env = { ...process.env, HOME: home, CFFIXED_USER_HOME: home,
    AGENT_STATUSBAR_DIR: path.join(home, '.agent-status-bar'),
    AGENT_STATUSBAR_DISABLE_AUTO_LAUNCH: '1', AGENT_STATUSBAR_DISABLE_SELF_REPAIR: '1',
    AGENT_STATUSBAR_DISABLE_AUTO_EXIT: '1',
    CODEX_SESSION_INDEX_PATH: path.join(home, '.codex/session_index.jsonl'),
    CODEX_GLOBAL_STATE_PATH: path.join(home, '.codex/.codex-global-state.json') };
function run(command, args, timeout) {
    const r = cp.spawnSync(command, args, { cwd: root, env, encoding: 'utf8', timeout });
    process.stdout.write(r.stdout || '');
    process.stderr.write(r.stderr || '');
    assert.equal(r.status, 0, String(r.error || 'regression process failed'));
}
try {
    const sources = fs.readdirSync(path.join(root, 'Sources')).filter(f => f.endsWith('.swift') && f !== 'main.swift').map(f => path.join(root, 'Sources', f));
    const bin = path.join(dir, 'verify-redraw');
    run('swiftc', ['-O', ...sources, path.join(dir, 'main.swift'), '-o', bin, '-framework', 'Cocoa'], 120000);
    run(bin, [], 30000);
    assert.ok(!fs.existsSync(path.join(home, '.codex/hooks.json')), 'test must not install Codex hooks');
    assert.ok(!fs.existsSync(path.join(home, '.claude/settings.json')), 'test must not install Claude hooks');
} finally {
    fs.rmSync(dir, { recursive: true, force: true });
}
