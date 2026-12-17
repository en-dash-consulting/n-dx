/**
 * `ndx <command> --help` prints help and does nothing else.
 *
 * These five commands had no ORCHESTRATOR_HELP_DEFS entry, so cli.js's
 * per-command --help path found no help and fell through to the handler, which
 * read `--help` as its target directory: `install-sample --help` wrote a sample
 * app and PRD items into `./--help/`, `destroy-sample --help` ran the removal,
 * and `claim`, `tree` and `tree-diff --help` failed the init check outside a
 * project.
 *
 * Each runs in an uninitialised temp project that already holds a sample-app/
 * (so a destroy would show as a removal) with its own temp NDX_HOME, and both
 * trees must be byte-for-byte the same file list afterwards.
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdir, readdir, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { createTmpDir, removeTmpDir, runResult } from "./e2e-helpers.js";

const COMMANDS = ["install-sample", "destroy-sample", "claim", "tree", "tree-diff"];

async function listFiles(root) {
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  return entries
    .map((e) => `${relative(root, join(e.parentPath, e.name))}${e.isDirectory() ? "/" : ""}`)
    .sort();
}

describe("per-command --help runs nothing", () => {
  let projectDir;
  let homeDir;

  beforeEach(async () => {
    projectDir = await createTmpDir("ndx-help-project-");
    homeDir = await createTmpDir("ndx-help-home-");
    await mkdir(join(projectDir, "sample-app"));
    await writeFile(join(projectDir, "sample-app", "index.html"), "<!doctype html>\n");
  });

  afterEach(async () => {
    await removeTmpDir(projectDir);
    await removeTmpDir(homeDir);
  });

  for (const command of COMMANDS) {
    it(`ndx ${command} --help prints its help, exits 0 and writes nothing`, async () => {
      const projectBefore = await listFiles(projectDir);
      const homeBefore = await listFiles(homeDir);

      const { stdout, stderr, code } = runResult([command, "--help"], {
        cwd: projectDir,
        env: { ...process.env, NDX_HOME: homeDir },
      });

      expect(code, stderr).toBe(0);
      expect(stdout).toContain(`ndx ${command}`);
      expect(stdout).toContain("USAGE");
      expect(await listFiles(projectDir)).toEqual(projectBefore);
      expect(await listFiles(homeDir)).toEqual(homeBefore);
    });
  }
});
