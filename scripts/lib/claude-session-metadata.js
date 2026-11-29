const fs = require("fs");
const os = require("os");
const path = require("path");

// 每次事件重新读取，不缓存缺失或不匹配结果；恢复时元数据可能晚于 SessionStart。
function readClaudeDesktopSession(hostSessionId, home = os.homedir()) {
  if (!/^local_[0-9a-f-]{36}$/i.test(hostSessionId || "")) return null;
  const root = path.join(home, "Library/Application Support/Claude/claude-code-sessions");
  let pending = null;
  try {
    for (const account of fs.readdirSync(root, { withFileTypes: true }).filter(item => item.isDirectory())) {
      const accountPath = path.join(root, account.name);
      let orgs;
      try { orgs = fs.readdirSync(accountPath, { withFileTypes: true }); } catch { continue; }
      for (const org of orgs.filter(item => item.isDirectory())) {
        try {
          const value = JSON.parse(fs.readFileSync(path.join(accountPath, org.name, hostSessionId.toLowerCase() + ".json"), "utf8"));
          if (!value || typeof value !== "object" || Array.isArray(value)) continue;
          if (value.cliSessionId != null && value.cliSessionId !== "") return value;
          pending = pending || value;
        } catch { /* 元数据的内部格式或目录暂不可读时，等待后续事件重试。 */ }
      }
    }
  } catch { /* 尚未创建桌面元数据。 */ }
  return pending;
}

module.exports = { readClaudeDesktopSession };
