/**
 * The plain-mv rename detection in partitionDirtyPaths works on a scratch copy
 * of the index in the temp directory. On Windows a scanner holding that copy
 * open fails its removal (EBUSY, EPERM); the cleanup must not turn that into
 * a rejected partition, which would fail the rollback of a failed run.
 *
 * Kept apart from rollback-renames.test.ts because it wraps `node:fs`.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { removeTempDirSync } from "../../../../tests/temp-dir.mjs";

const scratch = vi.hoisted(() => ({ removals: 0, code: "EBUSY" as string | null }));

vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>();
  return {
    ...actual,
    rmSync: (path: fs.PathLike, options?: fs.RmOptions) => {
      if (String(path).includes("hench-moves-") && scratch.code) {
        scratch.removals++;
        // The directory really goes, so the test leaves nothing behind; the
        // caller still sees the failure a held file gives.
        actual.rmSync(path, { ...options, recursive: true, force: true });
        throw Object.assign(new Error(`${scratch.code}: resource busy or locked, rmdir '${String(path)}'`), { code: scratch.code });
      }
      return actual.rmSync(path, options);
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

beforeEach(() => {
  for (const key of Object.keys(process.env)) if (key.startsWith("GIT_")) vi.stubEnv(key, undefined);
  root = fs.realpathSync.native(fs.mkdtempSync(join(tmpdir(), "hench-plain-move-cleanup-")));
  const config = join(root, "isolated-gitconfig");
  fs.writeFileSync(config, "");
  vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
  vi.stubEnv("GIT_CONFIG_GLOBAL", config);
  git("init", "--quiet", "--template=");
  git("config", "user.name", "Cleanup Fixture");
  git("config", "user.email", "cleanup@example.invalid");
  git("config", "core.autocrlf", "false");
  put(".gitignore", "isolated-gitconfig\n");
  scratch.removals = 0;
  scratch.code = "EBUSY";
});

afterEach(() => {
  vi.unstubAllEnvs();
  scratch.code = null;
  removeTempDirSync(root);
});

it.each(["EBUSY", "EPERM"])("still classifies a plain-mv move when the scratch index cannot be removed (%s)", async (code) => {
  scratch.code = code;
  const source = "src/app.ts";
  const target = ".rex/changes/ch/app.ts";
  put(source, "original\n".repeat(20));
  put(".rex/changes/ch/state.yaml", "status: pending\n");
  git("add", "--", ".");
  git("commit", "-qm", "baseline");
  fs.renameSync(join(root, source), join(root, target));
  put(".rex/changes/ch/state.yaml", "status: failed\n");

  const { partitionDirtyPaths } = await import("../../src/agent/lifecycle/uncommitted-work-gate.js");
  const { prd, other } = await partitionDirtyPaths(root);

  expect(scratch.removals).toBe(1);
  expect(prd).toEqual([".rex/changes/ch/state.yaml"]);
  expect(other).toEqual([target]);
  expect(git("diff", "--cached", "--name-only")).toBe("");
});
