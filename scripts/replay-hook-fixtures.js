#!/usr/bin/env node
const cp = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const repoRoot = path.resolve(__dirname, "..");
const writerPath = path.join(repoRoot, "scripts", "agent-status-writer.js");
const lifecycleWriterPath = path.join(repoRoot, "scripts", "agent-lifecycle-writer.js");
const fixturesDir = path.join(repoRoot, "fixtures", "hook-events");
const args = process.argv.slice(2);
function option(name) {
  const index = args.indexOf(name);
  if (index < 0) return "";
  const value = args[index + 1];
  if (!value || value.startsWith("--")) throw new Error(`Missing value for ${name}`);
  args.splice(index, 2);
  return value;
}
const requestedProvider = option("--provider");
const reportPath = option("--report");
const selected = args;

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function fixturePaths() {
  const names = selected.length > 0
    ? selected
    : fs.readdirSync(fixturesDir).filter((name) => name.endsWith(".json") &&
      (!requestedProvider || (requestedProvider === "claude") === name.startsWith("claude-"))).sort();
  return names.map((name) => path.isAbsolute(name) ? name : path.join(fixturesDir, name));
}

function writerFor(step) {
  return step.writer === "lifecycle" || ["SessionStart", "SessionEnd"].includes(step.event)
    ? lifecycleWriterPath : writerPath;
}

function runWriter(step, stateDir, sessionIndexPath, fixture) {
  const event = step.event;
  const payload = { ...(step.payload || {}) };
  if (payload.transcript_fixture) {
    payload.transcript_path = path.join(repoRoot, payload.transcript_fixture);
    delete payload.transcript_fixture;
  }
  if (fixture.temporaryTranscript) {
    payload.transcript_path = path.join(stateDir, "demo-transcript.jsonl");
    if (step.transcriptAppend?.length) fs.appendFileSync(payload.transcript_path,
      step.transcriptAppend.map(line => JSON.stringify(line)).join("\n") + "\n");
  }
  const provider = step.provider || fixture.provider || requestedProvider || "codex";
  const environment = {
    ...process.env,
    HOME: stateDir,
    AGENT_STATUSBAR_DIR: stateDir,
    AGENT_STATUSBAR_STATE_DIR: path.join(stateDir, "state.d"),
    CODEX_SESSION_INDEX_PATH: sessionIndexPath,
    AGENT_STATUSBAR_DISABLE_AUTO_LAUNCH: "1",
    AGENT_STATUSBAR_MIN_TOOL_VISIBLE_MS: "0",
    AGENT_STATUSBAR_MAX_TOOL_VISIBLE_MS: "0",
    AGENT_STATUSBAR_MIN_PERMISSION_VISIBLE_MS: "0",
    ...(provider === "claude" ? {
      CLAUDE_CODE_ENTRYPOINT: "claude-desktop",
      CLAUDE_CODE_HOST_SESSION_ID: "local_11111111-1111-4111-8111-111111111111",
      __CFBundleIdentifier: "com.anthropic.claudefordesktop",
    } : {}),
    ...fixture.env, ...step.env,
  };
  for (const key of Object.keys(environment)) if (environment[key] === null) delete environment[key];
  if (provider === "claude" && /^local_[0-9a-f-]{36}$/i.test(environment.CLAUDE_CODE_HOST_SESSION_ID || "")) {
    const metadata = path.join(stateDir, "Library/Application Support/Claude/claude-code-sessions/account/org",
      environment.CLAUDE_CODE_HOST_SESSION_ID.toLowerCase() + ".json");
    if (!fs.existsSync(metadata) || step.desktopCliSessionId !== undefined) {
      const first = fixture.steps.find(item => (item.provider || fixture.provider || requestedProvider) === "claude");
      fs.mkdirSync(path.dirname(metadata), { recursive: true });
      fs.writeFileSync(metadata, JSON.stringify({ sessionId: environment.CLAUDE_CODE_HOST_SESSION_ID,
        cliSessionId: step.desktopCliSessionId ?? fixture.desktopCliSessionId ?? first?.payload?.session_id }));
    }
  }
  const result = cp.spawnSync(process.execPath, [writerFor(step), event, "--provider", provider], {
    input: JSON.stringify(payload),
    encoding: "utf8",
    env: environment,
  });

  if (result.status !== 0) {
    throw new Error(`writer failed for ${event}: ${result.stderr || result.stdout}`);
  }
  if (provider === "claude" && result.stdout) throw new Error(`Claude hook emitted stdout: ${result.stdout}`);
}

function readSessions(stateDir) {
  const stateDirPath = path.join(stateDir, "state.d");
  const sessions = {};
  if (!fs.existsSync(stateDirPath)) return sessions;
  for (const name of fs.readdirSync(stateDirPath).filter((entry) => entry.endsWith(".json")).sort()) {
    const id = path.basename(name, ".json");
    sessions[id] = readJson(path.join(stateDirPath, name));
  }
  return sessions;
}

function priority(session) {
  switch (session.state) {
    case "permission":
      return 3;
    case "needs_input":
      return 2;
    case "thinking":
    case "tool":
    case "compacting":
    case "background":
      return 1;
    default:
      return 0;
  }
}

function leadSessionId(sessions) {
  const values = Object.entries(sessions).map(([fileId, session]) => ({ ...session, fileId }))
    .filter((session) => session.sessionKind !== "commit-message");
  if (values.length === 0) return "";
  values.sort((a, b) => {
    const pa = priority(a);
    const pb = priority(b);
    if (pa !== pb) return pb - pa;
    return Number(b.ts || 0) - Number(a.ts || 0);
  });
  return values[0].fileId || "";
}

function assertExpected(actual, expected, fixtureName, stepIndex) {
  for (const [key, value] of Object.entries(expected || {})) {
    try {
      assertDeepEqual(actual[key], value);
    } catch {
      throw new Error(
        `${fixtureName} step ${stepIndex + 1}: expected ${key}=${JSON.stringify(value)}, got ${JSON.stringify(actual[key])}\n` +
          `actual=${JSON.stringify(actual, null, 2)}`
      );
    }
  }
}

function assertDeepEqual(actual, expected) {
  if (expected === "__NUMBER__") {
    if (typeof actual !== "number") throw new Error("not a number");
    return;
  }
  if (typeof expected === "string" && expected.startsWith("__ENDS_WITH__:")) {
    if (typeof actual !== "string" || !actual.endsWith(expected.slice("__ENDS_WITH__:".length))) {
      throw new Error("suffix does not match");
    }
    return;
  }
  if (expected && typeof expected === "object") {
    if (!actual || typeof actual !== "object" || Array.isArray(actual) !== Array.isArray(expected)) {
      throw new Error("not the same shape");
    }
    const actualKeys = Object.keys(actual);
    const expectedKeys = Object.keys(expected);
    if (actualKeys.length !== expectedKeys.length) throw new Error("not the same size");
    for (const key of expectedKeys) {
      assertDeepEqual(actual[key], expected[key]);
    }
    return;
  }
  if (actual !== expected) throw new Error("not equal");
}

function assertStep(stateDir, expected, fixtureName, stepIndex) {
  const sessions = readSessions(stateDir);
  const legacyPath = path.join(stateDir, "state.json");
  if (fs.existsSync(legacyPath)) {
    throw new Error(`${fixtureName} step ${stepIndex + 1}: legacy state.json should not be written`);
  }

  for (const [id, expectedSession] of Object.entries(expected.sessions || {})) {
    if (!sessions[id]) {
      throw new Error(`${fixtureName} step ${stepIndex + 1}: missing session file for ${id}`);
    }
    assertExpected(sessions[id], expectedSession, fixtureName, stepIndex);
  }

  for (const id of expected.absent || []) {
    if (sessions[id]) {
      throw new Error(`${fixtureName} step ${stepIndex + 1}: expected ${id} to be absent`);
    }
  }

  for (const [id, toolIds] of Object.entries(expected.mainToolIds || {})) {
    const actualIds = Object.keys(sessions[id]?.statusFacts?.runningMainTools || {}).sort();
    if (JSON.stringify(actualIds) !== JSON.stringify([...toolIds].sort())) {
      throw new Error(`${fixtureName} step ${stepIndex + 1}: expected main tools ${toolIds}, got ${actualIds}`);
    }
  }

  if (expected.lead !== undefined) {
    const actualLead = leadSessionId(sessions);
    if (actualLead !== expected.lead) {
      throw new Error(
        `${fixtureName} step ${stepIndex + 1}: expected lead=${expected.lead}, got ${actualLead}\n` +
          `sessions=${JSON.stringify(sessions, null, 2)}`
      );
    }
  }
}

function runFixture(filePath) {
  const fixture = readJson(filePath);
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), `codex-statusbar-${fixture.name}-`));
  const sessionIndexPath = path.join(stateDir, "session_index.jsonl");
  const evidence = { name: fixture.name, passed: false, steps: [] };
  try {
    const sessionIds = new Set(fixture.steps.map((step) => step.payload?.session_id).filter(Boolean));
    fs.writeFileSync(sessionIndexPath, Array.from(sessionIds).map((id) => JSON.stringify({ id })).join("\n"));
    fixture.steps.forEach((step, index) => {
      const before = readSessions(stateDir);
      runWriter(step, stateDir, sessionIndexPath, fixture);
      assertStep(stateDir, step.expect || {}, fixture.name, index);
      const after = readSessions(stateDir);
      if (step.expect?.unchanged && JSON.stringify(before) !== JSON.stringify(after)) {
        throw new Error(`${fixture.name} step ${index + 1}: ignored event changed state`);
      }
      if (step.expect?.sameTaskStart) {
        for (const id of Object.keys(after)) {
          if (before[id]?.taskRecord?.startedAt !== after[id]?.taskRecord?.startedAt) {
            throw new Error(`${fixture.name} step ${index + 1}: task origin changed`);
          }
        }
      }
      evidence.steps.push({ event: step.event, states: after });
    });
    evidence.passed = true;
    console.log(`PASS ${fixture.name}`);
    return evidence;
  } finally {
    fs.rmSync(stateDir, { recursive: true, force: true });
  }
}

function main() {
  const results = [];
  for (const filePath of fixturePaths()) {
    results.push(runFixture(filePath));
  }
  if (reportPath) fs.writeFileSync(reportPath, JSON.stringify({ results }, null, 2));
}

try {
  main();
} catch (error) {
  console.error(error && error.stack ? error.stack : error);
  process.exit(1);
}
