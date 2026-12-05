const fs = require("fs");
const { reverseLines } = require("./task-record");

const terminalStatuses = new Set(["completed", "failed", "killed", "stopped"]);

function contentText(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.filter(block => block?.type === "text").map(block => block.text || "").join("\n");
}

// 只解析主对话记录；工具启动与终止通知按 tool-use-id 关联。
function backgroundSignals(object) {
  const started = [], finished = [];
  if (object?.isSidechain === true) return { started, finished };
  const content = object?.message?.content;
  const blocks = Array.isArray(content) ? content : [];
  for (const block of blocks.filter(item => item?.type === "tool_result")) {
    const id = block.tool_use_id;
    if (typeof id !== "string" || !id) continue;
    const result = object.toolUseResult || {};
    const nonemptyId = value => typeof value === "string" && value.trim().length > 0;
    if (nonemptyId(result.backgroundTaskId) || result.isAsync === true || nonemptyId(result.taskId)) {
      started.push("tool:" + id);
    }
  }
  let notificationContent;
  if (object?.type === "queue-operation" && object.operation === "enqueue") {
    notificationContent = object.content;
  } else if (object?.attachment?.type === "queued_command") {
    notificationContent = object.attachment.prompt;
  } else if (object?.type === "user" && !blocks.some(block => block?.type === "tool_result")) {
    notificationContent = content;
  }
  const text = contentText(notificationContent);
  for (const match of text.matchAll(/<task-notification>([\s\S]*?)<\/task-notification>/g)) {
    const tag = name => match[1].match(new RegExp(`<${name}>([\\s\\S]*?)<\\/${name}>`))?.[1]?.trim() || "";
    if (!terminalStatuses.has(tag("status"))) continue;
    if (tag("tool-use-id")) finished.push("tool:" + tag("tool-use-id"));
    if (tag("task-id")) finished.push("task:" + tag("task-id"));
  }
  return { started, finished };
}

function payloadTaskKeys(tasks) {
  if (!Array.isArray(tasks)) return [];
  return tasks.map((task, index) => {
    if (typeof task === "string" && task) return "task:" + task;
    const tool = task?.tool_use_id || task?.toolUseId;
    const id = task?.task_id || task?.taskId || task?.id || task?.agent_id || task?.agentId;
    return tool ? "tool:" + tool : id ? "task:" + id : "unknown:" + index;
  });
}

// Stop 时只逆序扫描一次，复用有界行读取；读失败时保留已知的后台任务。
function readClaudeBackgroundTasks(transcript, tasks = [], previous = []) {
  const pending = new Set(payloadTaskKeys(tasks));
  const finished = new Set();
  let fd;
  try {
    if (transcript) {
      fd = fs.openSync(transcript, "r");
      for (const line of reverseLines(fd)) {
        let object;
        try { object = JSON.parse(line); } catch { continue; }
        const signals = backgroundSignals(object);
        signals.finished.forEach(id => finished.add(id));
        signals.started.filter(id => !finished.has(id)).forEach(id => pending.add(id));
      }
    }
  } catch {
    previous.forEach(id => pending.add(id));
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
  return [...pending].sort();
}

module.exports = { backgroundSignals, readClaudeBackgroundTasks };
