const cp = require("child_process");
const { readClaudeDesktopSession } = require("./claude-session-metadata");
const { adaptClaudeHook, hasDesktopCLIId, isClaudeCLIProcess, MAX_PROCESS_DEPTH } = require("./claude-hook-adapter");

// 只缓存本钩子进程的祖先快照。元数据和最终接受决定每次重新检查。
let processChain;
function readProcessChain() {
  const result = [];
  const seen = new Set();
  let pid = process.ppid;
  try {
    while (pid > 1 && result.length < MAX_PROCESS_DEPTH && !seen.has(pid)) {
      const output = cp.execFileSync("/bin/ps", ["-ww", "-p", String(pid), "-o", "pid=,ppid=,comm="], {
        encoding: "utf8", timeout: 200, maxBuffer: 16384, stdio: ["ignore", "pipe", "ignore"],
      });
      const match = output.trim().match(/^(\d+)\s+(\d+)\s+(.+)$/);
      if (!match || Number(match[1]) !== pid) return [];
      const item = { pid, ppid: Number(match[2]), executable: match[3].trim() };
      seen.add(pid);
      result.push(item);
      if (result.length > 1 && isClaudeCLIProcess(result[result.length - 2])) return result;
      pid = item.ppid;
    }
  } catch { /* 进程退出、权限或 ps 超时均按无法证明桌面来源处理。 */ }
  return [];
}

function adaptDesktopHook(event, payload, env, previous) {
  const desktopSession = readClaudeDesktopSession(env.CLAUDE_CODE_HOST_SESSION_ID);
  let chain = [];
  if (!hasDesktopCLIId(desktopSession) && env.CLAUDE_CODE_ENTRYPOINT === "claude-desktop" &&
      /^local_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(env.CLAUDE_CODE_HOST_SESSION_ID || "")) {
    if (processChain === undefined) processChain = readProcessChain();
    chain = processChain;
  }
  return adaptClaudeHook(event, payload, env, previous, desktopSession, chain);
}

module.exports = { adaptDesktopHook };
