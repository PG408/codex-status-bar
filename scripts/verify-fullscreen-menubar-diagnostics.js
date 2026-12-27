#!/usr/bin/env node
const assert = require("assert/strict");
const { parseLookback, collectDiagnostics } = require("./diagnose-fullscreen-menubar");

assert.equal(parseLookback([]), "5m");
assert.equal(parseLookback(["--last", "1m"]), "1m");
assert.equal(parseLookback(["--last", "15m"]), "15m");
for (const args of [["--last", "0m"], ["--last", "16m"], ["--last", "1h"],
  ["--last", "5m; killall MenuBarAgent"], ["--restart"], ["--last"], ["5m"]]) {
  assert.throws(() => parseLookback(args));
}
console.log("PASS lookback is bounded and mutation options are rejected");

function fixture(logResult) {
  return (command, args, options) => {
    assert.ok(["/usr/bin/sw_vers", "/usr/bin/defaults", "/usr/bin/pgrep", "/usr/bin/log"].includes(command));
    assert.ok(options.timeout > 0 && options.maxBuffer > 0);
    if (command === "/usr/bin/defaults") {
      assert.equal(args[0], "read");
      return { status: 1, stderr: "preference absent" };
    }
    if (command === "/usr/bin/pgrep") return { status: 1, stdout: "" };
    if (command === "/usr/bin/log") {
      assert.deepEqual(args.slice(0, 3), ["show", "--last", "10m"]);
      return logResult;
    }
    return { status: 0, stdout: "27.2.1\n" };
  };
}

const evidence = "mode=autoHide\nshownBy: menuTracking\npointer exited hot region\nreveal blocked: menuTracking\n";
const success = collectDiagnostics("10m", fixture({ status: 0, stdout: evidence }));
assert.equal(success.incomplete, false);
assert.ok(success.text.includes(evidence.trim()));
assert.ok(success.text.includes("not running"));
assert.ok(success.text.includes("not set or unavailable"));
assert.ok(success.text.includes("do not identify a faulty app"));
console.log("PASS evidence is preserved without attributing a trigger or treating absent processes as failures");

const denied = collectDiagnostics("10m", fixture({ status: 77, stderr: "log access denied" }));
assert.equal(denied.incomplete, true);
assert.ok(denied.text.includes("log access denied"));
assert.ok(denied.text.includes("27.2.1"));
const timeout = collectDiagnostics("10m", fixture({ status: null, error: new Error("timed out") }));
assert.equal(timeout.incomplete, true);
assert.ok(timeout.text.includes("timed out"));
console.log("PASS denied and timed-out logs produce an incomplete report with available metadata");
