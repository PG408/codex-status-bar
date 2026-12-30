#!/usr/bin/env node
// 失败方式：首次缺元数据丢整轮；嵌套 CLI 借用远祖桌面身份；sh/zsh 层被误认；
// 已有 CLI ID 时绕过匹配或仍启动 ps；ps 失败/深链放行；重复校验多次读取祖先；
// 补齐元数据后换文件/误迁移/重复完成；测试污染真实 HOME。
const assert = require("assert/strict");
const cp = require("child_process");
const fs = require("fs");
const path = require("path");
const root = path.resolve(__dirname, "..");
const output = path.join(root, ".tmp/claude-first-turn-e2e");
fs.mkdirSync(output, { recursive: true });
const dir = fs.mkdtempSync(path.join(output, "run-"));
const host = "local_11111111-1111-4111-8111-111111111111";
const results = [], groups = [], migrationRoots = [];
function json(file, value) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value)); }
function check(value, name) { assert.ok(value, name); results.push({ name, passed: true }); console.log("PASS " + name); }
// 临时启动器只启动并等待子进程；保留真实可执行路径，不启动 Claude 或调用模型。
const launcherSource = path.join(dir, "launcher.c"), launcherBinary = path.join(dir, "launcher");
fs.writeFileSync(launcherSource, `
#include <spawn.h>
#include <sys/wait.h>
#include <errno.h>
extern char **environ;
int main(int argc, char **argv) {
  if (argc < 3) return 2;
  pid_t child; int status;
  int error = posix_spawn(&child, argv[2], 0, 0, argv + 2, environ);
  if (error) return error;
  while (waitpid(child, &status, 0) < 0) if (errno != EINTR) return 3;
  return WIFEXITED(status) ? WEXITSTATUS(status) : 128 + WTERMSIG(status);
}
`);
const compile = cp.spawnSync("/usr/bin/cc", [launcherSource, "-o", launcherBinary], { encoding: "utf8", timeout: 30000 });
assert.equal(compile.status, 0, compile.stderr);
function launcher(file) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.copyFileSync(launcherBinary, file); fs.chmodSync(file, 0o755); return file; }
const helper = launcher(path.join(dir, "Claude.app/Contents/Helpers/disclaimer"));
const otherHelper = launcher(path.join(dir, "Other.app/Contents/Helpers/disclaimer"));
const cli = launcher(path.join(dir, "Application Support/claude-code/claude"));
const codex = launcher(path.join(dir, "cli/codex"));
const wrapper = path.join(dir, "wait.sh"), relay = path.join(dir, "relay.js"), trace = path.join(dir, "trace.js");
fs.writeFileSync(wrapper, '"$@"\nresult=$?\nexit "$result"\n');
fs.writeFileSync(relay, 'const cp=require("child_process");const r=cp.spawnSync(process.argv[2],process.argv.slice(3),{stdio:"inherit"});process.exit(r.status??1);\n');
fs.writeFileSync(trace, `
const fs = require("fs"), cp = require("child_process");
const original = cp.execFileSync;
cp.execFileSync = function(file, args, options) {
  if (file === "/bin/ps") {
    fs.appendFileSync(process.env.REPLAY_PS_LOG, "ps\\n");
    if (process.env.REPLAY_PS_FAILURE === "1") throw new Error("injected ancestry read failure");
  }
  return original.call(this, file, args, options);
};
`);
function scenario(name) {
  const home = path.join(dir, name, "home"); fs.mkdirSync(home, { recursive: true });
  const env = { ...process.env, HOME: home, CFFIXED_USER_HOME: home, CODEX_HOME: path.join(home, ".codex"),
    CLAUDE_CONFIG_DIR: path.join(home, ".claude"), ZDOTDIR: home, BASH_ENV: "",
    AGENT_STATUSBAR_DIR: path.join(home, ".agent-status-bar"), AGENT_STATUSBAR_DISABLE_AUTO_LAUNCH: "1",
    AGENT_STATUSBAR_DISABLE_SELF_REPAIR: "1", AGENT_STATUSBAR_MIN_TOOL_VISIBLE_MS: "0",
    CLAUDE_CODE_ENTRYPOINT: "claude-desktop", CLAUDE_CODE_HOST_SESSION_ID: host,
    REPLAY_PS_LOG: path.join(home, "ps.log") };
  delete env.AGENT_STATUSBAR_STATE_DIR; delete env.CODEX_STATUSBAR_STATE_DIR;
  const metadata = path.join(home, "Library/Application Support/Claude/claude-code-sessions/account/org", host + ".json");
  const stateDir = path.join(env.AGENT_STATUSBAR_DIR, "state.d"), stateFile = path.join(stateDir, "claude-" + host + ".json");
  const transcript = path.join(home, "task.jsonl"); fs.writeFileSync(transcript, "");
  function hook(event, { shape = "shell", id = "first-cli", turn = "first", failPS = false } = {}) {
    fs.writeFileSync(env.REPLAY_PS_LOG, "");
    const writer = ["SessionStart", "SessionEnd"].includes(event) ? "agent-lifecycle-writer.js" : "agent-status-writer.js";
    let args = [process.execPath, "--require", trace, path.join(root, "scripts", writer), event, "--provider", "claude"];
    if (shape === "zsh") args = ["/bin/zsh", "-f", wrapper, ...args];
    if (["shell", "nested-shell"].includes(shape)) args = ["/bin/sh", wrapper, ...args];
    if (shape === "deep") for (let index = 0; index < 12; index++) args = ["/bin/sh", wrapper, ...args];
    if (shape.startsWith("nested-")) {
      args = [cli, wrapper, ...args];
      if (shape === "nested-node") args = [process.execPath, relay, ...args];
      else args = [shape === "nested-codex" ? codex : "/bin/sh", wrapper, ...args];
    }
    if (shape !== "direct") args = [shape === "other-app" ? otherHelper : helper, wrapper, cli, wrapper, ...args];
    const command = args.shift();
    const r = cp.spawnSync(command, args, { cwd: home, env: { ...env, REPLAY_PS_FAILURE: failPS ? "1" : "0" },
      input: JSON.stringify({ session_id: id, prompt_id: turn, source: "startup", transcript_path: transcript,
        tool_name: "Bash", tool_use_id: "tool", session_title: "First turn" }),
      encoding: "utf8", timeout: 15000 });
    assert.equal(r.status, 0, r.error?.message || r.stderr || r.signal); assert.equal(r.stdout, "", "hook stdout stays empty");
    return fs.readFileSync(env.REPLAY_PS_LOG, "utf8").trim().split("\n").filter(Boolean).length;
  }
  return { home, env, metadata, stateDir, stateFile, hook, read: () => JSON.parse(fs.readFileSync(stateFile)) };
}
for (const name of ["missing-metadata", "missing-cli-field"]) {
  const s = scenario(name), frames = [];
  if (name === "missing-cli-field") json(s.metadata, { sessionId: host, title: "Pending metadata" });
  let count = s.hook("SessionStart");
  check(fs.existsSync(s.stateFile) && s.read().state === "idle" && count === 3, name + " accepts lifecycle through real shell/CLI/helper chain once");
  count = s.hook("UserPromptSubmit", { shape: "zsh" });
  check(s.read().state === "thinking" && s.read().cliSessionId === "first-cli" && count === 3,
    name + " accepts first Prompt through zsh without repeated ancestry queries");
  s.hook("PreToolUse"); check(s.read().state === "tool", name + " first round tool is visible");
  s.hook("PostToolUse"); s.hook("Stop"); frames.push(s.read());
  check(s.read().taskRecord.state === "completed", name + " first Stop supplies normal completion evidence");
  const initialRoot = path.join(s.home, "migration-first");
  json(path.join(initialRoot, path.basename(s.stateFile)), s.read()); migrationRoots.push(initialRoot);
  json(s.metadata, { sessionId: host, cliSessionId: "first-cli", title: "Metadata ready" });
  count = s.hook("Stop", { shape: "direct", failPS: true }); frames.push(s.read());
  check(count === 0 && s.read().taskRecord.completedAt === frames[0].taskRecord.completedAt,
    name + " authoritative metadata skips ps and preserves first completion");
  count = s.hook("UserPromptSubmit", { shape: "direct", turn: "second", failPS: true }); frames.push(s.read());
  check(count === 0 && s.read().taskRecord.turnId === "second", name + " next Prompt continues canonical host state without ps");
  s.hook("Stop", { shape: "direct", turn: "second", failPS: true }); frames.push(s.read());
  json(s.metadata, { sessionId: host, cliSessionId: "rotated-cli" });
  s.hook("UserPromptSubmit", { shape: "direct", id: "rotated-cli", turn: "third", failPS: true });
  check(s.read().sessionId === host && s.read().cliSessionId === "rotated-cli" &&
    fs.readdirSync(s.stateDir).filter(file => file.endsWith(".json")).length === 1,
    name + " metadata completion and CLI rotation never create duplicate state files");
  groups.push({ name, frames }); migrationRoots.push(s.stateDir);
}
for (const shape of ["nested-shell", "nested-node", "nested-codex", "other-app", "deep"]) {
  const s = scenario(shape);
  s.hook("SessionStart", { shape }); s.hook("UserPromptSubmit", { shape });
  check(!fs.existsSync(s.stateFile), shape + " cannot use inherited desktop environment when metadata is missing");
}
const failure = scenario("ps-failure");
failure.hook("SessionStart", { failPS: true }); failure.hook("UserPromptSubmit", { failPS: true });
check(!fs.existsSync(failure.stateFile), "ps failure rejects lifecycle and status without creating state");
const known = scenario("known-cli");
json(known.metadata, { sessionId: host, cliSessionId: "official" });
json(known.stateFile, { provider: "claude", sessionId: host, cliSessionId: "official", hostSessionId: host, state: "tool", ts: 42 });
const before = fs.readFileSync(known.stateFile);
check(known.hook("SessionStart", { id: "nested" }) === 0 && known.hook("UserPromptSubmit", { id: "nested" }) === 0 &&
  fs.readFileSync(known.stateFile).equals(before), "known mismatching metadata rejects even a direct helper chain without ps or overwrite");
check(known.hook("SessionStart", { shape: "direct", id: "official", failPS: true }) === 0 &&
  known.hook("UserPromptSubmit", { shape: "direct", id: "official", failPS: true }) === 0 && known.read().state === "thinking",
  "known matching metadata remains authoritative without process lookup");
check(known.hook("SessionEnd", { shape: "direct", id: "official", failPS: true }) === 0,
  "known lifecycle cleanup also avoids Codex process detection and all ps calls");
json(path.join(dir, "frames.json"), { groups, migrationRoots });
const main = fs.readFileSync(path.join(root, "Sources/main.swift"), "utf8");
function block(signature) {
  const start = main.indexOf(signature); assert.ok(start >= 0, signature);
  let end = main.indexOf("{", start), depth = 1;
  while (depth && ++end < main.length) { if (main[end] === "{") depth++; if (main[end] === "}") depth--; }
  assert.equal(depth, 0); return main.slice(start, end + 1);
}
const methods = ["notificationSnapshots()", "completionTimestamp(for", "completionNoticeSessions()", "transcriptTerminalState(\n", "transcriptTail(ofFileAt"];
const source = `
import Foundation
final class Controller {
${block("    enum State:")}
${block("    struct Session {")}
    var sessions: [String: Session] = [:]
    let taskTimingStore = TaskTimingStore()
    var transcriptStates: [String: (size: UInt64, modified: Date, state: TranscriptTerminalState)] = [:]
    func isDeletedThread(_ session: Session) -> Bool { false }
    func isSuppressedSession(_ session: Session) -> Bool { false }
    func isDisappearedClaudeSession(_ session: Session) -> Bool { false }
    func isArchivedThread(_ session: Session) -> Bool { false }
    func surfaceTag(for session: Session) -> String { "" }
    func sessionName(for session: Session) -> String { session.threadName }
${methods.map(name => block("    func " + name)).join("\n")}
}
@main struct Replay {
    static func main() throws {
        let data = try JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: ${JSON.stringify(path.join(dir, "frames.json"))}))) as! [String: Any]
        var checks: [[String: Any]] = []
        func check(_ passed: Bool, _ name: String) { checks.append(["name": name, "passed": passed]); print((passed ? "PASS " : "FAIL ") + name) }
        for group in data["groups"] as! [[String: Any]] {
            let name = group["name"] as! String, frames = group["frames"] as! [[String: Any]]
            let c = Controller(); var observer = CompletionSoundObserver(), notices = CompletionNoticeState()
            for (index, raw) in frames.enumerated() {
                let id = "claude-${host}"
                c.sessions[id] = Controller.Session(json: raw, id: id)
                let keys = observer.consumeKeys(c.notificationSnapshots(), observationStartedAt: 0)
                notices = CompletionNoticeRules.update(notices, sessions: c.completionNoticeSessions(), newCompletionKeys: keys, now: (raw["ts"] as! NSNumber).doubleValue)
                if index == 0 {
                    check(keys.count == 1 && notices.unread[id]?.turnId == "first" && notices.banner?.sessionId == id,
                        name + " first round reaches sound gate unread and completion banner")
                } else if index == 1 {
                    check(keys.isEmpty && notices.unread.count == 1 && notices.banner?.additionalCount == 0,
                        name + " metadata arrival does not replay first completion")
                } else if index == 2 {
                    check(keys.isEmpty && notices.unread.isEmpty, name + " second Prompt clears first unread normally")
                } else {
                    check(keys.count == 1 && notices.unread[id]?.turnId == "second", name + " second normal completion still notifies")
                }
            }
        }
        for directory in data["migrationRoots"] as! [String] {
            var aliasesCalled = false
            let migration = ClaudeSessionStateMigrator.migrate(directory: directory) { _ in aliasesCalled = true; return true }
            check(!migration.changed && migration.supersededFiles.isEmpty && !aliasesCalled,
                "canonical first-turn and later states do not trigger legacy migration: " + (directory as NSString).lastPathComponent)
        }
        try JSONSerialization.data(withJSONObject: ["checks": checks], options: [.prettyPrinted,.sortedKeys])
            .write(to: URL(fileURLWithPath: ${JSON.stringify(path.join(dir, "native.json"))}))
        if checks.contains(where: { $0["passed"] as? Bool != true }) { exit(1) }
    }
}
`;
fs.writeFileSync(path.join(dir, "Replay.swift"), source);
let nativePassed = false;
try {
  const sources = ["SessionStateRules", "TranscriptStateRules", "SessionMenuRules", "NotificationSoundRules", "StatusBarTitleRules", "CompletionNoticeRules",
    "TaskTimingStore", "ClaudeSessionMetadataRules", "ClaudeSessionMetadataStore", "ClaudeSessionIdentityRules", "ClaudeSessionStateMigrator"];
  let r = cp.spawnSync("/usr/bin/swiftc", [...sources.map(name => path.join(root, "Sources", name + ".swift")), path.join(dir, "Replay.swift"), "-o", path.join(dir, "replay")], { encoding: "utf8", timeout: 120000 });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  r = cp.spawnSync(path.join(dir, "replay"), [], { env: scenario("native").env, encoding: "utf8", timeout: 30000 });
  assert.equal(r.status, 0, r.stdout + r.stderr); console.log(r.stdout);
  results.push(...JSON.parse(fs.readFileSync(path.join(dir, "native.json"))).checks);
  nativePassed = true;
} finally {
  json(path.join(dir, "report.json"), { results, passed: nativePassed && results.every(item => item.passed), frames: path.join(dir, "frames.json") });
  console.log("Report: " + path.join(dir, "report.json"));
}
