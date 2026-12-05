const fs = require("fs");
const { reverseLines } = require("./task-record");

const terminalStatuses = new Set(["completed", "failed", "killed", "stopped"]);
const backgroundTaskLifetimeMs = 3 * 60 * 60 * 1000;
const nonemptyId = value => typeof value === "string" && value.trim().length > 0;

function contentText(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.filter(block => block?.type === "text").map(block => block.text || "").join("\n");
}

// 只解析主对话记录；启动记录同时保留工具调用 ID 和任务 ID，任一匹配即可结束。
function backgroundSignals(object) {
  const started = [], finished = [];
  if (object?.isSidechain === true) return { started, finished };
  const content = object?.message?.content;
  const blocks = Array.isArray(content) ? content : [];
  for (const block of blocks.filter(item => item?.type === "tool_result")) {
    const id = block.tool_use_id;
    if (typeof id !== "string" || !id) continue;
    const result = object.toolUseResult || {};
    if (nonemptyId(result.backgroundTaskId) || result.isAsync === true || nonemptyId(result.taskId)) {
      started.push({
        keys: ["tool:" + id, ...[result.backgroundTaskId, result.agentId, result.taskId]
          .filter(nonemptyId).map(taskId => "task:" + taskId)],
        startedAt: typeof object.timestamp === "number" ? object.timestamp : Date.parse(object.timestamp),
      });
    }
  }
  if (object?.type === "assistant") {
    for (const block of blocks.filter(item => item?.type === "tool_use" && item.name === "TaskStop")) {
      finished.push(...[block.input?.task_id, block.input?.shell_id]
        .filter(nonemptyId).map(id => "task:" + id));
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
    const tags = name => [...match[1].matchAll(new RegExp(`<${name}>([\\s\\S]*?)<\\/${name}>`, "g"))]
      .map(tag => tag[1].trim()).filter(Boolean);
    if (!tags("status").some(status => terminalStatuses.has(status))) continue;
    finished.push(...tags("tool-use-id").map(id => "tool:" + id), ...tags("task-id").map(id => "task:" + id));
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
  const now = Date.now();
  let fd;
  try {
    if (transcript) {
      fd = fs.openSync(transcript, "r");
      for (const line of reverseLines(fd)) {
        let object;
        try { object = JSON.parse(line); } catch { continue; }
        const signals = backgroundSignals(object);
        signals.finished.forEach(id => finished.add(id));
        for (const task of signals.started) {
          if (now - task.startedAt > backgroundTaskLifetimeMs || task.keys.some(id => finished.has(id))) continue;
          pending.add(task.keys[0]);
        }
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
