#!/usr/bin/env node
const assert = require("assert/strict");
const cp = require("child_process");
const fs = require("fs");
const path = require("path");

// 失败风险：CLI 仍跳终端、缺失会话误打开、旧 focusTarget 串到其他聊天、
// 删除标记遗漏，以及菜单打开后索引变化被缓存。使用真实 writer、SQLite 和点击入口回放。
const root = path.resolve(__dirname, "..");
const output = path.join(root, ".tmp", "session-opening-e2e");
fs.mkdirSync(output, { recursive: true });
const dir = fs.mkdtempSync(path.join(output, "run-"));
const db = path.join(dir, "state_5.sqlite");
const index = path.join(dir, "session_index.jsonl");
const active = "11111111-1111-4111-8111-111111111111";
const missing = "22222222-2222-4222-8222-222222222222";
const archived = "33333333-3333-4333-8333-333333333333";
const deleted = "44444444-4444-4444-8444-444444444444";
const registered = "55555555-5555-4555-8555-555555555555";
const removed = "66666666-6666-4666-8666-666666666666";
cp.execFileSync("sqlite3", [db, `
  create table threads (id text primary key, archived integer default 0, archived_at integer);
  insert into threads (id) values ('${active}'), ('${deleted}'), ('${removed}'), ('invalid/id');
  insert into threads (id,archived) values ('${archived}',1);
`]);
fs.writeFileSync(index, [active, missing, archived, deleted, registered, removed].map(id => JSON.stringify({ id })).join("\n"));

function writerState(id, entrypoint) {
  cp.execFileSync(process.execPath, [path.join(root, "scripts", "agent-status-writer.js"), "UserPromptSubmit"], {
    input: JSON.stringify({ session_id: id, turn_id: "opening-test", entrypoint, term_program: "ghostty", cwd: dir }),
    env: { ...process.env, AGENT_STATUSBAR_DIR: dir, CODEX_SESSION_INDEX_PATH: index,
      AGENT_STATUSBAR_DISABLE_AUTO_LAUNCH: "1" },
  });
  return JSON.parse(fs.readFileSync(path.join(dir, "state.d", id + ".json"), "utf8"));
}
const cli = writerState(active, "cli");
const app = writerState(active, "codex-desktop");
const cliMissing = writerState(missing, "cli");
const appMissing = writerState(missing, "codex-desktop");
const url = id => [`url:codex://threads/${id}`];
const cases = [
  { name: "indexed CLI opens the same App session", state: cli, expected: url(active) },
  { name: "indexed App opens the same App session", state: app, expected: url(active) },
  { name: "missing CLI does nothing", state: cliMissing, expected: [] },
  { name: "missing App session does nothing", state: appMissing, expected: [] },
  { name: "legacy CLI state opens by ID", state: { id: active, sessionId: active, entrypoint: "cli", termProgram: "ghostty" }, expected: url(active) },
  { name: "unknown source opens by indexed ID", state: { id: active, sessionId: active }, expected: url(active) },
  { name: "archived indexed session is still addressable", state: { ...app, sessionId: archived }, expected: url(archived) },
  { name: "permanently deleted session does nothing", state: { ...app, sessionId: deleted }, deleted: true, expected: [] },
  { name: "invalid ID does nothing even with a database row", state: { ...app, sessionId: "invalid/id" }, expected: [] },
  { name: "empty ID does nothing", state: { id: "", sessionId: "", focusTarget: { kind: "app", appName: "ghostty" } }, expected: [] },
  { name: "legacy filename ID can identify the session", state: { id: active, sessionId: "" }, expected: url(active) },
  { name: "stale focusTarget cannot open a different session", state: { ...app, focusTarget: { kind: "url", url: `codex://threads/${missing}` } }, expected: url(active) },
  { name: "new registration is visible at click time", state: { ...cli, sessionId: registered }, sql: `insert into threads(id) values('${registered}');`, expected: url(registered) },
  { name: "existing row can be opened before removal", state: { ...app, sessionId: removed }, expected: url(removed) },
  { name: "removed row does nothing on next click", state: { ...app, sessionId: removed }, sql: `delete from threads where id='${removed}';`, expected: [] },
  { name: "unavailable database does nothing", state: cli, unavailable: true, expected: [] },
];
fs.writeFileSync(path.join(dir, "cases.json"), JSON.stringify(cases));
const swift = fs.readFileSync(path.join(root, "Sources", "main.swift"), "utf8");
const start = swift.indexOf("    func openSession(_ session: Session)");
const end = swift.indexOf("    func isDesktopSession(", start);
assert.ok(start >= 0 && end > start, "production session click entry must exist");
const entry = swift.slice(start, end);
fs.writeFileSync(path.join(dir, "VerifyOpening.swift"), `
import Foundation

final class WorkspaceRecorder {
    var opened: [String] = []
    func open(_ url: URL) { opened.append("url:" + url.absoluteString) }
}
enum NSWorkspace { static let shared = WorkspaceRecorder() }
struct FocusTarget {
    let kind: String
    let url: String
    let bundleId: String
    let appName: String
}
struct Session {
    let id: String
    let sessionId: String
    let provider: String
    let hostSessionId: String
    let target: FocusTarget
    init(_ data: [String: Any]) {
        sessionId = data["sessionId"] as? String ?? ""
        provider = data["provider"] as? String ?? "codex"
        hostSessionId = data["hostSessionId"] as? String ?? ""
        id = data["id"] as? String ?? sessionId
        let focus = data["focusTarget"] as? [String: Any] ?? [:]
        target = FocusTarget(kind: focus["kind"] as? String ?? "none", url: focus["url"] as? String ?? "",
            bundleId: focus["bundleId"] as? String ?? "", appName: focus["appName"] as? String ?? "")
    }
}
final class ClickController {
    let threadMetadataStore: ThreadMetadataStore
    var deleted = false
    init(database: String) { threadMetadataStore = ThreadMetadataStore(sqlitePath: database) }
    func isDeletedThread(_ session: Session) -> Bool { deleted }
    func refreshClaudeSessionMetadata() {}
    func isDisappearedClaudeSession(_ session: Session) -> Bool { false }
    func focusTarget(for session: Session) -> FocusTarget { session.target }
    func openURLTarget(_ target: FocusTarget) { NSWorkspace.shared.opened.append("url:" + target.url) }
    func openCodex(bundleId: String) { NSWorkspace.shared.opened.append("bundle:" + bundleId) }
    func openApplication(named name: String) { NSWorkspace.shared.opened.append("app:" + name) }
${entry}
}
@main
struct VerifyOpening {
    static func main() throws {
        let database = ${JSON.stringify(db)}
        let controller = ClickController(database: database)
        let cases = try JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: ${JSON.stringify(path.join(dir, "cases.json"))}))) as! [[String: Any]]
        var results: [[String: Any]] = []
        for item in cases {
            if let sql = item["sql"] as? String {
                let process = Process()
                process.executableURL = URL(fileURLWithPath: "/usr/bin/sqlite3")
                process.arguments = [database, sql]
                try process.run()
                process.waitUntilExit()
                precondition(process.terminationStatus == 0)
            }
            let target = item["unavailable"] as? Bool == true ? ClickController(database: database + ".missing") : controller
            target.deleted = item["deleted"] as? Bool ?? false
            NSWorkspace.shared.opened = []
            target.openSession(Session(item["state"] as! [String: Any]))
            let actual = NSWorkspace.shared.opened
            let expected = item["expected"] as! [String]
            results.append(["name": item["name"]!, "actual": actual, "expected": expected, "passed": actual == expected])
        }
        let report: [String: Any] = ["generatedAt": ISO8601DateFormatter().string(from: Date()), "dir": ${JSON.stringify(dir)}, "results": results]
        try JSONSerialization.data(withJSONObject: report, options: [.prettyPrinted, .sortedKeys])
            .write(to: URL(fileURLWithPath: ${JSON.stringify(path.join(dir, "report.json"))}))
    }
}
`);
cp.execFileSync("/usr/bin/swiftc", [path.join(root, "Sources", "ThreadMetadataStore.swift"),
  path.join(root, "Sources", "SessionVisibilityRules.swift"),
  path.join(dir, "VerifyOpening.swift"), "-o", path.join(dir, "verify-opening")]);
cp.execFileSync(path.join(dir, "verify-opening"), [], { stdio: "inherit" });
const report = JSON.parse(fs.readFileSync(path.join(dir, "report.json"), "utf8"));
for (const result of report.results) console.log(`${result.passed ? "PASS" : "FAIL"} ${result.name}: ${JSON.stringify(result.actual)}`);
fs.writeFileSync(path.join(output, "latest.json"), JSON.stringify(report, null, 2));
console.log(`Report: ${path.join(dir, "report.json")}`);
assert.ok(report.results.every(result => result.passed));
