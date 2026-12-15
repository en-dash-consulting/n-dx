/**
 * The per-worker directories the hermetic harness creates
 * (tests/hermetic-harness.mjs) exist while the worker runs and are removed
 * when it exits. A stand-in worker (tests/fixtures/hermetic/worker-dirs.mjs)
 * runs in a child process so its exit can be observed.
 */
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { hermeticEnv } from "../hermetic-harness.mjs";

const WORKER = join(import.meta.dirname, "..", "fixtures", "hermetic", "worker-dirs.mjs");

/** Run the stand-in worker to completion and return its report. */
function runWorker(env = hermeticEnv()) {
  return JSON.parse(execFileSync(process.execPath, [WORKER], { env, encoding: "utf-8", windowsHide: true }));
}

describe("per-worker harness directories", () => {
  it("gives the worker an empty CODEX_HOME of its own and removes it on exit", () => {
    const report = runWorker();
    expect(report.codexHomeExists).toBe(true);
    expect(report.codexHome).not.toBe(process.env.CODEX_HOME);
    expect(existsSync(report.codexHome)).toBe(false);
  });
});
