import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";

import {
  planTestGateBootstrap,
  TEST_GATE_BOOTSTRAP_BRIEF,
  TEST_GATE_BOOTSTRAP_REASON,
  TEST_GATE_BOOTSTRAP_TRAILER,
  type TestGateBootstrapInput,
} from "../../../src/agent/planning/test-gate-bootstrap.js";
import { buildRunTrailers } from "../../../src/agent/lifecycle/shared.js";
import { probeTestCommand, TEST_ENTRY_POINTS } from "../../../src/tools/test-command-resolver.js";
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

/**
 * `.hench/runs/` is gitignored, so run history alone would bootstrap every
 * fresh clone, worktree and CI runner again. The bootstrap commit's trailer is
 * the record that travels with the code.
 */
describe("planTestGateBootstrap against git history", () => {
  let projectDir: string;
  let henchDir: string;

  const git = (...args: string[]): void => {
    execFileSync(
      "git",
      ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args],
      { cwd: projectDir, stdio: "pipe" },
    );
  };

  beforeEach(async () => {
    projectDir = await mkdtemp(join(tmpdir(), "gate-bootstrap-git-"));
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

  it("does not bootstrap a fresh checkout whose history has a bootstrap commit", async () => {
    git("init", "-q");
    git("commit", "-q", "--allow-empty", "-m", `feat: first task\n\nN-DX-Item: task-1\n${TEST_GATE_BOOTSTRAP_TRAILER}`);
    expect(await planTestGateBootstrap(input())).toBeUndefined();
  });

  it("finds the trailer in a squash merge's body, where the original commit messages are kept", async () => {
    git("init", "-q");
    git(
      "commit", "-q", "--allow-empty", "-m",
      `feat: first task (#12)\n\n* feat: first task\n\n${TEST_GATE_BOOTSTRAP_TRAILER}\nCo-Authored-By: A <a@example.com>\n\n* fix: tidy`,
    );
    expect(await planTestGateBootstrap(input())).toBeUndefined();
  });

  it("bootstraps a repository whose history has no bootstrap commit", async () => {
    git("init", "-q");
    git("commit", "-q", "--allow-empty", "-m", "chore: init\n\nN-DX-Test-Gate: something else");
    expect(await planTestGateBootstrap(input())).toBe(TEST_GATE_BOOTSTRAP_REASON);
  });

  it("bootstraps a repository with no commits yet", async () => {
    git("init", "-q");
    expect(await planTestGateBootstrap(input())).toBe(TEST_GATE_BOOTSTRAP_REASON);
  });

  it("falls back to run history in a directory that is not a git repository", async () => {
    const ceiling = process.env.GIT_CEILING_DIRECTORIES;
    process.env.GIT_CEILING_DIRECTORIES = tmpdir();
    try {
      expect(await planTestGateBootstrap(input())).toBe(TEST_GATE_BOOTSTRAP_REASON);
    } finally {
      if (ceiling === undefined) delete process.env.GIT_CEILING_DIRECTORIES;
      else process.env.GIT_CEILING_DIRECTORIES = ceiling;
    }
  });

  it("does not bootstrap, and says why, when git history cannot be read", async () => {
    const missing = join(projectDir, "gone");
    const warnings: string[] = [];
    const result = await planTestGateBootstrap(
      input({ resolver: { projectDir: missing, henchDir, config: {} }, warn: (m) => warnings.push(m) }),
    );
    expect(result).toBeUndefined();
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/git/i);
  });
});

describe("the bootstrap trailer", () => {
  const base = { id: "run-1", vendor: "claude" as const, model: "sonnet", weight: "standard" as const };

  it("goes on every commit of a bootstrap run, inside the n-dx trailer block", () => {
    const trailers = buildRunTrailers({ ...base, testGateBootstrap: true }, "task-1");
    expect(trailers).toContain(TEST_GATE_BOOTSTRAP_TRAILER);
    expect(trailers.indexOf(TEST_GATE_BOOTSTRAP_TRAILER)).toBe(trailers.indexOf("N-DX-Item: task-1") + 1);
    expect(trailers.at(-1)).toMatch(/^Co-Authored-By:/);
  });

  it("is absent from any other run's commits", () => {
    expect(buildRunTrailers(base, "task-1")).not.toContain(TEST_GATE_BOOTSTRAP_TRAILER);
  });
});

/**
 * The brief may only steer the agent toward entry points the gate detects: a
 * suite behind any other (`./gradlew test`) ends bootstrapping and leaves every
 * later run failing as `no-test-command`.
 */
describe("the bootstrap brief", () => {
  /** A fixture per detectable entry point, keyed by the command it detects as. */
  const FIXTURES: Record<string, Record<string, string>> = {
    "make validate": { Makefile: "validate:\n\techo ok\n" },
    "npm run test:all": { "package.json": JSON.stringify({ scripts: { "test:all": "vitest run" } }) },
    "npm run test": { "package.json": JSON.stringify({ scripts: { test: "vitest run" } }) },
    "swift test": { "Package.swift": "// swift-tools-version:5.9\n" },
    "cargo test": { "Cargo.toml": "[package]\nname = \"x\"\n" },
    "go test ./...": { "go.mod": "module x\n" },
    "vendor/bin/phpunit": { "phpunit.xml": "<phpunit/>", "vendor/bin/phpunit": "#!/usr/bin/env php\n" },
    pytest: { "pyproject.toml": "[project]\nname = \"x\"\n" },
  };

  let projectDir: string;

  beforeEach(async () => {
    projectDir = await mkdtemp(join(tmpdir(), "gate-entry-"));
  });

  afterEach(async () => {
    await rm(projectDir, { recursive: true, force: true });
  });

  it("has a fixture for every entry point the gate detects", () => {
    expect(Object.keys(FIXTURES).sort()).toEqual(TEST_ENTRY_POINTS.map((e) => e.command).sort());
  });

  it.each(Object.entries(FIXTURES))("detects %s from its fixture", async (command, files) => {
    for (const [path, content] of Object.entries(files)) {
      await mkdir(join(projectDir, path, ".."), { recursive: true });
      await writeFile(join(projectDir, path), content);
    }
    expect(await probeTestCommand({ projectDir, henchDir: join(projectDir, ".hench"), config: {} })).toBe(command);
  });

  it("names every detectable entry point and no open-ended one", () => {
    for (const entry of TEST_ENTRY_POINTS) {
      expect(TEST_GATE_BOOTSTRAP_BRIEF).toContain(entry.command);
      expect(TEST_GATE_BOOTSTRAP_BRIEF).toContain(entry.marker);
    }
    expect(TEST_GATE_BOOTSTRAP_BRIEF).not.toMatch(/usual entry point/);
    expect(TEST_GATE_BOOTSTRAP_BRIEF).toMatch(/any other stack.*Makefile `validate` target/);
  });

  it("does not claim the project has no tests", () => {
    expect(TEST_GATE_BOOTSTRAP_BRIEF).not.toMatch(/has no test command yet/);
    expect(TEST_GATE_BOOTSTRAP_BRIEF).toMatch(/already has tests/);
  });
});
