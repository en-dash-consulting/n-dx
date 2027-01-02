import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { dirname, join } from "node:path";
import { cleanupProjectDir } from "../helpers/index.js";
import {
  createScriptedClaudeCli,
  setupScriptedProject,
  initLine,
  toolUseLine,
  resultLine,
  resumes,
  type CliInvocation,
  type ScriptedClaudeCli,
  type ScriptedTurn,
} from "../helpers/scripted-claude-cli.js";
import { messageLine, sumRows, usageResultLine, withCacheSplit } from "../helpers/claude-usage-streams.js";
import { loadConfig, saveConfig } from "../../src/store/config.js";
import { loadRun, saveRun } from "../../src/store/runs.js";
import { priceRunUsage } from "../../src/prd/llm-gateway.js";
import type { HenchConfig, RunRecord } from "../../src/schema/index.js";
import type { ReviewFinding } from "../../src/agent/analysis/adversarial-review.js";

/**
 * Pair review (`hench.review.mode: "pair"`): the other vendor's CLI reviews the
 * diff in a fresh session and writes the report, and the run record says so.
 * Here the executor is claude and the reviewer is codex.
 */

const WORK_SESSION = "sess-work-pair";
const REVIEWER_MODEL = "gpt-5.2-pair-reviewer";

function reportPathIn(call: CliInvocation): string {
  const match = call.stdin.match(/(\S+[\\/]\.hench[\\/]reviews[\\/][\w-]+\.json)/);
  if (!match) throw new Error("no report path in the reviewer's prompt");
  return match[1]!;
}

const MUST_FIX: ReviewFinding = {
  title: "Feature constant is never validated",
  location: "feature.ts:1",
  severity: "high",
  verdict: "must-fix",
  scenario: "Import feature -> value 1 is used as a count -> a zero-config caller gets one item",
  expected: "A zero-config caller gets no items",
  action: "dropped",
  disposition: "offered",
};

const SHOULD_FIX: ReviewFinding = {
  title: "Feature constant has no doc comment",
  location: "feature.ts:1",
  severity: "low",
  verdict: "should-fix",
  scenario: "A reader opens feature.ts -> cannot tell what the constant counts",
  action: "captured",
  itemId: "item-should-fix",
  disposition: "offered",
};

describe("cliLoop — pair review", () => {
  let projectDir: string;
  let henchDir: string;
  let rexDir: string;
  let cli: ScriptedClaudeCli;
  let missingReviewerCli: boolean;
  let printed: string[];
  let validateLog: string;

  beforeEach(async () => {
    vi.resetModules();
    ({ projectDir, henchDir, rexDir } = await setupScriptedProject("hench-pair-review-"));
    // The reviewer's model comes from llm.<reviewer>.reviewModel.
    writeFileSync(
      join(projectDir, ".n-dx.json"),
      JSON.stringify({ llm: { vendor: "claude", codex: { reviewModel: REVIEWER_MODEL } } }),
      "utf-8",
    );
    // The task's own validation (rex `test`): counts its runs in a log outside
    // the project, and fails from run N when `<log>.fail-from` says N.
    validateLog = `${projectDir}-validate.log`;
    writeFileSync(
      join(projectDir, "validate.js"),
      [
        'const fs = require("node:fs");',
        `const log = ${JSON.stringify(validateLog)};`,
        'const runs = fs.existsSync(log) ? fs.readFileSync(log, "utf-8").length : 0;',
        'fs.appendFileSync(log, "x");',
        'const marker = log + ".fail-from";',
        'if (fs.existsSync(marker) && runs >= Number(fs.readFileSync(marker, "utf-8"))) process.exit(1);',
      ].join("\n"),
      "utf-8",
    );
    const rexConfigPath = join(rexDir, "config.json");
    const rexConfig = JSON.parse(readFileSync(rexConfigPath, "utf-8")) as Record<string, unknown>;
    writeFileSync(rexConfigPath, JSON.stringify({ ...rexConfig, test: "node validate.js" }), "utf-8");
    execFileSync("git", ["add", "-A"], { cwd: projectDir, stdio: "ignore" });
    execFileSync("git", ["commit", "-m", "test: pair review config"], { cwd: projectDir, stdio: "ignore" });

    printed = [];
    missingReviewerCli = false;
    vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
      printed.push(args.map(String).join(" "));
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});

    const actual = await vi.importActual<typeof import("node:child_process")>("node:child_process");
    const scripted = createScriptedClaudeCli(actual.spawn);
    cli = scripted;
    const spawn = (command: string, args: string[] = [], opts?: unknown): unknown => {
      // A codex binary that is not installed: spawn fails with ENOENT.
      if (missingReviewerCli && /(^|[\\/])codex(\.exe)?$/i.test(command)) {
        const proc = new EventEmitter() as EventEmitter & Record<string, unknown>;
        Object.assign(proc, {
          pid: undefined,
          stdout: new EventEmitter(),
          stderr: new EventEmitter(),
          stdin: { write: () => true, end: () => {}, on: () => {} },
          kill: () => true,
        });
        setImmediate(() => proc.emit("error", Object.assign(new Error("spawn codex ENOENT"), { code: "ENOENT" })));
        return proc;
      }
      return scripted.spawn(command, args, opts);
    };
    vi.doMock("node:child_process", () => ({ ...actual, spawn }));
  });

  afterEach(async () => {
    vi.doUnmock("node:child_process");
    vi.restoreAllMocks();
    await cleanupProjectDir(projectDir);
    rmSync(validateLog, { force: true });
    rmSync(`${validateLog}.fail-from`, { force: true });
  });

  const workCommits: ScriptedTurn = () => {
    writeFileSync(join(projectDir, "feature.ts"), "export const feature = 1;\n", "utf-8");
    execFileSync("git", ["add", "feature.ts"], { cwd: projectDir, stdio: "ignore" });
    execFileSync("git", ["commit", "-m", "feat: the feature"], { cwd: projectDir, stdio: "ignore" });
    return {
      lines: [
        initLine(WORK_SESSION),
        toolUseLine(WORK_SESSION, "Bash", { command: "git commit -m 'feat: the feature'" }),
        resultLine(WORK_SESSION, "Committed."),
      ],
    };
  };

  const reviewerReports = (findings: ReviewFinding[]): ScriptedTurn => (call) => {
    const path = reportPathIn(call);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(
      path,
      JSON.stringify({ taskId: "task-1", fixesApplied: false, summary: "Attacked the feature.", findings }),
      "utf-8",
    );
    return { lines: [{ type: "item.completed", item: { type: "agent_message", text: "Report written." } }] };
  };

  async function runLoop(extra: Record<string, unknown> = {}) {
    const { createStore } = await import("@n-dx/rex/dist/store/index.js");
    const { cliLoop } = await import("../../src/agent/lifecycle/cli-loop.js");
    const config = await loadConfig(henchDir);
    return cliLoop({
      config,
      store: createStore("file", rexDir),
      projectDir,
      henchDir,
      taskId: "task-1",
      autonomous: true,
      yes: true,
      reviewPass: true,
      reviewMode: "pair",
      reviewVendor: "codex",
      ...extra,
    });
  }

  it("spawns the codex CLI fresh, on the reviewer model, and tells it to edit nothing", async () => {
    cli.script(workCommits, reviewerReports([]));

    const { run } = await runLoop();

    expect(cli.invocations).toHaveLength(2);
    const reviewer = cli.invocations[1]!;
    // codex, not the executor's claude session, and not a resume of anything.
    expect(reviewer.args[0]).toBe("exec");
    expect(reviewer.args).not.toContain("resume");
    expect(resumes(reviewer, WORK_SESSION)).toBe(false);
    expect(reviewer.args).toContain("-m");
    expect(reviewer.args[reviewer.args.indexOf("-m") + 1]).toBe(REVIEWER_MODEL);

    // The prompt carries the task, the diff and the file list, and forbids edits.
    expect(reviewer.stdin).toContain("Scripted task");
    expect(reviewer.stdin).toContain("export const feature = 1;");
    expect(reviewer.stdin).toContain("- feature.ts");
    expect(reviewer.stdin).toMatch(/Edit no files/);
    expect(reviewer.stdin).toMatch(/MUST NOT\s+edit/);
    expect(reviewer.stdin).not.toMatch(/Fix it now/);

    expect(run.status).toBe("completed");
  });

  it("parses the reviewer's report and records mode, vendor and model on the run", async () => {
    cli.script(workCommits, reviewerReports([SHOULD_FIX]));

    const { run } = await runLoop();

    expect(run.reviewPlan).toMatchObject({ mode: "pair", vendor: "codex", model: REVIEWER_MODEL });
    expect(printed.join("\n")).toContain("Codex pair reviewer");
    expect(run.diagnostics?.notes.join("\n")).toContain("Codex pair reviewer");
    const saved = JSON.parse(readFileSync(join(henchDir, "runs", `${run.id}.json`), "utf-8"));
    expect(saved.diagnostics.notes.join("\n")).toContain("Codex pair reviewer");
    expect(run.review).toMatchObject({
      mode: "pair",
      vendor: "codex",
      model: REVIEWER_MODEL,
      resumedSession: false,
      findingCount: 1,
      unrepairedMustFixCount: 0,
    });
    // A should-fix finding is captured and never blocks the commit, nor does it
    // earn the executor a fix round.
    expect(run.status).toBe("completed");
    expect(run.reviewRounds).toBeUndefined();
    expect(cli.invocations).toHaveLength(2);
  });

  describe("fix rounds", () => {
    const FIX_SESSION = "sess-fix-pair";
    const validations = (): number => (existsSync(validateLog) ? readFileSync(validateLog, "utf-8").length : 0);

    /** The executor, resumed: edits the feature and commits it, as it did the original work. */
    const executorFixes = (value: number): ScriptedTurn => () => {
      writeFileSync(join(projectDir, "feature.ts"), `export const feature = ${value};\n`, "utf-8");
      execFileSync("git", ["add", "feature.ts"], { cwd: projectDir, stdio: "ignore" });
      execFileSync("git", ["commit", "-m", `fix: feature ${value}`], { cwd: projectDir, stdio: "ignore" });
      return {
        lines: [
          initLine(FIX_SESSION),
          toolUseLine(FIX_SESSION, "Bash", { command: "git commit" }),
          resultLine(FIX_SESSION, "Fixed."),
        ],
      };
    };

    /** A reviewer that still reports `finding` and captures it when it is the last round. */
    const reviewerKeepsReporting = (): ScriptedTurn => (call) => {
      const captured = /Capture as a PRD task[^\n]*\|\s*`captured`/.test(
        call.stdin.split("\n").find((l) => l.includes("`must-fix`") && l.includes("Capture")) ?? "",
      );
      return reviewerReports([
        captured ? { ...MUST_FIX, action: "captured", itemId: "item-final-capture" } : MUST_FIX,
      ])(call);
    };

    it("resumes the executor with the must-fix finding, re-runs its tests, and completes once the reviewer passes", async () => {
      let validationsAtRecheck = -1;
      const recheckReports = reviewerReports([]);
      cli.script(workCommits, reviewerReports([MUST_FIX]), executorFixes(0), (call) => {
        validationsAtRecheck = validations();
        return recheckReports(call);
      });

      const { run } = await runLoop();

      expect(cli.invocations).toHaveLength(4);
      const fix = cli.invocations[2]!;
      // The executor's own session, resumed, told the file, the trigger and the behaviour wanted.
      expect(resumes(fix, WORK_SESSION)).toBe(true);
      expect(fix.stdin).toContain(MUST_FIX.title);
      expect(fix.stdin).toContain("feature.ts:1");
      expect(fix.stdin).toContain(MUST_FIX.scenario);
      expect(fix.stdin).toContain(MUST_FIX.expected);
      expect(fix.stdin).toMatch(/nothing else/);

      // The tests ran for the original work and again after the fix, before the re-review.
      expect(validationsAtRecheck).toBe(2);

      // A fresh reviewer, told what to confirm, looking at the new diff.
      const recheck = cli.invocations[3]!;
      expect(recheck.args[0]).toBe("exec");
      expect(recheck.stdin).toContain("## Previous round");
      expect(recheck.stdin).toContain(MUST_FIX.title);
      expect(recheck.stdin).toContain("export const feature = 0;");

      expect(run.status).toBe("completed");
      expect(run.review).toMatchObject({ mode: "pair", findingCount: 0, unrepairedMustFixCount: 0 });
      expect(run.reviewRounds).toEqual([
        {
          round: 1,
          findingsIn: 1,
          findingsFixed: 1,
          remaining: 0,
          verdict: "pass",
          reportPath: expect.stringMatching(/-r1\.json$/),
        },
      ]);
    });

    it("keeps the lesser findings of the first review in the last report", async () => {
      cli.script(workCommits, reviewerReports([MUST_FIX, SHOULD_FIX]), executorFixes(0), reviewerReports([]));

      const { run } = await runLoop();

      expect(run.status).toBe("completed");
      const report = JSON.parse(readFileSync((run.review as { reportPath: string }).reportPath, "utf-8")) as {
        findings: ReviewFinding[];
      };
      expect(report.findings.map((f) => f.title)).toEqual([SHOULD_FIX.title]);
    });

    it("fails the review when the reviewer never passes: the executor runs once per round, and the findings are captured", async () => {
      cli.script(
        workCommits,
        reviewerReports([MUST_FIX]),
        executorFixes(0),
        reviewerKeepsReporting(),
        executorFixes(2),
        reviewerKeepsReporting(),
      );

      const { run } = await runLoop({ reviewRounds: 2 });

      expect(cli.invocations).toHaveLength(6);
      expect(cli.invocations.filter((c) => resumes(c, WORK_SESSION) || resumes(c, FIX_SESSION))).toHaveLength(2);
      // Only the last review captures a must-fix finding: the earlier one hands it to the executor.
      expect(cli.invocations[3]!.stdin).not.toMatch(/`must-fix`, `should-fix`/);
      expect(cli.invocations[5]!.stdin).toMatch(/`must-fix`, `should-fix`/);

      expect(run.status).toBe("failed");
      expect(run.error).toMatch(/pair review did not pass/);
      expect(run.error).toContain("1 must-fix finding(s) still open after 2 fix round(s)");
      expect(run.review).toMatchObject({ failed: "must-fix-unresolved" });
      expect(run.reviewRounds).toMatchObject([
        { round: 1, findingsIn: 1, findingsFixed: 0, remaining: 1, verdict: "must-fix" },
        { round: 2, findingsIn: 1, findingsFixed: 0, remaining: 1, verdict: "must-fix" },
      ]);
      const reportPath = (run.review as { reportPath?: string }).reportPath ?? "";
      const report = JSON.parse(readFileSync(reportPath, "utf-8")) as { findings: ReviewFinding[] };
      expect(report.findings).toMatchObject([{ title: MUST_FIX.title, action: "captured", itemId: "item-final-capture" }]);

      // The task is not completed.
      const { createStore } = await import("@n-dx/rex/dist/store/index.js");
      const item = await createStore("file", rexDir).getItem("task-1");
      expect(item?.status).not.toBe("completed");
    });

    it("fails review even under --review-optional: a reviewer that said no is not a missing reviewer", async () => {
      cli.script(workCommits, reviewerReports([MUST_FIX]), executorFixes(0), reviewerKeepsReporting());

      const { run } = await runLoop({ reviewRounds: 1, reviewOptional: true });

      expect(cli.invocations).toHaveLength(4);
      expect(run.status).toBe("failed");
      expect(run.review).toMatchObject({ failed: "must-fix-unresolved" });
    });

    it("does not spend a re-review on a fix that breaks the task's tests", async () => {
      writeFileSync(`${validateLog}.fail-from`, "1", "utf-8");
      cli.script(workCommits, reviewerReports([MUST_FIX]), executorFixes(0));

      const { run } = await runLoop();

      expect(cli.invocations).toHaveLength(3);
      expect(run.status).toBe("failed");
      expect(run.review).toMatchObject({ failed: "must-fix-unresolved" });
      expect(run.reviewRounds).toMatchObject([{ round: 1, findingsIn: 1, verdict: "validation-failed" }]);
    });
  });

  type Counts = [input: number, output: number, cacheWrite: number, cacheRead: number];
  // Every figure is distinct, so a session lost or counted twice shows.
  const WORK: Counts = [11, 101, 1_009, 10_007];
  const RETRY: Counts = [13, 211, 2_003, 20_011];
  const FIX: Counts = [17, 307, 3_001, 30_011];

  /** A session whose cache writes are all 1-hour: one message, and the result line that completes it. */
  const claudeSession = (id: string, turns: number, [input, output, write, read]: Counts): object[] => [
    initLine(id),
    withCacheSplit(messageLine(`msg-${id}`, [input, 1, write, read])),
    withCacheSplit(usageResultLine(turns, [input, output, write, read])),
  ];
  const claudeUsage = (...sessions: Counts[]) => {
    const sum = (at: number): number => sessions.reduce((total, counts) => total + counts[at]!, 0);
    return {
      input: sum(0), output: sum(1), cacheCreationInput: sum(2), cacheCreation1hInput: sum(2), cacheReadInput: sum(3),
    };
  };
  /** A reviewer's session. Codex counts cached input inside its input. */
  const codexSession = (input: number, cached: number, output: number): object[] => [
    { type: "thread.started", thread_id: `review-${input}` },
    { type: "item.completed", item: { type: "agent_message", text: "Report written." } },
    { type: "turn.completed", usage: { input_tokens: input, cached_input_tokens: cached, output_tokens: output } },
  ];
  const commitsFix = (): void => {
    writeFileSync(join(projectDir, "feature.ts"), "export const feature = 0;\n", "utf-8");
    execFileSync("git", ["commit", "-am", "fix: feature 0"], { cwd: projectDir, stdio: "ignore" });
  };

  describe("token totals under heartbeats", () => {
    let beat: () => Promise<void>;
    let beats: RunRecord[];

    beforeEach(() => {
      beats = [];
      // The loop's own hook and the real save, fired by the script instead of a timer.
      vi.doMock("../../src/agent/lifecycle/heartbeat.js", () => ({
        startHeartbeat: (dir: string, run: RunRecord, _interval: unknown, beforeSave: () => void) => {
          beat = async () => {
            beforeSave();
            await saveRun(dir, run);
            beats.push(await loadRun(dir, run.id));
          };
          // One more beat as the loop ends, after the last charge.
          return { stop: beforeSave, peakRssBytes: 0 };
        },
      }));
    });

    afterEach(() => {
      vi.doUnmock("../../src/agent/lifecycle/heartbeat.js");
    });

    /** Does what `act` does and emits `lines`, with a beat before the session closes and is charged. */
    const beating = (act: (call: CliInvocation) => unknown, lines: object[], code = 0): ScriptedTurn => (call) => {
      act(call);
      return { lines, code, beforeClose: () => beat() };
    };
    const reviews = (findings: ReviewFinding[], input: number, cached: number, output: number): ScriptedTurn =>
      beating(reviewerReports(findings), codexSession(input, cached, output));

    it.each([["event pipeline", true], ["legacy path", false]])(
      "keeps every review and fix session in the saved total (%s)",
      async (_name, useEventPipeline) => {
        await saveConfig(henchDir, { ...(await loadConfig(henchDir)), useEventPipeline });
        cli.script(
          beating(workCommits, claudeSession(WORK_SESSION, 3, WORK)),
          reviews([MUST_FIX], 50_021, 40_009, 503),
          beating(commitsFix, claudeSession("sess-fix-pair", 5, FIX)),
          reviews([], 70_001, 60_013, 701),
        );

        const { run } = await runLoop();
        const saved = await loadRun(henchDir, run.id);

        expect(saved.status).toBe("completed");
        expect(saved.reviewRounds).toHaveLength(1);
        expect(beats).toHaveLength(4);
        // The executor's session in flight, then added to the run: counted once.
        expect(beats[0]!.tokenUsage).toEqual(claudeUsage(WORK));
        expect(beats[1]!.tokenUsage).toEqual(claudeUsage(WORK));
        // Later beats keep what was charged before them: the review, then the fix.
        for (const record of [...beats.slice(1), saved]) {
          expect(record.tokenUsage).toEqual(sumRows(record.turnTokenUsage ?? []));
          // Executor turns only, whatever the reviews and the fix took.
          expect(record.turns).toBe(3);
        }
        const claude = claudeUsage(WORK, FIX);
        expect(saved.tokenUsage).toEqual({
          ...claude,
          input: claude.input + (50_021 - 40_009) + (70_001 - 60_013),
          output: claude.output + 503 + 701,
          cacheReadInput: claude.cacheReadInput + 40_009 + 60_013,
        });
      },
    );

    it("leaves a run without a review at its executor session", async () => {
      cli.script(beating(workCommits, claudeSession(WORK_SESSION, 3, WORK)));

      const { run } = await runLoop({ reviewPass: false });
      const saved = await loadRun(henchDir, run.id);

      expect(beats.map((b) => b.tokenUsage)).toEqual([claudeUsage(WORK)]);
      expect(saved.tokenUsage).toEqual(claudeUsage(WORK));
      expect(sumRows(saved.turnTokenUsage ?? [])).toEqual(claudeUsage(WORK));
      expect(saved.turns).toBe(3);
    });

    it("adds up the executor attempts of a retried run", async () => {
      await saveConfig(henchDir, {
        ...(await loadConfig(henchDir)),
        retry: { maxRetries: 1, baseDelayMs: 1, maxDelayMs: 1 },
      });
      cli.script(
        beating(() => {}, claudeSession(WORK_SESSION, 3, WORK), 1),
        beating(workCommits, claudeSession(WORK_SESSION, 4, RETRY)),
      );

      const { run } = await runLoop({ reviewPass: false });
      const saved = await loadRun(henchDir, run.id);

      expect(saved.retryAttempts).toBe(1);
      expect(beats.map((b) => b.tokenUsage)).toEqual([claudeUsage(WORK), claudeUsage(WORK, RETRY)]);
      expect(saved.tokenUsage).toEqual(claudeUsage(WORK, RETRY));
      expect(sumRows(saved.turnTokenUsage ?? [])).toEqual(claudeUsage(WORK, RETRY));
      expect(saved.turns).toBe(7);
    });
  });

  describe("spend caps", () => {
    const EXECUTOR = "claude-opus-5-6";
    const REVIEWER = "gpt-5.5";
    const price = (model: string, tokenUsage: RunRecord["tokenUsage"]): number =>
      priceRunUsage({ model, tokenUsage }).totalRaw;
    const beforeFix = price(EXECUTOR, claudeUsage(WORK)) +
      price(REVIEWER, { input: 50_021 - 40_009, output: 503, cacheReadInput: 40_009 });
    const afterFix = beforeFix + price(EXECUTOR, claudeUsage(FIX));
    // Above float noise, and below the price of any session.
    const MARGIN = 1e-6;

    const turn = (act: (call: CliInvocation) => unknown, lines: object[]): ScriptedTurn => (call) => {
      act(call);
      return { lines };
    };

    // Before the outer teardown, and after a failed test too.
    afterEach(() => {
      vi.useRealTimers();
    });

    interface FirstSessions { work: Counts; review: Parameters<typeof codexSession>; fix: Counts }

    /** Executor, review, fix, second review: as many of them as the caps let start. */
    async function runCapped(
      caps: Partial<HenchConfig>,
      { work, review, fix }: FirstSessions = { work: WORK, review: [50_021, 40_009, 503], fix: FIX },
    ) {
      writeFileSync(join(projectDir, ".n-dx.json"), JSON.stringify({
        llm: { vendor: "claude", claude: { model: EXECUTOR }, codex: { reviewModel: REVIEWER } },
      }));
      await saveConfig(henchDir, { ...(await loadConfig(henchDir)), ...caps });
      cli.script(
        turn(workCommits, claudeSession(WORK_SESSION, 3, work)),
        turn(reviewerReports([MUST_FIX]), codexSession(...review)),
        turn(commitsFix, claudeSession("sess-fix-pair", 5, fix)),
        turn(reviewerReports([]), codexSession(70_001, 60_013, 701)),
      );
      const { run } = await runLoop({ model: EXECUTOR });
      expect(run.model).toBe(EXECUTOR);
      return { run, sessions: cli.invocations.length };
    }

    it("uses an executor and a reviewer with different known prices", () => {
      const tokenUsage = { input: 1_000, output: 1_000 };
      expect(priceRunUsage({ model: EXECUTOR, tokenUsage }).known).toBe(true);
      expect(priceRunUsage({ model: REVIEWER, tokenUsage }).known).toBe(true);
      expect(price(EXECUTOR, tokenUsage)).not.toBe(price(REVIEWER, tokenUsage));
    });

    it("does not start the fix when the cap is just below the executor plus the first review", async () => {
      const { run, sessions } = await runCapped({ maxCostUsdPerRun: beforeFix - MARGIN });

      expect(sessions).toBe(2);
      expect(run.status).toBe("failed");
      expect(run.reviewRounds).toMatchObject([{ verdict: "executor-failed" }]);
    });

    it("starts the fix just above that, but not the second review once the fix passes the cap", async () => {
      const { run, sessions } = await runCapped({ maxCostUsdPerRun: beforeFix + MARGIN });

      expect(sessions).toBe(3);
      expect(run.status).toBe("failed");
      expect(run.reviewRounds).toMatchObject([{ verdict: "reviewer-failed" }]);
      expect(run.review).toMatchObject({
        failed: "spawn-failed",
        detail: expect.stringContaining("hench.maxCostUsdPerRun"),
      });
    });

    it("does not start the second review when the cap is just below all three sessions", async () => {
      const { sessions } = await runCapped({ maxCostUsdPerRun: afterFix - MARGIN });

      expect(sessions).toBe(3);
    });

    it("starts the second review when the cap is just above all three sessions", async () => {
      const { run, sessions } = await runCapped({ maxCostUsdPerRun: afterFix + MARGIN });

      expect(sessions).toBe(4);
      expect(run.status).toBe("completed");
      // The reviews' share only: the fix is the run's own work.
      expect(run.reviewSpend).toEqual({
        turns: 2,
        input: 50_021 - 40_009 + (70_001 - 60_013),
        output: 503 + 701,
        cacheCreationInput: 0,
        cacheReadInput: 40_009 + 60_013,
      });
    });

    it.each([["below", -MARGIN, 3], ["above", MARGIN, 4]])(
      "counts the fix against the daily cap (cap just %s the day's spend)",
      async (_side, margin, expected) => {
        // Held at noon: past a real midnight, the earlier run would leave the day's spend.
        vi.useFakeTimers({ toFake: ["Date"] });
        vi.setSystemTime(new Date().setHours(12, 0, 0, 0));
        const earlier: RunRecord = {
          id: "earlier-run",
          taskId: "other",
          taskTitle: "Other",
          startedAt: new Date().toISOString(),
          status: "completed",
          turns: 1,
          tokenUsage: { input: 100_003, output: 0 },
          toolCalls: [],
          model: EXECUTOR,
        };
        await saveRun(henchDir, earlier);
        const daySpend = price(EXECUTOR, earlier.tokenUsage) + afterFix;

        const { run, sessions } = await runCapped({ maxCostUsdPerDay: daySpend + margin });

        expect(sessions).toBe(expected);
        expect(run.status).toBe(expected === 4 ? "completed" : "failed");
      },
    );

    it.each(["maxCostUsdPerRun", "maxCostUsdPerDay"] as const)(
      "does not start the second review when the three sessions cost exactly %s",
      async (cap) => {
        const CAP_USD = 0.5;
        // $0.06, $0.21 and $0.23.
        const exact: FirstSessions = {
          work: [14_000, 200, 0, 0],
          review: [38_400, 0, 600],
          fix: [56_500, 200, 0, 0],
        };
        // Added as the loop adds them: the charged sessions first, then the executor's attempts.
        const charged = price(REVIEWER, { input: 38_400, output: 600 }) + price(EXECUTOR, claudeUsage(exact.fix));
        const spent = price(EXECUTOR, claudeUsage(exact.work)) + charged;
        expect(spent, "prices changed: pick counts whose sum falls just below the cap").toBeLessThan(CAP_USD);
        expect(spent, "prices changed: pick counts that cost exactly the cap").toBeCloseTo(CAP_USD, 12);

        const { run, sessions } = await runCapped({ [cap]: CAP_USD }, exact);

        expect(sessions).toBe(3);
        expect(run.status).toBe("failed");
        expect(run.review).toMatchObject({
          failed: "spawn-failed",
          detail: expect.stringContaining(`hench.${cap}`),
        });
      },
    );
  });

  it("preserves a rejected reviewer pin and reports the authentication choice", async () => {
    writeFileSync(join(projectDir, ".n-dx.json"), JSON.stringify({
      llm: { vendor: "claude", codex: { reviewModel: "gpt-5.4" } },
    }));
    cli.script(workCommits, () => ({ code: 1, lines: [{ type: "error",
      message: "The 'gpt-5.4' model is not supported when using Codex with a ChatGPT account." }] }));
    const { run } = await runLoop();
    expect(cli.invocations).toHaveLength(2);
    expect(cli.invocations[1].args).toContain("gpt-5.4");
    expect(run.status).toBe("failed");
    expect(run.review).toMatchObject({ failed: "spawn-failed",
      detail: expect.stringContaining("explicitly update the originating model pin") });
  });

  it("skips the review with a warning when the reviewer CLI is missing, under --review-optional", async () => {
    missingReviewerCli = true;
    cli.script(workCommits);

    const { run } = await runLoop({ reviewOptional: true });

    expect(run.status).toBe("completed");
    expect(run.review).toMatchObject({ failed: "spawn-failed" });
    expect(run.review && "detail" in run.review ? run.review.detail : "").toMatch(/codex reviewer/);
    expect(printed.join("\n")).toContain("Adversarial review did not complete (spawn-failed)");
  });
});
