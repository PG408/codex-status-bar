function statusBarValue(name, env = process.env) {
  return env[`AGENT_STATUSBAR_${name}`] ?? env[`CODEX_STATUSBAR_${name}`];
}

module.exports = { statusBarValue };
