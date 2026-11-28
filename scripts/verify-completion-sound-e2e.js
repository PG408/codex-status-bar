#!/usr/bin/env node
const assert = require("assert/strict");
const cp = require("child_process");
const fs = require("fs");
const path = require("path");

// 失败风险：中断/改写/清理被当成完成、完成记录晚到、串用其他轮次、
// 半行写入、启动历史重播和重复观察。回放真实 writer，再调用原生声音判定。
const root = path.resolve(__dirname, "..");
const output = path.join(root, ".tmp", "completion-sound-e2e");
fs.mkdirSync(output, { recursive: true });
const dir = fs.mkdtempSync(path.join(output, "run-"));
const transcript = path.join(dir, "task.jsonl");
const index = path.join(dir, "session_index.jsonl");
const statePath = path.join(dir, "state.d", "sound-test.json");
const source = path.join(dir, "CheckSound.swift");
const binary = path.join(dir, "check-sound");
const plan = [];
const now = Math.floor(Date.now() / 1000);
fs.writeFileSync(index, JSON.stringify({ id: "sound-test" }) + "\n");
const append = text => plan.push({ action: "append", text });
const event = (type, turn, extra = {}, timestamp = new Date().toISOString()) => append(JSON.stringify({
  timestamp, type: "event_msg", payload: { type, turn_id: turn, started_at: now, ...extra },
}) + "\n");
const hook = (name, turn = "", payload = {}) => plan.push({ action: "hook", name, payload: {
  session_id: "sound-test", turn_id: turn, transcript_path: transcript, cwd: dir, ...payload,
} });
const check = (name, expected, observationStartedAt = now - 10) => plan.push({ action: "observe", name, expected, observationStartedAt });

event("task_started", "interrupted");
hook("UserPromptSubmit", "interrupted");
event("turn_aborted", "interrupted", { reason: "interrupted", completed_at: now });
hook("Stop", "interrupted");
check("interrupted Stop is silent", false);
hook("SessionEnd");
check("interrupted session cleanup is silent", false);

event("task_started", "normal");
hook("UserPromptSubmit", "normal");
hook("Stop", "normal");
check("Stop before the completion record is silent", false);
event("task_complete", "normal", { completed_at: now, duration_ms: 200 });
check("late normal completion plays on the next observation", true);
check("the same completed turn plays only once", false);
hook("SessionEnd");
check("cleanup of an already-notified task is silent", false);
hook("SessionStart");
hook("SessionEnd");
check("rewrite replay of a prior completion stays silent", false);

event("task_started", "fast");
hook("UserPromptSubmit", "fast");
event("task_complete", "fast", { completed_at: now, duration_ms: 50 });
hook("Stop", "fast");
check("a new fast normal completion plays", true);
event("task_started", "replacement");
hook("UserPromptSubmit", "replacement");
event("turn_aborted", "replacement", { reason: "interrupted", completed_at: now });
hook("Stop", "replacement");
check("unrelated earlier completion cannot authorize this turn", false);
hook("SessionEnd");
check("rewrite interruption remains silent after SessionEnd", false);

event("task_started", "unknown-end");
hook("UserPromptSubmit", "unknown-end");
hook("SessionEnd");
check("session end without normal completion is silent", false);
event("task_started", "partial");
hook("UserPromptSubmit", "partial");
hook("Stop", "partial");
const partial = JSON.stringify({ timestamp: new Date().toISOString(), type: "event_msg",
  payload: { type: "task_complete", turn_id: "partial", started_at: now, completed_at: now } });
append(partial.slice(0, -3));
check("partial completion JSON stays silent", false);
append(partial.slice(-3) + "\n");
check("completed JSON becomes a normal completion", true);

event("task_complete", "history", { completed_at: now - 60 }, new Date((now - 60) * 1000).toISOString());
hook("UserPromptSubmit", "history");
hook("Stop", "history");
check("history before App observation is not replayed", false);
event("task_started", "superseded");
hook("UserPromptSubmit", "superseded");
event("task_complete", "superseded", { completed_at: now });
event("turn_aborted", "superseded", { reason: "interrupted", completed_at: now });
hook("Stop", "superseded");
check("a later interruption supersedes a completion", false);

if (process.argv[2]) {
  const events = fs.readFileSync(process.argv[2], "utf8").split("\n").flatMap(line => {
    try { return [JSON.parse(line)]; } catch { return []; }
  });
  const aborted = events.findLast(item => item.type === "event_msg" && item.payload?.type === "turn_aborted");
  assert.ok(aborted, "real transcript must contain an aborted turn");
  const turn = aborted.payload.turn_id;
  for (const item of events.filter(item => item.type === "event_msg" &&
    item.payload?.turn_id === turn && ["task_started", "turn_aborted"].includes(item.payload.type))) append(JSON.stringify(item) + "\n");
  hook("UserPromptSubmit", turn);
  hook("SessionEnd");
  check("real interrupted/reverted task stays silent", false);
}

event("task_started", "fractional");
hook("UserPromptSubmit", "fractional");
event("task_complete", "fractional", { completed_at: now + 5 }, new Date((now + 5.75) * 1000).toISOString());
hook("Stop", "fractional");
check("a completion in the startup second retains millisecond precision", true, now + 5.5);

fs.writeFileSync(path.join(dir, "plan.json"), JSON.stringify(plan));
fs.writeFileSync(source, `
import Foundation
@main
struct CheckSound {
    static func main() throws {
        let directory = ${JSON.stringify(dir)}
        let transcript = ${JSON.stringify(transcript)}
        let statePath = ${JSON.stringify(statePath)}
        let plan = try JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: directory + "/plan.json"))) as! [[String: Any]]
        let store = TaskTimingStore()
        var observer = CompletionSoundObserver()
        var results: [[String: Any]] = []
        for step in plan {
            switch step["action"] as! String {
            case "append":
                if !FileManager.default.fileExists(atPath: transcript) {
                    FileManager.default.createFile(atPath: transcript, contents: nil)
                }
                let handle = try FileHandle(forWritingTo: URL(fileURLWithPath: transcript))
                try handle.seekToEnd()
                try handle.write(contentsOf: Data((step["text"] as! String).utf8))
                try handle.close()
            case "hook":
                let name = step["name"] as! String
                let script = ["SessionStart", "SessionEnd"].contains(name) ? "agent-lifecycle-writer.js" : "agent-status-writer.js"
                let process = Process()
                process.executableURL = URL(fileURLWithPath: ${JSON.stringify(process.execPath)})
                process.arguments = [${JSON.stringify(path.join(root, "scripts"))} + "/" + script, name]
                var environment = ProcessInfo.processInfo.environment
                environment["AGENT_STATUSBAR_DIR"] = directory
                environment["CODEX_SESSION_INDEX_PATH"] = ${JSON.stringify(index)}
                environment["AGENT_STATUSBAR_DISABLE_AUTO_LAUNCH"] = "1"
                process.environment = environment
                let pipe = Pipe()
                process.standardInput = pipe
                try process.run()
                try pipe.fileHandleForWriting.write(contentsOf: JSONSerialization.data(withJSONObject: step["payload"]!))
                try pipe.fileHandleForWriting.close()
                process.waitUntilExit()
                precondition(process.terminationStatus == 0)
            default:
                let object = try JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: statePath))) as! [String: Any]
                let facts = object["statusFacts"] as? [String: Any]
                let main = facts?["main"] as? [String: Any]
                let record = object["taskRecord"] as? [String: Any]
                let state = main?["state"] as? String ?? object["state"] as? String ?? "idle"
                let mainTurn = main?["turnId"] as? String ?? object["turnId"] as? String ?? ""
                let turn = mainTurn.isEmpty ? record?["turnId"] as? String ?? "" : mainTurn
                let completedAt = state == "done" ? store.completionTimestamp(transcript: transcript, turnId: turn) : 0
                let snapshot = SessionNotificationSnapshot(state: state,
                    timestamp: (object["ts"] as! NSNumber).doubleValue, turnId: turn, completedAt: completedAt)
                let play = observer.consume(["sound-test": snapshot], observationStartedAt: (step["observationStartedAt"] as! NSNumber).doubleValue)
                results.append(["name": step["name"]!, "passed": play == step["expected"] as! Bool,
                    "expectedPlay": step["expected"]!, "actualPlay": play, "state": state,
                    "turnId": turn, "completedAt": completedAt])
            }
        }
        let report: [String: Any] = ["generatedAt": ISO8601DateFormatter().string(from: Date()), "dir": directory, "results": results]
        try JSONSerialization.data(withJSONObject: report, options: [.prettyPrinted, .sortedKeys])
            .write(to: URL(fileURLWithPath: directory + "/report.json"))
    }
}
`);
cp.execFileSync("/usr/bin/swiftc", ["-O", path.join(root, "Sources", "SessionMenuRules.swift"), path.join(root, "Sources", "NotificationSoundRules.swift"),
  path.join(root, "Sources", "TaskTimingStore.swift"), source, "-o", binary]);
cp.execFileSync(binary, [], { stdio: "inherit", timeout: 60000 });
const report = JSON.parse(fs.readFileSync(path.join(dir, "report.json"), "utf8"));
for (const result of report.results) console.log(`${result.passed ? "PASS" : "FAIL"} ${result.name}`);
fs.writeFileSync(path.join(output, "latest.json"), JSON.stringify(report, null, 2));
console.log(`Report: ${path.join(dir, "report.json")}`);
assert.ok(report.results.every(result => result.passed));
