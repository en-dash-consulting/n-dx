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
 * Each CLI runs `--help` with a preload (`--import`) that prints the
 * variable's value as the process exits, from an environment without it.
 * Off Windows the entry must leave the environment alone.
 *
 * Runs against the built dist of each package (core runs from source).
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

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
  // fd 2, not process.stderr: ndx ends the stderr stream before it exits, and
  // a stream write after that is dropped on POSIX.
  writeFileSync(
    probe,
    `import { writeSync } from "node:fs";
process.on("exit", () => {
  const key = Object.keys(process.env).find((k) => k.toUpperCase() === ${JSON.stringify(NO_CWD)});
  writeSync(2, "\\nNDX_CWD_SEARCH_PROBE=" + (key === undefined ? "unset" : process.env[key]) + "\\n");
});
`,
  );
});

afterAll(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
});

/** The variable's value in `entry`'s process at exit, started without it. */
function valueAtExit(entry) {
  const env = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (key.toUpperCase() !== NO_CWD) env[key] = value;
  }
  const result = spawnSync(process.execPath, ["--import", pathToFileURL(probe).href, join(ROOT, entry), "--help"], {
    cwd: dir,
    env,
    encoding: "utf-8",
    timeout: 30_000,
  });
  const match = /NDX_CWD_SEARCH_PROBE=(\S+)/.exec(result.stderr ?? "");
  return match ? match[1] : `no probe output (status ${result.status}): ${result.stderr}`;
}

describe("CLI entry points turn off Windows' cwd command search", () => {
  for (const [name, entry] of Object.entries(ENTRIES)) {
    it(`${name} ${process.platform === "win32" ? "sets" : "leaves alone"} NoDefaultCurrentDirectoryInExePath`, () => {
      expect(valueAtExit(entry)).toBe(process.platform === "win32" ? "1" : "unset");
    });
  }
});
