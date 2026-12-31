/**
 * The plain-mv rename detection in partitionDirtyPaths must not depend on how
 * many paths are dirty. It used to put every untracked target and deleted
 * source on the command line, which Windows caps at 32,767 characters; past a
 * few hundred paths both git spawns failed, no move was found, and the moved
 * source was listed and removed as a PRD write with nothing said.
 *
 * Kept apart from rollback-renames.test.ts because it wraps the exec module to
 * make git fail on demand.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { removeTempDirSync } from "../../../../tests/temp-dir.mjs";

/** When set, `git add --intent-to-add` fails as a spawn would. */
const failAdd = vi.hoisted(() => ({ on: false }));

vi.mock("../../src/process/exec.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/process/exec.js")>();
  return {
    ...actual,
    exec: async (...args: Parameters<typeof actual.exec>) => {
      const [cmd, argv] = args;
      if (failAdd.on && cmd === "git" && argv[0] === "add" && argv.includes("--intent-to-add")) {
        return { stdout: "", stderr: "spawn E2BIG", exitCode: 1, error: new Error("spawn E2BIG"), launched: false };
      }
      return actual.exec(...args);
    },
  };
});

let root: string;

function git(...args: string[]): string {
  return execFileSync("git", args, { cwd: root, encoding: "utf8" });
}

function put(path: string, bytes: string): void {
  fs.mkdirSync(dirname(join(root, path)), { recursive: true });
  fs.writeFileSync(join(root, path), bytes);
}

const SOURCE = "src/app.ts";
const TARGET = ".rex/changes/ch/app.ts";

/** A committed source moved into the PRD tree with plain mv, beside `untracked` other new files. */
function plainMoveAmong(untracked: number): void {
  put(SOURCE, "original\n".repeat(20));
  put(".rex/changes/ch/state.yaml", "status: pending\n");
  git("add", "--", ".");
  git("commit", "-qm", "baseline");
  for (let i = 0; i < untracked; i++) {
    put(`scratch/generated-fixtures/snapshot-${String(i).padStart(4, "0")}-of-a-long-generated-name.json`, `{"i":${i}}\n`);
  }
  fs.renameSync(join(root, SOURCE), join(root, TARGET));
  put(".rex/changes/ch/state.yaml", "status: failed\n");
}

beforeEach(() => {
  for (const key of Object.keys(process.env)) if (key.startsWith("GIT_")) vi.stubEnv(key, undefined);
  root = fs.realpathSync.native(fs.mkdtempSync(join(tmpdir(), "hench-plain-move-many-")));
  const config = join(root, "isolated-gitconfig");
  fs.writeFileSync(config, "");
  vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
  vi.stubEnv("GIT_CONFIG_GLOBAL", config);
  git("init", "--quiet", "--template=");
  git("config", "user.name", "Many Paths Fixture");
  git("config", "user.email", "many-paths@example.invalid");
  git("config", "core.autocrlf", "false");
  put(".gitignore", "isolated-gitconfig\n");
  failAdd.on = false;
});

afterEach(() => {
  vi.unstubAllEnvs();
  failAdd.on = false;
  removeTempDirSync(root);
});

it("still classifies a plain-mv move when the untracked paths would overflow a Windows command line", async () => {
  // 700 paths of about 80 characters each, past 32,767 once quoted as pathspecs.
  plainMoveAmong(700);

  const { partitionDirtyPaths } = await import("../../src/agent/lifecycle/uncommitted-work-gate.js");
  const { prd, other, plainMovesUnchecked } = await partitionDirtyPaths(root);

  expect(plainMovesUnchecked).toBeUndefined();
  expect(prd).toEqual([".rex/changes/ch/state.yaml"]);
  expect(other).toContain(TARGET);
  expect(other).not.toContain(SOURCE);
  // The scratch index only: the real one is untouched.
  expect(git("diff", "--cached", "--name-only")).toBe("");
}, 60_000);

it("reports that plain-mv moves went unchecked when git cannot be asked", async () => {
  plainMoveAmong(1);
  failAdd.on = true;

  const { partitionDirtyPaths } = await import("../../src/agent/lifecycle/uncommitted-work-gate.js");
  const { prd, plainMovesUnchecked } = await partitionDirtyPaths(root);

  expect(plainMovesUnchecked).toBe(true);
  // Unpaired, the move reads as a new PRD file, which the prompt now says.
  expect(prd).toContain(TARGET);
});
