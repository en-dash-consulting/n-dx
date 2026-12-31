import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { runPostTaskTests, runTestGate } from "../../src/tools/test-runner.js";
import { validateCompletion } from "../../src/validation/completion.js";
import { createCommandExecutor, toolRexUpdateStatus } from "../../src/tools/rex.js";
import { GuardRails } from "../../src/guard/index.js";
import { DEFAULT_HENCH_CONFIG } from "../../src/schema/v1.js";
import { TEST_MAX_WORKERS_ENV } from "../../src/process/test-workers.js";
import { describeNeedsPosixShell } from "../helpers/posix-shell.js";
import { mockStore } from "../helpers/index.js";
import { removeTempDirSync } from "../../../../tests/temp-dir.mjs";

/**
 * The leaf functions hench runs test commands through apply a given cap as
 * `NDX_TEST_MAX_WORKERS`, and an unset cap leaves the environment alone.
 *
 * These cases pass the cap in directly, except one that goes through
 * `toolRexUpdateStatus` (the API loops' requirement validation). That other
 * callers pass `hench.testGate.maxWorkers` is pinned elsewhere: finalizeRun's gate and
 * post-task tests in test-gate-flaky-rerun.test.ts ("hench.testGate.maxWorkers
 * through finalizeRun"), and the vendor CLI session's environment in
 * tests/unit/agent/vendor-cli-env.test.ts (`resolveSessionCliEnv`) and, through
 * cliLoop's own spawns, tests/integration/vendor-cli-env.test.ts. The pair
 * reviewer's environment goes through the same helper; no test pins that call.
 *
 * Each command is a probe that exits 0 only when it sees the expected value.
 * The lower of the cap and a valid inherited value wins, so the cap used is 1:
 * it is the result whatever the parent exports, and a parent that already
 * exports a higher cap (a hench gate running this suite exports 2) cannot make
 * the "set" cases pass. The "unset" cases expect whatever the parent has, read
 * and never written.
 */

const CAP = 1;
const INHERITED = process.env[TEST_MAX_WORKERS_ENV];

function probe(expected: string | undefined): string {
  const want = expected === undefined ? "undefined" : `'${expected}'`;
  return `node -e "process.exit(process.env.${TEST_MAX_WORKERS_ENV} === ${want} ? 0 : 4)"`;
}

let projectDir: string;

beforeEach(() => {
  projectDir = mkdtempSync(join(tmpdir(), "hench-worker-cap-"));
  mkdirSync(join(projectDir, "src"));
  writeFileSync(join(projectDir, "src", "a.ts"), "export const a = 1;\n");
});

afterEach(() => {
  removeTempDirSync(projectDir);
});

/** Commits the project, then changes a file, so the completion check sees work. */
function commitThenChange(): void {
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.email=t@example.com", "-c", "user.name=t", ...args], { cwd: projectDir });
  git("init", "-q");
  git("add", ".");
  git("commit", "-qm", "init");
  writeFileSync(join(projectDir, "src", "a.ts"), "export const a = 2;\n");
}

describeNeedsPosixShell("test commands receive the worker cap", () => {
  it("marks mandatory commands and their retries as requiring complete coverage", async () => {
    vi.stubEnv("NDX_TEST_GATE_REQUIRED", "0");
    try {
      const probe = `node -e "process.exit(process.env.NDX_TEST_GATE_REQUIRED === '1' ? 0 : 4)"`;
      const result = await runTestGate({
        projectDir, filesChanged: ["src/a.ts"],
        testCommand: `${probe} && node -e "console.log('test-gate: failed-suites=root'); process.exit(1)"`,
        rerunTemplate: `${probe} {suites}`,
      });
      expect(result.rerun?.passed).toBe(true);
      expect(process.env.NDX_TEST_GATE_REQUIRED).toBe("0");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("the test gate", async () => {
    const result = await runTestGate({
      projectDir, filesChanged: ["src/a.ts"], testCommand: probe(String(CAP)), testMaxWorkers: CAP,
    });
    expect(result.passed).toBe(true);
  });

  it("the test gate's re-run", async () => {
    const result = await runTestGate({
      projectDir,
      filesChanged: ["src/a.ts"],
      testCommand: `node -e "console.log('test-gate: failed-suites=root'); process.exit(1)"`,
      rerunTemplate: `${probe(String(CAP))} {suites}`,
      testMaxWorkers: CAP,
    });
    expect(result.rerun?.passed).toBe(true);
  });

  it("post-task tests", async () => {
    const result = await runPostTaskTests({
      projectDir, filesChanged: ["src/a.ts"], testCommand: probe(String(CAP)), testMaxWorkers: CAP,
    });
    expect(result.passed).toBe(true);
  });

  it("the completion check's test run", async () => {
    commitThenChange();
    const result = await validateCompletion(projectDir, { testCommand: probe(String(CAP)), testMaxWorkers: CAP });
    expect(result.testsPassed).toBe(true);
  });

  it("a requirement's validation command", async () => {
    const result = await createCommandExecutor(projectDir, CAP)(probe(String(CAP)));
    expect(result.exitCode).toBe(0);
  });

  it("a requirement's validation command, through rex_update_status", async () => {
    // API loops validate requirements in toolRexUpdateStatus. Dropping
    // options.testMaxWorkers there still compiles, so only this case catches it.
    commitThenChange();
    const task = {
      id: "task-1",
      title: "Capped requirement",
      status: "in_progress",
      level: "task",
      requirements: [{
        id: "req-1",
        title: "Sees the worker cap",
        category: "technical",
        validationType: "automated",
        acceptanceCriteria: ["The command sees the cap"],
        validationCommand: probe(String(CAP)),
      }],
    };
    const store = mockStore();
    vi.mocked(store.getItem).mockResolvedValue(task as never);
    vi.mocked(store.loadDocument).mockResolvedValue({ schema: "rex/v1", title: "Test", items: [task] } as never);

    const result = await toolRexUpdateStatus(store, "task-1", { status: "completed" }, { projectDir, testMaxWorkers: CAP });

    expect(result).not.toContain("[REQUIREMENTS_FAILED]");
    expect(store.appendLog).toHaveBeenCalledWith(expect.objectContaining({ event: "requirements_validated" }));
  });

  it("an unset cap changes nothing", async () => {
    const requirement = await createCommandExecutor(projectDir)(probe(INHERITED));
    expect(requirement.exitCode).toBe(0);
    const gate = await runTestGate({ projectDir, filesChanged: ["src/a.ts"], testCommand: probe(INHERITED) });
    const post = await runPostTaskTests({ projectDir, filesChanged: ["src/a.ts"], testCommand: probe(INHERITED) });
    expect(gate.passed).toBe(true);
    expect(post.passed).toBe(true);
  });
});

describe("the agent session's shell receives the worker cap", () => {
  it("is set on the guard's child environment", () => {
    const guard = new GuardRails(projectDir, DEFAULT_HENCH_CONFIG().guard, {
      env: { PATH: "/bin" }, sandbox: null, testMaxWorkers: CAP,
    });
    expect(guard.childEnv[TEST_MAX_WORKERS_ENV]).toBe(String(CAP));
  });

  it("keeps the user's lower cap when guard.env denies the variable", () => {
    const guard = new GuardRails(
      projectDir,
      { ...DEFAULT_HENCH_CONFIG().guard, env: { deny: [TEST_MAX_WORKERS_ENV] } },
      { env: { PATH: "/bin", [TEST_MAX_WORKERS_ENV]: "1" }, sandbox: null, testMaxWorkers: 8 },
    );
    expect(guard.childEnv[TEST_MAX_WORKERS_ENV]).toBe("1");
  });

  it("is absent when unset", () => {
    const guard = new GuardRails(projectDir, DEFAULT_HENCH_CONFIG().guard, { env: { PATH: "/bin" }, sandbox: null });
    expect(guard.childEnv).not.toHaveProperty(TEST_MAX_WORKERS_ENV);
  });
});
