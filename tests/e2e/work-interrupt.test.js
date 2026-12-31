/**
 * Ctrl-C during `ndx work`: it offers to put the folder back to the last
 * commit, except with `--keep-unsaved`, where that would throw away the
 * person's own unsaved files.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { hermeticEnv } from "../hermetic-harness.mjs";

const CLI_PATH = join(import.meta.dirname, "../../packages/core/cli.js");
const PRELOAD = pathToFileURL(join(import.meta.dirname, "../fixtures/work-interrupt/hench-double-preload.mjs")).href;

// On Windows SIGINT is TerminateProcess, so no handler runs.
describe.skipIf(process.platform === "win32")("Ctrl-C during ndx work", () => {
  let dir;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "ndx-work-interrupt-"));
    const git = (...args) => execFileSync("git", args, { cwd: dir, stdio: "pipe" });
    mkdirSync(join(dir, ".rex"));
    mkdirSync(join(dir, ".hench"));
    writeFileSync(join(dir, ".n-dx.json"), JSON.stringify({ llm: { vendor: "claude" } }));
    writeFileSync(join(dir, "app.txt"), "committed\n");
    git("init", "-q");
    git("add", "-A");
    git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qm", "base");
    writeFileSync(join(dir, "app.txt"), "the person's edit\n");
    writeFileSync(join(dir, "notes.txt"), "the person's notes\n");
  });

  afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

  /** Interrupt a waiting run and give back what it said. */
  function interrupt(...flags) {
    return new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [CLI_PATH, "work", "--task=t1", ...flags, dir], {
        cwd: dir,
        stdio: ["pipe", "pipe", "pipe"],
        env: hermeticEnv({ ...process.env, NODE_OPTIONS: `--import=${PRELOAD}` }),
      });
      let stdout = "";
      let stderr = "";
      let interrupted = false;
      child.stdout.on("data", (chunk) => {
        stdout += chunk;
        if (!interrupted && stdout.includes("HENCH-WAITING")) {
          interrupted = true;
          child.kill("SIGINT");
        }
      });
      child.stderr.on("data", (chunk) => {
        stderr += chunk;
      });
      child.on("error", reject);
      child.on("close", (code) => resolve({ code, stdout, stderr }));
    });
  }

  const read = (name) => readFileSync(join(dir, name), "utf8");

  it("asks nothing and reverts nothing with --keep-unsaved", async () => {
    const { code, stderr } = await interrupt("--keep-unsaved");

    expect(code, stderr).not.toBe(0);
    expect(stderr).toContain("Nothing was reverted.");
    expect(stderr).not.toContain("[y/N]");
    expect(read("app.txt")).toBe("the person's edit\n");
    expect(read("notes.txt")).toBe("the person's notes\n");
  }, 30_000);

  // What a yes then does is not held here: once hench has stopped, `ndx work`
  // can end before the answer is read.
  it("still asks without the option", async () => {
    const { stderr } = await interrupt();

    expect(stderr).toMatch(/Revert 2 uncommitted file\(s\)\? \[y\/N\]/);
    expect(stderr).not.toContain("Nothing was reverted.");
  }, 30_000);
});
