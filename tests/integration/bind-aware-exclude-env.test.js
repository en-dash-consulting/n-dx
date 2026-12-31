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
import { mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { join, sep } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { removeTempDirSync } from "../temp-dir.mjs";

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
  for (const d of dirs.splice(0)) removeTempDirSync(d);
});

function runRefused(profile) {
  const dir = mkdtempSync(join(tmpdir(), "bind-aware-"));
  dirs.push(dir);
  const preload = join(dir, "refuse-bind.mjs");
  writeFileSync(preload, PRELOAD);
  const env = { ...process.env };
  delete env.NDX_TEST_EXTRA_EXCLUDE;
  // hench's test gate sets this, and the runner then refuses to start vitest.
  delete env.NDX_TEST_GATE_REQUIRED;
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
    expect(result.stdout).toMatch(/Local socket bind unavailable\. Excluding \d+ web files\./);
    expect(recorded).not.toBeNull();
    expect(recorded.exclude, "NDX_TEST_EXTRA_EXCLUDE never reached vitest's environment").toBeTypeOf("string");
    // Every suite in this directory opens a listener (TESTING.md), so one the
    // runner's scan misses would run, and fail, on a host that refuses ports.
    const moved = readdirSync(join(ROOT, "packages/web/tests/integration/server"), { recursive: true })
      .filter((file) => file.endsWith(".test.ts"))
      .map((file) => `tests/integration/server/${file.split(sep).join("/")}`);
    expect(moved.length).toBeGreaterThan(0);
    expect(moved.filter((file) => !recorded.exclude.split("\n").includes(file))).toEqual([]);
  });

  it("passes desktop's listening integration suites, and only those, to vitest's environment", () => {
    const { result, recorded } = runRefused("desktop");
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toMatch(/Local socket bind unavailable\. Excluding \d+ desktop files\./);
    expect(recorded?.exclude, "NDX_TEST_EXTRA_EXCLUDE never reached vitest's environment").toBeTypeOf("string");
    const excluded = recorded.exclude.split("\n");
    expect(excluded).toEqual(expect.arrayContaining([
      "tests/integration/hub-connection.test.ts",
      "tests/integration/update-hub.test.ts",
    ]));
    // sealed-app spawns codesign but opens no listener, so it still runs.
    expect(excluded).not.toContain("tests/integration/sealed-app.test.ts");
  });

  it("drops NDX_TEST_EXTRA_EXCLUDE files from desktop's vitest run", () => {
    const desktop = join(ROOT, "packages/desktop");
    const result = spawnSync(process.execPath, [join(ROOT, "node_modules/vitest/vitest.mjs"), "list", "--filesOnly", "--json"], {
      cwd: desktop,
      env: { ...process.env, NDX_TEST_EXTRA_EXCLUDE: "tests/integration/update-hub.test.ts" },
      encoding: "utf-8",
      windowsHide: true,
    });
    expect(result.status, result.stderr).toBe(0);
    const files = JSON.parse(result.stdout).map(({ file }) => file.split(sep).join("/"));
    expect(files.some((file) => file.endsWith("/tests/integration/hub-connection.test.ts"))).toBe(true);
    expect(files.some((file) => file.endsWith("/tests/integration/update-hub.test.ts"))).toBe(false);
  });
});
