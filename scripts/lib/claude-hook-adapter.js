const CLAUDE_BUNDLE_ID = "com.anthropic.claudefordesktop";
const path = require("path");
const MAX_PROCESS_DEPTH = 12;
const INTERRUPTIONS = new Set([
  "[Request interrupted by user]",
  "[Request interrupted by user for tool use]",
]);

function providerFromArgs(argv = process.argv) {
  const index = argv.indexOf("--provider");
  return index < 0 ? "codex" : argv[index + 1] || "unknown";
}

// 桌面 host ID 是会话身份；是否接受事件由元数据和进程规则判断。
function claudeSessionId(payload, env) {
  return env.CLAUDE_CODE_HOST_SESSION_ID?.toLowerCase() || payload.session_id || payload.sessionId || "";
}

function hasDesktopCLIId(desktopSession) {
  return desktopSession?.cliSessionId != null && desktopSession.cliSessionId !== "";
}

// 压缩是未结束轮次的维护过程；相同 turn ID 不代表该轮仍在运行。
function canCompactClaudeMain(main = {}, taskRecord) {
  if (!["thinking", "tool", "compacting", "permission", "needs_input", "background"].includes(main.state)) return false;
  const sameTask = taskRecord && (!taskRecord.turnId || taskRecord.turnId === main.turnId);
  return !sameTask || !["completed", "interrupted", "failed"].includes(taskRecord.state);
}

function isClaudeCLIProcess(process) {
  return typeof process?.executable === "string" && path.basename(process.executable) === "claude";
}

// 从钩子一侧向上，仅检查最近的 CLI。嵌套 CLI 不能借用更远的桌面祖先进程。
function isDirectDesktopCLI(processChain) {
  if (!Array.isArray(processChain)) return false;
  const seen = new Set();
  for (let index = 0; index < Math.min(processChain.length, MAX_PROCESS_DEPTH); index++) {
    const current = processChain[index];
    if (!Number.isInteger(current?.pid) || current.pid <= 0 || seen.has(current.pid) ||
        !Number.isInteger(current.ppid) || current.ppid <= 0) return false;
    seen.add(current.pid);
    if (index > 0 && processChain[index - 1].ppid !== current.pid) return false;
    if (!isClaudeCLIProcess(current)) continue;
    const parent = processChain[index + 1];
    return index + 1 < MAX_PROCESS_DEPTH && Number.isInteger(parent?.pid) && parent.pid === current.ppid &&
      !seen.has(parent.pid) && typeof parent.executable === "string" && path.isAbsolute(parent.executable) &&
      /\/Claude\.app\/Contents\/Helpers\/disclaimer$/.test(path.normalize(parent.executable));
  }
  return false;
}

function adaptClaudeHook(event, payload, env, previous = {}, desktopSession = null, processChain = []) {
  const hostSessionId = env.CLAUDE_CODE_HOST_SESSION_ID || "";
  if (env.CLAUDE_CODE_ENTRYPOINT !== "claude-desktop" ||
      !/^local_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(hostSessionId) ||
      typeof payload.session_id !== "string" || !payload.session_id.trim() ||
      (hasDesktopCLIId(desktopSession) ? desktopSession.cliSessionId !== payload.session_id : !isDirectDesktopCLI(processChain))) return null;
  if (["PreToolUse", "PostToolUse", "PostToolUseFailure"].includes(event) &&
      String(payload.tool_name || "").startsWith("mcp__ccd_turn__")) return null;
  if (event === "Notification" ||
      (event === "PermissionRequest" && payload.tool_name === "AskUserQuestion")) return null;
  if (event === "SubagentStop") {
    const key = String(payload.agent_id || "").replace(/[^A-Za-z0-9_.-]/g, "").slice(0, 80);
    if (!key || !previous.statusFacts?.subagents?.[key]) return null;
  }
  const adapted = { ...payload, session_id: claudeSessionId(payload, env),
    cli_session_id: payload.session_id, turn_id: payload.prompt_id || "" };
  if (payload.tool_name === "AskUserQuestion") adapted.tool_name = "request_user_input";
  if (event === "PostToolUseFailure") event = "PostToolUse";
  if (event === "StopFailure") {
    event = "Stop";
    adapted.claude_stop_failure = true;
    delete adapted.agent_id;
    delete adapted.agent_type;
  }
  if (event === "SessionStart" && payload.source === "compact") event = "PostCompact";
  return { event, payload: adapted };
}

function claudeSessionFields(payload, previous, env) {
  const hostSessionId = claudeSessionId(payload, env);
  return {
    provider: "claude",
    hostSessionId,
    cliSessionId: payload.cli_session_id || payload.session_id || previous.cliSessionId || "",
    entrypoint: "claude-desktop",
    entrypointSource: "env",
    termProgram: "",
    focusTarget: {
      kind: "url",
      url: `claude://claude.ai/epitaxy/${hostSessionId}`,
      fallback: { kind: "bundle", bundleId: CLAUDE_BUNDLE_ID },
    },
    threadName: typeof payload.session_title === "string" && payload.session_title.trim()
      ? payload.session_title : previous.threadName || "",
    permissionMode: typeof payload.permission_mode === "string"
      ? payload.permission_mode : previous.permissionMode || "",
  };
}

// 真实桌面 transcript 中两种中断都是顶层 user 消息；工具结果和旁支不算新任务。
function claudeTranscriptSignal(object) {
  if (object.type !== "user" || object.isSidechain === true || object.isMeta === true) return null;
  const content = object.message?.content;
  const texts = typeof content === "string" ? [content] : Array.isArray(content)
    ? content.filter(block => block.type === "text").map(block => block.text) : [];
  const text = texts.filter(value => typeof value === "string").join("\n").trim();
  if (!text) return null;
  const timestamp = Date.parse(object.timestamp) / 1000;
  if (!Number.isFinite(timestamp) || timestamp <= 0) return null;
  return { state: INTERRUPTIONS.has(text) ? "interrupted" : "running", timestamp,
    turnId: object.promptId || object.turnPromptId || "" };
}

module.exports = { adaptClaudeHook, claudeSessionId, claudeSessionFields, claudeTranscriptSignal, providerFromArgs,
  hasDesktopCLIId, isClaudeCLIProcess, isDirectDesktopCLI, MAX_PROCESS_DEPTH, canCompactClaudeMain };
