/**
 * With loopback bind refused, scripts/run-vitest-bind-aware.mjs must hand its
 * exclude list to vitest through NDX_TEST_EXTRA_EXCLUDE.
 *
 * The runner once passed `env: process.env` after `env: childEnv` in its
 * spawnSync options. The later key won, so the list never reached vitest and
 * the network suites ran anyway on a host that refuses ports.
 *
 * The runner runs as a real process with a preload that refuses every listen
 * and replaces spawnSync with a recorder, so no vitest starts and no port is
 * opened.
 */
import { describe, it, expect, afterEach } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";

const ROOT = join(import.meta.dirname, "../..");
const RUNNER = join(ROOT, "scripts/run-vitest-bind-aware.mjs");

const PRELOAD = `
import net from "node:net";
import { createRequire, syncBuiltinESMExports } from "node:module";

net.Server.prototype.listen = function () {
  const error = Object.assign(new Error("listen EPERM (refused by test preload)"), { code: "EPERM" });
  process.nextTick(() => this.emit("error", error));
  return this;
};

const childProcess = createRequire(import.meta.url)("node:child_process");
childProcess.spawnSync = (_command, _args, options) => {
  const exclude = options?.env?.NDX_TEST_EXTRA_EXCLUDE ?? null;
  process.stdout.write("RECORDED " + JSON.stringify({ exclude }) + "\\n");
  return { status: 0 };
};
syncBuiltinESMExports();
`;

const dirs = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function runRefused(profile) {
  const dir = mkdtempSync(join(tmpdir(), "bind-aware-"));
  dirs.push(dir);
  const preload = join(dir, "refuse-bind.mjs");
  writeFileSync(preload, PRELOAD);
  const env = { ...process.env };
  delete env.NDX_TEST_EXTRA_EXCLUDE;
  const result = spawnSync(process.execPath, ["--import", pathToFileURL(preload).href, RUNNER, profile], {
    cwd: ROOT,
    env,
    encoding: "utf-8",
    windowsHide: true,
  });
  const line = result.stdout.split("\n").find((l) => l.startsWith("RECORDED "));
  return { result, recorded: line ? JSON.parse(line.slice("RECORDED ".length)) : null };
}

describe("run-vitest-bind-aware with loopback bind refused", () => {
  it("passes the web exclude list, moved server suites included, to vitest's environment", () => {
    const { result, recorded } = runRefused("web");
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("local socket bind unavailable; excluding web network suites");
    expect(recorded).not.toBeNull();
    expect(recorded.exclude, "NDX_TEST_EXTRA_EXCLUDE never reached vitest's environment").toBeTypeOf("string");
    expect(recorded.exclude.split("\n")).toContain("tests/integration/server/**");
  });
});
