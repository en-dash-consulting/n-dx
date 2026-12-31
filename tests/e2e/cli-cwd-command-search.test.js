/**
 * Every n-dx CLI entry point turns off Windows' current-directory command
 * search before it does anything else.
 *
 * Node's spawn of a bare name (`git`, `gh`, `cmd.exe`) on Windows looks in the
 * child's cwd before PATH unless *this* process has
 * `NoDefaultCurrentDirectoryInExePath` set. n-dx spawns git with cwd = the
 * project from dozens of places (the dashboard's worktree list, every hench
 * run's HEAD read, branch health, `ndx ci`), so a `git.exe` committed at a
 * repository's root would run on `ndx start` alone. Setting the variable once
 * at each entry covers all of them and every child they start; the git
 * helpers themselves are covered against a planted git.exe in
 * packages/llm-client/tests/integration/git-worktree-helpers.test.ts.
 *
 * Each CLI runs `--help` with a preload (`--import`) that writes the
 * variable's value to a file as the process exits, from an environment
 * without it.
 * Off Windows the entry must leave the environment alone.
 *
 * Runs against the built dist of each package (core runs from source).
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { hermeticEnv } from "../hermetic-harness.mjs";
import { removeTempDirSync } from "../temp-dir.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const NO_CWD = "NODEFAULTCURRENTDIRECTORYINEXEPATH";

const ENTRIES = {
  ndx: "packages/core/cli.js",
  hench: "packages/hench/dist/cli/index.js",
  rex: "packages/rex/dist/cli/index.js",
  sourcevision: "packages/sourcevision/dist/cli/index.js",
  "n-dx-web": "packages/web/dist/cli/index.js",
  "ndx-graview": "packages/graview/dist/cli/index.js",
};

let dir;
let probe;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "ndx-cwd-search-"));
  probe = join(dir, "probe.mjs");
  // A file, not stderr: ndx ends its stderr stream before it exits, and on a
  // POSIX pipe a stream write after that is dropped and a writeSync(2) blocks.
  writeFileSync(
    probe,
    `import { writeFileSync } from "node:fs";
process.on("exit", () => {
  const key = Object.keys(process.env).find((k) => k.toUpperCase() === ${JSON.stringify(NO_CWD)});
  writeFileSync(process.env.NDX_CWD_SEARCH_PROBE_OUT, key === undefined ? "unset" : process.env[key]);
});
`,
  );
});

afterAll(() => {
  if (dir) removeTempDirSync(dir);
});

/** The variable's value in `entry`'s process at exit, started without it. */
function valueAtExit(entry) {
  const env = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (key.toUpperCase() !== NO_CWD) env[key] = value;
  }
  const out = join(dir, `${entry.replace(/[\/]/g, "_")}.out`);
  env.NDX_CWD_SEARCH_PROBE_OUT = out;
  const result = spawnSync(process.execPath, ["--import", pathToFileURL(probe).href, join(ROOT, entry), "--help"], {
    cwd: dir,
    env: hermeticEnv(env),
    encoding: "utf-8",
    timeout: 30_000,
  });
  return existsSync(out)
    ? readFileSync(out, "utf-8")
    : `no probe output (status ${result.status}, signal ${result.signal}): ${result.stderr}`;
}

describe("CLI entry points turn off Windows' cwd command search", () => {
  for (const [name, entry] of Object.entries(ENTRIES)) {
    it(`${name} ${process.platform === "win32" ? "sets" : "leaves alone"} NoDefaultCurrentDirectoryInExePath`, () => {
      expect(valueAtExit(entry)).toBe(process.platform === "win32" ? "1" : "unset");
    });
  }
});
