import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  planTestGateBootstrap,
  TEST_GATE_BOOTSTRAP_REASON,
  type TestGateBootstrapInput,
} from "../../../src/agent/planning/test-gate-bootstrap.js";
import type { RunRecord } from "../../../src/schema/index.js";

function run(over: Partial<RunRecord> = {}): RunRecord {
  return {
    id: "run-1",
    taskId: "task-1",
    taskTitle: "A task",
    startedAt: "2026-12-14T10:00:00.000Z",
    finishedAt: "2026-12-14T10:10:00.000Z",
    status: "completed",
    turns: 1,
    tokenUsage: { input: 0, output: 0 },
    toolCalls: [],
    model: "sonnet",
    ...over,
  };
}

describe("planTestGateBootstrap", () => {
  let projectDir: string;
  let henchDir: string;

  beforeEach(async () => {
    projectDir = await mkdtemp(join(tmpdir(), "gate-bootstrap-"));
    henchDir = join(projectDir, ".hench");
    await mkdir(henchDir, { recursive: true });
  });

  afterEach(async () => {
    await rm(projectDir, { recursive: true, force: true });
  });

  function input(over: Partial<TestGateBootstrapInput> = {}): TestGateBootstrapInput {
    return {
      resolver: { projectDir, henchDir, config: {} },
      runs: [],
      autonomous: true,
      gateSkipped: false,
      gateForced: false,
      ...over,
    };
  }

  it("bootstraps the first autonomous run of a project with no test command", async () => {
    expect(await planTestGateBootstrap(input())).toBe(TEST_GATE_BOOTSTRAP_REASON);
  });

  it("names the bootstrap in the skip reason", () => {
    expect(TEST_GATE_BOOTSTRAP_REASON).toMatch(/^bootstrap: /);
  });

  it("does not bootstrap again once a bootstrap run completed", async () => {
    const runs = [run({ testGateBootstrap: true, status: "completed" })];
    expect(await planTestGateBootstrap(input({ runs }))).toBeUndefined();
  });

  it("bootstraps again after a bootstrap run that did not complete, whose work was rolled back", async () => {
    const runs = [run({ testGateBootstrap: true, status: "failed" }), run({ id: "run-2", status: "completed" })];
    expect(await planTestGateBootstrap(input({ runs }))).toBe(TEST_GATE_BOOTSTRAP_REASON);
  });

  it("leaves a project with a configured or detectable test command alone", async () => {
    expect(await planTestGateBootstrap(input({ resolver: { projectDir, henchDir, config: { fullTestCommand: "pnpm test" } } }))).toBeUndefined();
    expect(await planTestGateBootstrap(input({ resolver: { projectDir, henchDir, config: { testGate: { command: "make check" } } } }))).toBeUndefined();

    await writeFile(join(projectDir, ".n-dx.json"), JSON.stringify({ hench: { fullTestCommand: "npm run all" } }));
    expect(await planTestGateBootstrap(input())).toBeUndefined();
  });

  it("leaves a project with a package.json test script alone", async () => {
    await writeFile(join(projectDir, "package.json"), JSON.stringify({ scripts: { test: "vitest run" } }));
    expect(await planTestGateBootstrap(input())).toBeUndefined();
  });

  it("never bootstraps an interactive run, which prompts for a command instead", async () => {
    expect(await planTestGateBootstrap(input({ autonomous: false }))).toBeUndefined();
  });

  it("does nothing when the gate is already skipped", async () => {
    expect(await planTestGateBootstrap(input({ gateSkipped: true }))).toBeUndefined();
  });

  it("respects a gate forced on with --no-skip-test-gate or a saved skipTestGate: false", async () => {
    expect(await planTestGateBootstrap(input({ gateForced: true }))).toBeUndefined();
  });

  it("does not bootstrap a checkout whose test commands repository trust withheld", async () => {
    const resolver = { projectDir, henchDir, config: { repositoryTestCommandsWithheld: true } };
    expect(await planTestGateBootstrap(input({ resolver }))).toBeUndefined();
  });
});
