import { afterAll, beforeAll, afterEach, describe, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { detectSandboxBackend, recordRepoTrust } from "../../src/prd/llm-gateway.js";
import { loadConfig, saveConfig } from "../../src/store/config.js";
import { applyRepoTrust } from "../../src/store/trust.js";
import { cleanupProjectDir } from "../helpers/index.js";
import { createScriptedClaudeCli, initLine, resultLine, setupScriptedProject } from "../helpers/scripted-claude-cli.js";
import { removeTempDirSync } from "../../../../tests/temp-dir.mjs";

const host = detectSandboxBackend();
const cases = (["claude", "codex"] as const).flatMap(vendor => [
  ...[false, true].flatMap(linked => [false, true].flatMap(trusted =>
    [false, true].map(pass => ({ vendor, linked, trusted, pass, refused: false, excluded: false })))),
  { vendor, linked: true, trusted: true, pass: false, refused: true, excluded: false },
  { vendor, linked: true, trusted: false, pass: false, refused: false, excluded: true },
]);

describe.skipIf(!host.available)("confined mandatory gate", () => {
  let root: string;
  let scratch: string;

  let cli: ReturnType<typeof createScriptedClaudeCli>;
  beforeAll(async () => {
    vi.resetModules();
    const actual = await vi.importActual<typeof import("node:child_process")>("node:child_process");
    cli = createScriptedClaudeCli(actual.spawn);
    vi.doMock("node:child_process", () => ({ ...actual, spawn: cli.spawn }));
  });

  afterAll(() => {
    vi.doUnmock("node:child_process");
    vi.resetModules();
  });

  afterEach(async () => {
    cli.invocations.length = 0;
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    if (root) await cleanupProjectDir(root);
    if (scratch) removeTempDirSync(scratch);
  });

  it.each(cases)("$vendor linked=$linked trusted=$trusted pass=$pass refused=$refused excluded=$excluded", async ({ vendor, linked, trusted, pass, refused, excluded }) => {
    scratch = realpathSync(mkdtempSync(join(tmpdir(), "gate-proof-")));
    const home = join(scratch, "home");
    vi.stubEnv("NDX_HOME", home);
    vi.stubEnv("NDX_VALIDATION_SLOT_DIR", join(home, "validation-slot"));
    const setup = await setupScriptedProject("gate-checkout-");
    root = realpathSync(setup.projectDir);
    const dir = linked ? join(scratch, "linked") : root;
    const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, stdio: "pipe" });
    if (linked) {
      git(root, "worktree", "add", "--detach", dir, "HEAD");
      git(root, "config", "--local", "extensions.worktreeConfig", "true");
      git(dir, "config", "--worktree", "core.untrackedCache", "true");
      if (refused) git(dir, "config", "--worktree", "core.sshCommand", "PRIVATE_SETTING");
    }
    const henchDir = join(dir, ".hench");
    const rexDir = join(dir, ".rex");
    const command = "node check.cjs configured";
    await saveConfig(henchDir, { ...await loadConfig(henchDir), fullTestCommand: command, testGate: { hostSlot: true } });
    writeFileSync(join(dir, ".n-dx.json"), JSON.stringify({ llm: { vendor } }));
    writeFileSync(join(dir, "package.json"), JSON.stringify({ scripts: { test: "node check.cjs detected" } }));
    mkdirSync(join(henchDir, "runs"), { recursive: true });
    writeFileSync(join(henchDir, "runs", "hidden.txt"), "run state");
    writeFileSync(join(dir, "check.cjs"), `
      const assert = require("node:assert/strict");
      const fs = require("node:fs");
      // The suite's synthetic global gitconfig lives outside this sandbox.
      process.env.GIT_CONFIG_GLOBAL = "/dev/null";
      const git = (...args) => require("node:child_process").execFileSync("git", args);
      git("ls-files", "--error-unmatch", "check.cjs");
      git("diff", "HEAD~1", "HEAD", "--", "made.ts");
      // Hench config is readable to tool children but never writable; run
      // state under .hench/runs/ stays hidden.
      assert.equal(JSON.parse(fs.readFileSync(".hench/config.json", "utf8")).fullTestCommand, ${JSON.stringify(command)});
      assert.throws(() => fs.openSync(".hench/config.json", "r+"), { code: /^(EPERM|EACCES|EROFS)$/ });
      assert.throws(() => fs.readFileSync(".hench/runs/hidden.txt"), { code: /^(EPERM|EACCES|ENOENT)$/ });
      assert.equal(process.argv[2], "${trusted ? "configured" : "detected"}");
      if (${excluded}) {
        assert.equal(process.env.NDX_TEST_GATE_REQUIRED, "1");
        console.log('test-gate: excluded={"profile":"web","reason":"loopback unavailable","files":["tests/unit/server/port.test.ts"]}');
      } else {
        assert.equal(${pass}, true, "deliberate gate assertion");
      }
    `);
    git(dir, "add", "-A");
    git(dir, "commit", "-qm", "fixture gate");
    if (trusted) recordRepoTrust(dir, { ndxHome: home });
    const { config, evaluation } = applyRepoTrust(await loadConfig(henchDir), dir, undefined, { ndxHome: home });
    expect(evaluation.state).toBe(trusted ? "trusted" : "untrusted");

    cli.script(() => {
      writeFileSync(join(dir, "made.ts"), "export const made = true;\n");
      git(dir, "add", "made.ts");
      git(dir, "commit", "-qm", "fixture work");
      return { lines: vendor === "claude" ? [initLine("work"), resultLine("work", "Done.")] : [
        { type: "thread.started", thread_id: "work" },
        { type: "item.completed", item: { id: "answer", type: "agent_message", text: "Done." } },
        { type: "turn.completed", usage: { input_tokens: 10, output_tokens: 5 } },
      ] };
    });
    // The test harness disables sandboxing for scripted vendor spawns. Force
    // the real OS backend for repository commands, regardless of that setting.
    const sandbox = await import("../../src/guard/sandbox.js");
    const execute = sandbox.execRepoShellCmd;
    vi.spyOn(sandbox, "execRepoShellCmd").mockImplementation((cmd, opts) =>
      execute(cmd, opts, { setting: { mode: "on", toolNetwork: "none", source: "env" }, ndxHome: home }));
    const { cliLoop } = await import("../../src/agent/lifecycle/cli-loop.js");
    const { createStore } = await import("@n-dx/rex/dist/store/index.js");
    const { loadRun } = await import("../../src/store/runs.js");
    const store = createStore("file", rexDir);
    const { run } = await cliLoop({
      projectDir: dir, henchDir, store, config, taskId: "task-1",
      autonomous: true, yes: true, reviewOptional: true, reviewPass: false,
    });
    expect(cli.invocations).toHaveLength(1);
    expect(cli.invocations[0].args.includes("exec")).toBe(vendor === "codex");
    expect(sandbox.execRepoShellCmd).toHaveBeenCalled();
    expect(run.status, run.error).toBe(pass ? "completed" : "failed");
    expect((await store.getItem("task-1"))?.status === "completed").toBe(pass);
    const gate = (await loadRun(henchDir, run.id)).testGate;
    expect(gate).toMatchObject({
      command: trusted ? command : "npm run test", source: trusted ? "config" : "auto-detect",
      queueMs: expect.any(Number), executionMs: expect.any(Number), ran: true, passed: pass,
      exitCode: pass || excluded ? 0 : 1,
    });
    if (excluded) {
      expect(gate?.excluded).toEqual([{ profile: "web", reason: "loopback unavailable", files: ["tests/unit/server/port.test.ts"] }]);
    }
    if (refused) {
      expect(gate?.failureReason).toMatch(/^Validation could not verify Git worktree metadata.*config.worktree.*core.sshcommand/);
      expect(gate?.failureReason).not.toContain("PRIVATE_SETTING");
    }
    if (refused || excluded) {
      const { cmdShow } = await import("../../src/cli/commands/show.js");
      const log = vi.spyOn(console, "log").mockImplementation(() => {});
      await cmdShow(dir, run.id, {});
      const shown = log.mock.calls.flat().join("\n");
      if (refused) expect(shown).toContain(gate!.failureReason!);
      if (excluded) {
        for (const word of ["failed", "exit 0", "excluded", "loopback unavailable", "tests/unit/server/port.test.ts"]) {
          expect(shown).toContain(word);
        }
      }
      expect(shown).not.toContain("PRIVATE_SETTING");
    } else if (!pass) {
      expect(gate?.failureReason).toContain("deliberate gate assertion");
    }
  });
});
