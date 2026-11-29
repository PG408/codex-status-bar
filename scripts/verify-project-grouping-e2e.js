#!/usr/bin/env node
// 失败方式：实时 cwd 覆盖固定项目、Claude originCwd 兜底失效、旧 SQLite 缺列丢归档；
// 目录前缀误合并、未选最外层、不可见外层泄漏进分组、同名独立目录合并、会话 ID 改变。
const assert = require("assert/strict");
const cp = require("child_process");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const root = path.resolve(__dirname, "..");
const output = path.join(root, ".tmp/project-grouping-e2e");
fs.mkdirSync(output, { recursive: true });
const dir = fs.mkdtempSync(path.join(output, "run-")), home = path.join(dir, "home");
const project = path.join(dir, "projects/parallel-knowledge-review"), liveCwd = path.join(project, "tests/runs/migrate-20261128");
const host = "local_11111111-1111-4111-8111-111111111111", codex = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const metadataRoot = path.join(home, "Library/Application Support/Claude/claude-code-sessions");
const metadataPath = path.join(metadataRoot, "account/org", host + ".json");
const db = path.join(home, ".codex/state_5.sqlite"), legacyDB = path.join(dir, "legacy.sqlite");
const env = { ...process.env, HOME: home, CFFIXED_USER_HOME: home, AGENT_STATUSBAR_DIR: path.join(home, ".agent-status-bar"),
  AGENT_STATUSBAR_DISABLE_AUTO_LAUNCH: "1", AGENT_STATUSBAR_DISABLE_SELF_REPAIR: "1", CODEX_SESSION_INDEX_PATH: path.join(home, ".codex/session_index.jsonl"),
  CLAUDE_CODE_ENTRYPOINT: "claude-desktop", CLAUDE_CODE_HOST_SESSION_ID: host };
function run(command, args, options = {}) {
  const r = cp.spawnSync(command, args, { cwd: root, env, encoding: "utf8", timeout: 120000, ...options });
  assert.equal(r.status, 0, r.stdout + r.stderr); return r.stdout;
}
function json(file, value) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value, null, 2)); }
const sql = value => "'" + value.replaceAll("'", "''") + "'";
json(metadataPath, { sessionId: host, cliSessionId: "claude-main", title: "t2e", cwd: project, originCwd: path.join(dir, "wrong-origin") });
fs.mkdirSync(path.dirname(db), { recursive: true });
fs.writeFileSync(env.CODEX_SESSION_INDEX_PATH, JSON.stringify({ id: codex }));
run("sqlite3", [db, `create table threads(id text primary key, archived integer, archived_at real, cwd text); insert into threads values(${sql(codex)},0,NULL,${sql(project)});`]);
run("sqlite3", [legacyDB, `create table threads(id text primary key, archived integer, archived_at real); insert into threads values(${sql(codex)},1,123);`]);
const states = {};
for (const provider of ["codex", "claude"]) {
  run(process.execPath, ["scripts/agent-status-writer.js", "UserPromptSubmit", "--provider", provider], {
    input: JSON.stringify({ session_id: provider === "claude" ? "claude-main" : codex, cwd: liveCwd, prompt_id: "turn", turn_id: "turn" }) });
  const id = provider === "claude" ? "claude-" + host : codex;
  states[id] = JSON.parse(fs.readFileSync(path.join(env.AGENT_STATUSBAR_DIR, "state.d", id + ".json")));
  assert.equal(states[id].project, "migrate-20261128");
  const firstPrompt = states[id].lastPromptAt;
  assert.ok(firstPrompt > 0);
  for (const event of ["PreToolUse", "PostToolUse"]) {
    run(process.execPath, ["scripts/agent-status-writer.js", event, "--provider", provider], { input: JSON.stringify({
      session_id: provider === "claude" ? "claude-main" : codex, prompt_id: "turn", turn_id: "turn", cwd: liveCwd,
      tool_name: "Bash", tool_use_id: "tool-1" }) });
    const state = JSON.parse(fs.readFileSync(path.join(env.AGENT_STATUSBAR_DIR, "state.d", id + ".json")));
    assert.equal(state.lastPromptAt, firstPrompt, provider + " tool event must preserve prompt ordering");
    assert.ok(state.ts > firstPrompt);
    states[id] = state;
  }
  let requestTime;
  for (let repeat = 0; repeat < 2; repeat++) {
    run(process.execPath, ["scripts/agent-status-writer.js", "PermissionRequest", "--provider", provider], { input: JSON.stringify({
      session_id: provider === "claude" ? "claude-main" : codex, prompt_id: "turn", turn_id: "turn", cwd: liveCwd,
      tool_name: "Bash", tool_use_id: "permission-1" }) });
    const state = JSON.parse(fs.readFileSync(path.join(env.AGENT_STATUSBAR_DIR, "state.d", id + ".json")));
    assert.ok(state.attentionRequestedAt > 0);
    if (requestTime) assert.equal(state.attentionRequestedAt, requestTime, "repeated permission event cannot reorder request");
    requestTime = state.attentionRequestedAt;
    assert.equal(state.lastPromptAt, firstPrompt);
  }
  run(process.execPath, ["scripts/agent-lifecycle-writer.js", "SessionStart", "--provider", provider], { input: JSON.stringify({
    session_id: provider === "claude" ? "claude-main" : codex, source: "compact", cwd: liveCwd }) });
  states[id] = JSON.parse(fs.readFileSync(path.join(env.AGENT_STATUSBAR_DIR, "state.d", id + ".json")));
  assert.equal(states[id].lastPromptAt, firstPrompt, "lifecycle writer must preserve prompt time");
}
json(path.join(dir, "states.json"), states);
let promptOrder = 1000;
const snapshot = (id, directory, state = "thinking") => ({ id, directory, state, project: "live-child", lastPromptAt: promptOrder--, timestamp: 2000 });
const cases = [
  { name: "nested directories merge into outermost visible project", rows: [snapshot("deep", project + "/tests/runs"), snapshot("middle", project + "/tests"), snapshot("outer", project)], expected: [{ title: "parallel-knowledge-review", ids: ["deep", "middle", "outer"] }] },
  { name: "similar prefix is not a descendant", rows: [snapshot("b", project + "/b"), snapshot("bc", project + "/bc")], expected: [{ title: "b", ids: ["b"] }, { title: "bc", ids: ["bc"] }] },
  { name: "invisible outer directory cannot absorb visible child", rows: [snapshot("outer", project), snapshot("child", project + "/tests")], visible: ["child"], expected: [{ title: "tests", ids: ["child"] }] },
  { name: "same basenames in independent directories stay separate", rows: [snapshot("a", path.join(dir, "a/repo")), snapshot("b", path.join(dir, "b/repo"))], expected: [{ title: "repo", ids: ["a"] }, { title: "repo", ids: ["b"] }] },
  { name: "lexical normalization preserves directory boundaries", rows: [snapshot("child", project + "/tests/./runs/../runs/"), snapshot("outer", project + "/")], expected: [{ title: "parallel-knowledge-review", ids: ["child", "outer"] }] },
  { name: "attention stays in project and participates in nested merging", rows: [snapshot("attention", project, "permission"), snapshot("child", project + "/tests")], expected: [{ title: "parallel-knowledge-review", ids: ["attention", "child"] }] },
  { name: "prompt time outranks status and later tool timestamps", rows: [{ ...snapshot("old", project, "permission"), lastPromptAt: 10, timestamp: 9999 }, { ...snapshot("new", project), lastPromptAt: 20, timestamp: 21 }], expected: [{ title: "parallel-knowledge-review", ids: ["new", "old"] }] },
  { name: "legacy timestamp fallback orders project groups", rows: [{ ...snapshot("old", project), lastPromptAt: 10 }, { ...snapshot("legacy", path.join(dir, "other")), lastPromptAt: 0, timestamp: 30 }, { ...snapshot("nested", project + "/tests"), lastPromptAt: 40 }], expected: [{ title: "parallel-knowledge-review", ids: ["nested", "old"] }, { title: "other", ids: ["legacy"] }] },
];
json(path.join(dir, "cases.json"), cases);
const main = fs.readFileSync(path.join(root, "Sources/main.swift"), "utf8");
function block(signature) {
  const start = main.indexOf(signature); assert.ok(start >= 0, signature);
  let end = main.indexOf("{", start), depth = 1;
  while (depth && ++end < main.length) { if (main[end] === "{") depth++; if (main[end] === "}") depth--; }
  assert.equal(depth, 0); return main.slice(start, end + 1);
}
const source = `
import Foundation
final class Controller {
${block("    enum State:")}
${block("    struct Session {")}
    var threadMetadata: [String: ThreadMetadata] = [:]
    var claudeThreadMetadata: [String: ClaudeSessionMetadata] = [:]
    var completionNotices = CompletionNoticeState()
${block("    func menuSnapshots(_")}
}
@main struct Replay {
 static func main() throws {
    let directory = ${JSON.stringify(dir)}
    let raw = try JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: directory + "/states.json"))) as! [String: [String: Any]]
    let sessions = raw.keys.sorted().map { Controller.Session(json: raw[$0]!, id: $0) }
    let c = Controller()
    let store = ThreadMetadataStore(sqlitePath: ${JSON.stringify(db)})
    let claude = ClaudeSessionMetadataStore(rootPath: ${JSON.stringify(metadataRoot)})
    let refs = [ClaudeSessionReference(id: "claude-${host}", hostSessionId: "${host}", cliSessionId: "claude-main")]
    c.threadMetadata = store.metadata(for: ["${codex}"])
    c.claudeThreadMetadata = claude.snapshot(for: refs).metadata
    var checks: [[String: Any]] = [], evidence: [[String: Any]] = []
    func check(_ passed: Bool, _ name: String) { checks.append(["name": name, "passed": passed]); print((passed ? "PASS " : "FAIL ") + name) }
    let fixed = c.menuSnapshots(sessions)
    check(fixed.allSatisfy { $0.directory == ${JSON.stringify(project)} }, "production snapshots prefer Claude metadata cwd and Codex SQLite cwd over live hook project")
    let orderedIds = sessions.sorted { $0.lastPromptAt > $1.lastPromptAt }.map(\\.id)
    check(SessionMenuRules.sections(fixed) == [MenuSessionSection(title: "parallel-knowledge-review", ids: orderedIds)], "both providers group under the same fixed project in prompt order")
    check(fixed.map(\\.id) == sessions.map(\\.id) && sessions.allSatisfy { $0.project == "migrate-20261128" }, "grouping preserves session identities and original state")
    for cwd: Any in ["", 42] {
        try JSONSerialization.data(withJSONObject: ["sessionId": "${host}", "cliSessionId": "claude-main", "cwd": cwd, "originCwd": ${JSON.stringify(project)}])
            .write(to: URL(fileURLWithPath: ${JSON.stringify(metadataPath)}))
        c.claudeThreadMetadata = claude.snapshot(for: refs).metadata
        check(c.menuSnapshots(sessions).allSatisfy { $0.directory == ${JSON.stringify(project)} }, "missing or malformed Claude cwd falls back to originCwd")
    }
    let legacy = ThreadMetadataStore(sqlitePath: ${JSON.stringify(legacyDB)}).metadata(for: ["${codex}"])
    check(legacy["${codex}"]?.archived == true && legacy["${codex}"]?.cwd == "", "SQLite without cwd retains archive metadata")
    c.threadMetadata = legacy; c.claudeThreadMetadata = [:]
    let fallback = SessionMenuRules.sections(c.menuSnapshots(sessions))
    check(fallback == [MenuSessionSection(title: "migrate-20261128", ids: orderedIds)], "missing fixed directories retain legacy grouping")
    let cases = try JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: directory + "/cases.json"))) as! [[String: Any]]
    for item in cases {
        let rows = item["rows"] as! [[String: Any]]
        let visible = item["visible"] as? [String]
        let snapshots = rows.filter { visible?.contains($0["id"] as! String) ?? true }.map {
            MenuSessionSnapshot(id: $0["id"] as! String, project: $0["project"] as! String, state: $0["state"] as! String, directory: $0["directory"] as! String,
                lastPromptAt: ($0["lastPromptAt"] as! NSNumber).doubleValue, timestamp: ($0["timestamp"] as! NSNumber).doubleValue)
        }
        let sections = SessionMenuRules.sections(snapshots)
        let expected = (item["expected"] as! [[String: Any]]).map { MenuSessionSection(title: $0["title"] as! String, ids: $0["ids"] as! [String]) }
        check(sections == expected, item["name"] as! String)
        check(Set(sections.flatMap(\\.ids)) == Set(snapshots.map(\\.id)) && sections.flatMap(\\.ids).count == snapshots.count,
              (item["name"] as! String) + " preserves each visible identity exactly once")
        evidence.append(["name": item["name"]!, "sections": sections.map { ["title": $0.title, "ids": $0.ids] as [String: Any] }])
    }
    try JSONSerialization.data(withJSONObject: ["checks": checks, "groups": evidence, "passed": !checks.contains { $0["passed"] as? Bool == false }], options: [.prettyPrinted,.sortedKeys])
        .write(to: URL(fileURLWithPath: directory + "/report.json"))
    if checks.contains(where: { $0["passed"] as? Bool == false }) { exit(1) }
 }
}
`;
fs.writeFileSync(path.join(dir, "Replay.swift"), source);
const hashes = () => [db, legacyDB].map(file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"));
const before = hashes();
try {
  const sources = ["SessionStateRules", "TranscriptStateRules", "SessionMenuRules", "ThreadMetadataStore", "ClaudeSessionMetadataStore", "ClaudeSessionMetadataRules", "StatusBarTitleRules", "CompletionNoticeRules", "NotificationSoundRules"];
  run("/usr/bin/swiftc", [...sources.map(name => path.join(root, "Sources", name + ".swift")), path.join(dir, "Replay.swift"), "-o", path.join(dir, "replay")]);
  console.log(run(path.join(dir, "replay"), []));
  assert.deepEqual(hashes(), before, "native metadata reads must not modify SQLite files");
} finally { console.log("Report: " + path.join(dir, "report.json")); }
