#!/usr/bin/env node
const fs = require("fs");
const { statusBarValue } = require("./lib/runtime-environment");
const os = require("os");
const path = require("path");
const { ensureStatusBarRunning, parseAppPathArg } = require("./lib/hook-manager");
const { hasSessionIndexEntry, latestThreadName } = require("./lib/session-index");
const { resolveSessionSurface } = require("./lib/session-surface");
const { shouldSuppressSession } = require("./lib/session-visibility");
const { readTaskRecord, readClaudeInterruption } = require("./lib/task-record");
const { claudeSessionId, claudeSessionFields, providerFromArgs } = require("./lib/claude-hook-adapter");
const { adaptDesktopHook } = require("./lib/claude-hook-source");
const { readSessionMeta } = require("./lib/transcript-session");
const { turnDispatchFor } = require("./lib/codex-dispatch-rules");
const { activityForEvent } = require("./lib/session-activity-rules");

const event = process.argv[2] || "unknown";
const provider = providerFromArgs();
const appPath = parseAppPathArg();
const home = os.homedir();
const dir = statusBarValue("DIR") || path.join(home, ".agent-status-bar");
const stateDir = statusBarValue("STATE_DIR") || path.join(dir, "state.d");

let raw = "";
process.stdin.on("data", (chunk) => {
  raw += chunk;
});
process.stdin.on("end", run);
process.stdin.on("error", run);
setTimeout(run, 1000);

let done = false;

function safeId(value) {
  return String(value || "").replace(/[^A-Za-z0-9_.-]/g, "").slice(0, 80) || "unknown";
}

function basename(value) {
  if (!value || typeof value !== "string") return "";
  return path.basename(value);
}

function writeJsonAtomic(filePath, object) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(object, null, 2));
  fs.renameSync(tmp, filePath);
}

function sessionIdFor(payload) {
  return safeId(provider === "claude" ? claudeSessionId(payload, process.env) : payload.session_id || payload.sessionId);
}

function statePathFor(sessionId) {
  return path.join(stateDir, `${provider === "claude" ? "claude-" : ""}${safeId(sessionId)}.json`);
}

function readPrevious(sessionId) {
  try {
    return JSON.parse(fs.readFileSync(statePathFor(sessionId), "utf8"));
  } catch {
    return {};
  }
}

function run() {
  if (done) return;
  done = true;

  let payload = {};
  try {
    payload = JSON.parse(raw || "{}");
  } catch {
    payload = {};
  }

  if (provider === "claude") {
    const adapted = adaptDesktopHook(event, payload, process.env, readPrevious(sessionIdFor(payload)));
    if (!adapted) process.exit(0);
    const { writeStateForEvent, withClaudeSessionLock } = require("./agent-status-writer");
    if (adapted.event === "PostCompact") {
      if (writeStateForEvent(payload, { event })) ensureStatusBarRunning({ scriptDir: __dirname, appPath });
    } else {
      withClaudeSessionLock(sessionIdFor(payload), () => writeLifecycleState(payload));
    }
  } else {
    writeLifecycleState(payload);
  }
}

function writeLifecycleState(payload) {
  const sessionId = sessionIdFor(payload);
  const statePath = statePathFor(sessionId);
  const prev = readPrevious(sessionId);
  if (!["codex", "claude"].includes(provider)) process.exit(0);
  if (provider === "claude") {
    const adapted = adaptDesktopHook(event, payload, process.env, prev);
    if (!adapted) process.exit(0);
    payload = adapted.payload;
  }
  const transcriptPath = typeof payload.transcript_path === "string"
    ? payload.transcript_path
    : prev.transcript || "";

  if (provider !== "claude" && shouldSuppressSession({
    transcriptPath,
    isInSessionIndex: hasSessionIndexEntry(sessionId),
  })) {
    fs.rmSync(statePath, { force: true });
    process.exit(0);
  }

  if (provider === "claude" && prev.statusFacts?.main?.state === "background" &&
      ["SessionStart", "SessionEnd"].includes(event)) {
    writeJsonAtomic(statePath, { ...prev, transcript: transcriptPath, lastEvent: event,
      ts: Date.now() / 1000, ...claudeSessionFields(payload, prev, process.env) });
    if (event === "SessionStart") ensureStatusBarRunning({ scriptDir: __dirname, appPath });
    process.exit(0);
  }

  if (event === "SessionStart") {
    const now = Date.now() / 1000;
    const pid = Number(process.ppid || 0);
    const surface = provider === "claude" ? claudeSessionFields(payload, prev, process.env)
      : resolveSessionSurface(payload, {}, process.env, { pid, sessionId });
    const afterCompaction = payload.source === "compact" || prev.state === "compacting";
    const taskRecord = (provider === "claude" ? null : readTaskRecord(transcriptPath, "", null, true)) ||
      (afterCompaction ? prev.taskRecord : null);
    const previousMain = prev.statusFacts?.main;
    const fallbackMain = afterCompaction && !taskRecord && previousMain?.startedAt > 0
      ? previousMain : null;
    const restoring = afterCompaction &&
      ((taskRecord?.state === "running" && taskRecord.startedAt > 0) || Boolean(fallbackMain));
    const main = {
      state: "thinking", label: "Thinking", tool: "",
      turnId: taskRecord?.turnId || fallbackMain?.turnId || "",
      startedAt: taskRecord?.startedAt || fallbackMain?.startedAt || 0,
    };
    const sameTurn = previousMain?.turnId === main.turnId;
    const pendingUserInputs = sameTurn ? prev.statusFacts.pendingUserInputs || {} : {};
    const legacyNeedsInput = sameTurn && previousMain?.state === "needs_input";
    const needsInput = restoring && (legacyNeedsInput || Object.keys(pendingUserInputs).length > 0);
    if (legacyNeedsInput) {
      main.state = "needs_input";
      main.label = "Needs input";
      main.tool = "request_user_input";
    }
    writeJsonAtomic(statePath, {
      state: restoring ? (needsInput ? "needs_input" : "thinking") : "idle",
      label: restoring ? (needsInput ? "Needs input" : "Thinking") : "",
      tool: needsInput ? "request_user_input" : "",
      threadName: latestThreadName(sessionId),
      project: basename(payload.cwd || payload.working_directory || payload.current_working_directory),
      sessionId,
      turnId: restoring ? main.turnId : "",
      pid,
      entrypoint: surface.entrypoint,
      entrypointSource: surface.entrypointSource,
      termProgram: surface.termProgram,
      focusTarget: surface.focusTarget,
      transcript: transcriptPath,
      started: restoring,
      startedAt: restoring && !needsInput ? main.startedAt : 0,
      ts: now,
      lastEvent: event,
      lastActivityAt: activityForEvent({ previous: prev, event, now, taskRecord }),
      lastPromptAt: Number(prev.lastPromptAt || 0),
      attentionRequestedAt: needsInput ? Number(prev.attentionRequestedAt || 0) : 0,
      taskRecord,
      turnDispatch: turnDispatchFor({ provider, event, turnId: taskRecord?.turnId || main.turnId, previous: prev,
        claudeCode: process.env.CLAUDECODE,
        isCodexDesktopProcess: surface.entrypoint === "codex-desktop" && surface.entrypointSource === "process",
        originator: provider === "codex" ? readSessionMeta(transcriptPath)?.originator : undefined }),
      ...(restoring ? {
        statusFacts: {
          main,
          subagents: sameTurn ? prev.statusFacts.subagents || {} : {},
          pendingUserInputs,
        },
      } : {}),
      ...(provider === "claude" ? claudeSessionFields(payload, prev, process.env) : {}),
    });
    ensureStatusBarRunning({ scriptDir: __dirname, appPath });
  } else if (event === "SessionEnd") {
    if (prev.sessionId) {
      const now = Date.now() / 1000;
      const pid = Number(prev.pid || process.ppid || 0);
      const surface = provider === "claude" ? claudeSessionFields(payload, prev, process.env)
        : resolveSessionSurface(payload, prev, process.env, { pid, sessionId });
      let taskRecord = provider === "claude" ? prev.taskRecord || null : readTaskRecord(
        transcriptPath, prev.statusFacts?.main?.turnId || prev.turnId || "", prev.taskRecord, true
      );
      if (provider === "claude" && readClaudeInterruption(transcriptPath, taskRecord?.turnId, taskRecord?.startedAt)) {
        taskRecord = { ...taskRecord, state: "interrupted", completedAt: 0 };
      }
      const state = taskRecord?.state === "interrupted" ? "idle" : "done";
      writeJsonAtomic(statePath, {
        ...prev,
        state,
        label: state === "done" ? "Done" : "",
        tool: "",
        threadName: latestThreadName(sessionId),
        project: basename(payload.cwd || payload.working_directory || payload.current_working_directory) || prev.project || "",
        sessionId,
        turnId: "",
        pid,
        entrypoint: surface.entrypoint,
        entrypointSource: surface.entrypointSource,
        termProgram: surface.termProgram,
        focusTarget: surface.focusTarget,
        transcript: transcriptPath,
        started: false,
        startedAt: 0,
        ts: now,
        lastEvent: event,
        lastActivityAt: activityForEvent({ previous: prev, event, now, taskRecord }),
        taskRecord,
        turnDispatch: turnDispatchFor({ provider, event,
          turnId: taskRecord?.turnId || prev.statusFacts?.main?.turnId || prev.turnId, previous: prev,
          claudeCode: process.env.CLAUDECODE,
          isCodexDesktopProcess: surface.entrypoint === "codex-desktop" && surface.entrypointSource === "process",
          originator: provider === "codex" ? readSessionMeta(transcriptPath)?.originator : undefined }),
        statusFacts: {
          main: {
            state,
            label: "",
            tool: "",
            turnId: "",
            startedAt: 0,
          },
          subagents: {},
          pendingUserInputs: {},
          ...(provider === "claude" ? { runningMainTools: {} } : {}),
        },
        ...(provider === "claude" ? claudeSessionFields(payload, prev, process.env) : {}),
      });
    }
  }

  process.exit(0);
}
