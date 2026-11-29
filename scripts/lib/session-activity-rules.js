function positive(value) {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

// 旧版单纯打开会话时的形状；不能把打开时间当作对话活动。
function isOpeningOnly(state) {
  if (typeof state.lastEvent === "string" && state.lastEvent) return state.lastEvent === "SessionStart" && state.started !== true;
  const hasTurn = typeof state.turnId === "string" && state.turnId.length > 0;
  const hasFacts = state.statusFacts && typeof state.statusFacts === "object" && !Array.isArray(state.statusFacts);
  return state.state === "idle" && state.started === false && !hasTurn && !hasFacts && !positive(state.startedAt);
}

function lastActivityAt(state = {}) {
  if (positive(state.lastActivityAt)) return state.lastActivityAt;
  if (positive(state.lastPromptAt)) return state.lastPromptAt;
  if (Object.hasOwn(state, "lastActivityAt") || isOpeningOnly(state)) return 0;
  return positive(state.ts);
}

function activityForEvent({ previous = {}, event, now, taskRecord }) {
  const activity = lastActivityAt(previous);
  if (event === "SessionStart") return activity;
  const terminalAt = ["completed", "interrupted", "failed"].includes(taskRecord?.state)
    ? positive(taskRecord.completedAt) : 0;
  const previousState = previous.statusFacts?.main?.state || previous.state;
  const running = ["thinking", "tool", "compacting", "subagent", "permission", "needs_input"].includes(previousState);
  if (event === "SessionEnd") {
    if (!activity) return 0;
    return Math.max(activity, terminalAt || (running ? positive(now) : 0));
  }
  if (["Stop", "StopFailure"].includes(event)) {
    const repeated = ["Stop", "StopFailure", "SessionEnd"].includes(previous.lastEvent) && !running;
    return Math.max(activity, terminalAt || (repeated ? 0 : positive(now)));
  }
  return Math.max(activity, positive(now));
}

module.exports = { lastActivityAt, activityForEvent };
