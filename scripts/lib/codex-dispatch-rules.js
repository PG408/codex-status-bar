// 来源按主轮次保存。新 Prompt 的环境覆盖线程创建时的历史 originator。
function turnDispatchFor({ provider, event, turnId, previous = {}, inSubagent = false, claudeCode, originator }) {
  if (provider !== "codex") return undefined;
  const saved = previous.turnDispatch;
  if (!turnId || inSubagent) return saved;
  if (saved?.turnId === turnId) return saved;
  const previousTurnId = saved?.turnId || previous.statusFacts?.main?.turnId || previous.turnId || previous.taskRecord?.turnId;
  const originatorFallback = event !== "UserPromptSubmit" || !previousTurnId;
  const dispatched = claudeCode === "1" || (originatorFallback && originator === "Claude Code");
  return { turnId, dispatchedBy: dispatched ? "claude-code" : "" };
}

module.exports = { turnDispatchFor };
