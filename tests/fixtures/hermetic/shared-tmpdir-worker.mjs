/**
 * Two harness instances on one TMPDIR, for
 * tests/integration/hermetic-worker-dirs.test.js.
 *
 * `first`: applies the worker env, makes a repository holding `.env`, runs the
 * `second` role while it is still alive, then prints `git status --porcelain`.
 * `second`: applies the worker env and rewrites its own GIT_CONFIG_GLOBAL with
 * different content, as another checkout's harness would. With a per-worker
 * gitconfig that touches nothing of the first's; with one path shared on the
 * machine it drops the first's empty `core.excludesFile`, and the
 * `XDG_CONFIG_HOME/git/ignore` the test made hides `.env`.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { installWorkerEnv } from "../../hermetic-harness.mjs";

installWorkerEnv();

if (process.argv[2] === "second") {
  writeFileSync(process.env.GIT_CONFIG_GLOBAL, "[user]\n\tname = Another Checkout\n\temail = other@test.com\n");
} else {
  const repo = mkdtempSync(join(tmpdir(), "ndx-shared-tmpdir-repo-"));
  try {
    execFileSync("git", ["init", "-q"], { cwd: repo, windowsHide: true });
    writeFileSync(join(repo, ".env"), "SECRET=1\n");
    execFileSync(process.execPath, [import.meta.filename, "second"], { stdio: "inherit", windowsHide: true });
    process.stdout.write(execFileSync("git", ["status", "--porcelain"], { cwd: repo, encoding: "utf-8", windowsHide: true }));
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
}
