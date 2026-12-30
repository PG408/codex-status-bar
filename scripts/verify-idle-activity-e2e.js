#!/usr/bin/env node
// 失败方式：打开/恢复刷新活动、从未对话的空行出现、结束后仍从 Prompt 计时、
// 压缩丢任务起点、旧文件覆盖时丢历史、重复 Stop/清理续期、轮询中断时间不断后移、
// 两个 provider 分叉，或误改排序、7 天保留以及真实 HOME。
const assert = require("assert/strict");
const cp = require("child_process");
const fs = require("fs");
const path = require("path");
const { lastActivityAt } = require("./lib/session-activity-rules");
const root = path.resolve(__dirname, "..");
const output = path.join(root, ".tmp/idle-activity-e2e");
fs.mkdirSync(output, { recursive: true });
const dir = fs.mkdtempSync(path.join(output, "run-")), home = path.join(dir, "home");
const env = { ...process.env, HOME: home, CFFIXED_USER_HOME: home, CODEX_HOME: path.join(home, ".codex"),
  AGENT_STATUSBAR_DIR: path.join(home, ".agent-status-bar"), AGENT_STATUSBAR_DISABLE_AUTO_LAUNCH: "1",
  AGENT_STATUSBAR_DISABLE_SELF_REPAIR: "1", AGENT_STATUSBAR_MIN_TOOL_VISIBLE_MS: "0", AGENT_STATUSBAR_MIN_PERMISSION_VISIBLE_MS: "0",
  CODEX_SESSION_INDEX_PATH: path.join(home, ".codex/session_index.jsonl") };
delete env.CLAUDECODE;
fs.mkdirSync(env.CODEX_HOME, { recursive: true });
fs.writeFileSync(env.CODEX_SESSION_INDEX_PATH, JSON.stringify({ id: "idle-codex" }) + "\n");
const clock = path.join(dir, "clock.cjs");
fs.writeFileSync(clock, "Date.now = () => Number(process.env.REPLAY_NOW) * 1000;\n");
const base = Math.floor(Date.now() / 1000) - 3600;
const cases = [];
function json(file, value) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value)); }
function run(command, args, options = {}) {
  const r = cp.spawnSync(command, args, { cwd: root, env, encoding: "utf8", timeout: 120000, ...options });
  assert.equal(r.status, 0, r.stdout + r.stderr); return r.stdout;
}
for (const provider of ["codex", "claude"]) {
  const cli = "idle-" + provider, host = "local_11111111-1111-4111-8111-111111111111";
  const id = provider === "claude" ? host : cli;
  const file = path.join(env.AGENT_STATUSBAR_DIR, "state.d", (provider === "claude" ? "claude-" : "") + id + ".json");
  const transcript = path.join(dir, provider + ".jsonl");
  json(path.join(home, "Library/Application Support/Claude/claude-code-sessions/account/org", host + ".json"), { sessionId: host, cliSessionId: cli });
  fs.writeFileSync(transcript, "");
  let turn = "one";
  function task(type, at) {
    const object = provider === "claude" ? { type: "user", timestamp: new Date((base + at) * 1000).toISOString(), promptId: turn,
      message: { content: "[Request interrupted by user]" } } : { type: "event_msg", timestamp: new Date((base + at) * 1000).toISOString(),
      payload: { type, turn_id: turn, started_at: base + at, completed_at: base + at } };
    fs.appendFileSync(transcript, JSON.stringify(object) + "\n");
  }
  function hook(event, at, extra = {}) {
    run(process.execPath, ["--require", clock, "scripts/" + (["SessionStart", "SessionEnd"].includes(event)
      ? "agent-lifecycle-writer.js" : "agent-status-writer.js"), event, "--provider", provider], {
      env: { ...env, REPLAY_NOW: String(base + at), CLAUDE_CODE_ENTRYPOINT: "claude-desktop", CLAUDE_CODE_HOST_SESSION_ID: host },
      input: JSON.stringify({ session_id: cli, turn_id: turn, prompt_id: turn, transcript_path: transcript,
        entrypoint: "codex-desktop", cwd: dir, ...extra }),
    });
  }
  function prompt(at, name) { turn = name; if (provider === "codex") task("task_started", at); hook("UserPromptSubmit", at); }
  function capture(name, at, visible, activity, window = 300, extra = {}) {
    const raw = JSON.parse(fs.readFileSync(file));
    if (!extra.terminalOnly) assert.equal(lastActivityAt(raw), base + activity, provider + " " + name);
    // 每个观察点保存当时的 transcript，避免后续轮次或 legacy 清空覆盖回放证据。
    const snapshot = path.join(dir, "transcript-" + cases.length + ".jsonl");
    fs.copyFileSync(transcript, snapshot);
    raw.transcript = snapshot;
    cases.push({ name: provider + " " + name, raw, now: base + at, visible, activity: base + activity, window, ...extra });
    return raw;
  }
  const zero = -base;
  hook("SessionStart", 1, { source: "startup" }); capture("opening a never-prompted session stays hidden", 1, false, zero);
  hook("SessionEnd", 2); capture("closing an unopened task cannot create activity", 2, false, zero);
  hook("SessionStart", 100, { source: "resume" }); capture("resuming an untouched session stays hidden", 100, false, zero);
  prompt(110, "one"); capture("first Prompt becomes visible beyond idle window while running", 200, true, 110, 5);
  if (provider === "codex") task("task_complete", 200);
  hook("Stop", 200); capture("end starts a fresh countdown", 450, true, 200);
  capture("exact idle deadline stays visible", 500, true, 200);
  capture("past idle deadline hides", 501, false, 200);
  hook("Stop", 600); capture("repeated Stop cannot renew activity", 600, false, 200);
  hook("SessionEnd", 700); capture("cleanup does not renew a completed task", 700, false, 200);
  hook("SessionStart", 1000, { source: "resume" });
  const resumed = capture("opening expired history cannot revive it", 1000, false, 200);
  assert.equal(resumed.lastPromptAt, base + 110, "opening preserves prompt ordering");
  prompt(1100, "two");
  hook("PreToolUse", 1101, { tool_name: "Bash", tool_use_id: "tool" });
  hook("PostToolUse", 1102, { tool_name: "Bash", tool_use_id: "tool" });
  hook("PreCompact", 1103);
  hook("SessionStart", 1200, { source: "compact" });
  const compacted = capture("compaction preserves activity and active visibility", 1200, true, 1103);
  assert.equal(compacted.startedAt, base + 1100, "compaction preserves task timer");
  assert.equal(compacted.lastPromptAt, base + 1100, "compaction preserves prompt ordering");
  hook("PermissionRequest", 1201, { tool_name: "Bash", tool_use_id: "auth" });
  capture("permission remains visible without idle expiry", 5000, true, 1201, 1);
  hook("PostToolUse", 1202, { tool_name: "Bash", tool_use_id: "auth" });
  hook("PreToolUse", 1203, { tool_name: "request_user_input", tool_use_id: "question" });
  capture("input remains visible without idle expiry", 5000, true, 1203, 1);
  hook("PostToolUse", 1204, { tool_name: "request_user_input", tool_use_id: "question" });
  prompt(1300, "three"); task("turn_aborted", 1400);
  capture("transcript-only interruption starts at its event time", 1699, true, 1400, 300, { terminalOnly: true, state: "idle" });
  capture("later polling cannot extend interruption countdown", 1701, false, 1400, 300, { terminalOnly: true, state: "idle" });
  // 失败/中断的 Stop 仍是活动终点，不会生成完成通知。
  prompt(1800, "four");
  if (provider === "codex") task("turn_aborted", 1900);
  hook(provider === "claude" ? "StopFailure" : "Stop", 1900);
  capture("failed or interrupted turn counts from end", 2150, true, 1900);
  capture("failed or interrupted turn eventually hides", 2201, false, 1900);
  if (provider === "codex") {
    prompt(2300, "five"); task("task_complete", 2400);
    capture("transcript-only completion starts at completion time", 2650, true, 2400, 300, { terminalOnly: true, state: "done" });
  }
  fs.writeFileSync(transcript, "");
  const identity = { sessionId: id, provider, hostSessionId: provider === "claude" ? host : "", transcript,
    entrypoint: provider === "claude" ? "claude-desktop" : "codex-desktop" };
  function seed(value) { json(file, { ...identity, ...value }); }
  seed({ state: "done", started: true, ts: base + 100, turnId: "legacy" });
  capture("legacy non-opening state falls back to ts", 300, true, 100);
  hook("SessionStart", 10000, { source: "resume" });
  capture("resume carries legacy activity across overwrite", 10000, false, 100);
  capture("increasing window restores retained legacy history", 10000, true, 100, 86400);
  seed({ state: "idle", started: false, startedAt: 0, turnId: "", lastPromptAt: base + 100, ts: base + 10000 });
  capture("legacy Prompt outranks a recent opening ts", 10000, false, 100);
  hook("SessionStart", 10001, { source: "resume" });
  capture("old Prompt history survives opening-shaped state", 10001, true, 100, 86400);
  seed({ state: "idle", started: false, startedAt: 0, turnId: "", lastPromptAt: 0, ts: base + 10000 });
  capture("legacy plain SessionStart cannot fall back to ts", 10000, false, zero);
  hook("SessionStart", 10001, { source: "resume" });
  capture("legacy untouched session remains untouched after overwrite", 10001, false, zero);
  seed({ state: "done", lastActivityAt: 0, lastPromptAt: 0, ts: base + 10000 });
  capture("explicit zero cannot become a recent activity", 10000, false, zero);
  seed({ state: "waiting", lastActivityAt: base + 100, ts: base + 10000 });
  capture("waiting uses activity instead of its fresh write time", 10000, false, 100);
  seed({ state: "done", lastActivityAt: base - 8 * 86400, ts: base + 10000 });
  capture("old activity hides without pruning recent state", 10000, false, -8 * 86400, 300, { retained: true });
  seed({ state: "done", lastActivityAt: base + 10000, ts: base - 8 * 86400 });
  capture("seven-day retention still uses ts", 10000, true, 10000, 300, { retained: false });
}
json(path.join(dir, "cases.json"), cases);
const main = fs.readFileSync(path.join(root, "Sources/main.swift"), "utf8");
function block(signature) {
  const start = main.indexOf(signature); assert.ok(start >= 0, signature);
  let end = main.indexOf("{", start), depth = 1;
  while (depth && ++end < main.length) { if (main[end] === "{") depth++; if (main[end] === "}") depth--; }
  assert.equal(depth, 0); return main.slice(start, end + 1);
}
const methods = ["visibleMenuSessions()", "refreshEffectiveSessionStates(codexRunning:", "settleClaudeBackground(_", "effectiveState(\n", "clearInterruptedClaudeTools(_", "transcriptTerminalState(\n", "transcriptTail(ofFileAt"];
const source = `
import Foundation
import Darwin
final class Controller {
${block("    enum State:")}
${block("    struct Session {")}
    var sessions: [String: Session] = [:]
    var activeV2SubagentStartedAt: [String: Double] = [:]
    var replayNow: Double = 0
    var hideIdleAfter: Double = 300
    var stateDir = ""
    var fileMTimes: [String: Date] = [:]
    var transcriptStates: [String: (size: UInt64, modified: Date, state: TranscriptTerminalState)] = [:]
    func statePathForSession(_ id: String) -> String { stateDir + "/" + id + ".json" }
    func isDisplayableSession(_ session: Session) -> Bool { true }
    func isHiddenSideChatMenuSession(_ session: Session, now: Double) -> Bool { false }
    func isDesktopSession(_ session: Session) -> Bool { true }
    func pidAlive(_ pid: Int32) -> Bool { true }
    func claudeDesktopProcessExists(now: Double) -> Bool { true }
${methods.map(name => block("    func " + name).replaceAll("let now = Date().timeIntervalSince1970", "let now = replayNow")).join("\n")}
}
@main struct Replay {
    static func main() throws {
        let cases = try JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: ${JSON.stringify(path.join(dir, "cases.json"))}))) as! [[String: Any]]
        var results: [[String: Any]] = []
        for (index, item) in cases.enumerated() {
            let raw = item["raw"] as! [String: Any]
            let c = Controller()
            c.replayNow = (item["now"] as! NSNumber).doubleValue
            c.hideIdleAfter = (item["window"] as! NSNumber).doubleValue
            c.stateDir = ${JSON.stringify(dir)} + "/native-state-" + String(index)
            try FileManager.default.createDirectory(atPath: c.stateDir, withIntermediateDirectories: true)
            let fileId = (raw["provider"] as? String == "claude" ? "claude-" : "") + (raw["sessionId"] as! String)
            let file = c.statePathForSession(fileId)
            try JSONSerialization.data(withJSONObject: raw).write(to: URL(fileURLWithPath: file))
            c.sessions["test"] = Controller.Session(json: raw, id: fileId)
            c.refreshEffectiveSessionStates(codexRunning: true)
            let session = c.sessions["test"]!
            let visible = !c.visibleMenuSessions().isEmpty
            var passed = visible == item["visible"] as! Bool && session.lastActivityAt == (item["activity"] as! NSNumber).doubleValue
            if let state = item["state"] as? String { passed = passed && session.effectiveState.rawValue == state }
            if let retained = item["retained"] as? Bool {
                passed = passed && !SessionStateRules.shouldRemoveSession(ts: session.ts, now: c.replayNow) == retained
            }
            if session.provider == "claude", item["terminalOnly"] as? Bool == true {
                let stored = try JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: file))) as! [String: Any]
                passed = passed && (stored["lastActivityAt"] as? NSNumber)?.doubleValue == session.lastActivityAt
                let process = Process()
                process.executableURL = URL(fileURLWithPath: ${JSON.stringify(process.execPath)})
                process.arguments = ["--require", ${JSON.stringify(clock)}, ${JSON.stringify(path.join(root, "scripts/agent-lifecycle-writer.js"))}, "SessionStart", "--provider", "claude"]
                var environment = ProcessInfo.processInfo.environment
                environment["AGENT_STATUSBAR_STATE_DIR"] = c.stateDir
                environment["REPLAY_NOW"] = String(c.replayNow)
                environment["CLAUDE_CODE_ENTRYPOINT"] = "claude-desktop"
                environment["CLAUDE_CODE_HOST_SESSION_ID"] = session.hostSessionId
                process.environment = environment
                let pipe = Pipe(); process.standardInput = pipe
                try process.run()
                try pipe.fileHandleForWriting.write(contentsOf: JSONSerialization.data(withJSONObject: [
                    "session_id": session.cliSessionId, "source": "resume", "transcript_path": session.transcript]))
                try pipe.fileHandleForWriting.close(); process.waitUntilExit()
                let resumed = try JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: file))) as! [String: Any]
                c.sessions["test"] = Controller.Session(json: resumed, id: fileId)
                passed = passed && process.terminationStatus == 0 && c.sessions["test"]!.lastActivityAt == session.lastActivityAt &&
                    (!c.visibleMenuSessions().isEmpty) == visible
            }
            let name = item["name"] as! String
            print((passed ? "PASS " : "FAIL ") + name)
            results.append(["name": name, "passed": passed, "visible": visible, "expectedVisible": item["visible"]!,
                "activity": session.lastActivityAt, "expectedActivity": item["activity"]!, "state": session.effectiveState.rawValue])
        }
        let report: [String: Any] = ["results": results, "passed": results.allSatisfy { $0["passed"] as? Bool == true }]
        try JSONSerialization.data(withJSONObject: report, options: [.prettyPrinted,.sortedKeys])
            .write(to: URL(fileURLWithPath: ${JSON.stringify(path.join(dir, "report.json"))}))
        if results.contains(where: { $0["passed"] as? Bool != true }) { exit(1) }
    }
}
`;
fs.writeFileSync(path.join(dir, "Replay.swift"), source);
try {
  const sources = ["SessionStateRules", "TranscriptStateRules", "SessionMenuRules", "NotificationSoundRules"];
  run("/usr/bin/swiftc", [...sources.map(name => path.join(root, "Sources", name + ".swift")), path.join(dir, "Replay.swift"), "-o", path.join(dir, "replay")]);
  console.log(run(path.join(dir, "replay"), []));
} finally { console.log("Report: " + path.join(dir, "report.json")); }
