/**
 * A project that is a folder of a larger repository: a finished task reaches
 * its commit, and the commands a refusal prints act on the files they name
 * when run in the project folder. Git reports paths from the repository root
 * whatever folder it runs in, and reads a plain pathspec from that folder.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { collectPairReviewScope } from "../../src/agent/analysis/review.js";
import { commitFailForward } from "../../src/agent/lifecycle/fail-forward.js";
import { captureBaselineDirty, captureStartingHead, finalizeRun } from "../../src/agent/lifecycle/shared.js";
import {
  deletedAmong,
  findUncommittedWork,
  formatRecordCommitPending,
  formatUncommittedWorkRefusal,
  prepareRecoveryPathspecs,
} from "../../src/agent/lifecycle/uncommitted-work-gate.js";
import { DEFAULT_HENCH_CONFIG } from "../../src/schema/index.js";
import type { RunRecord } from "../../src/schema/index.js";
import { loadConfig } from "../../src/store/config.js";
import { BOOKKEEPING_PATHS } from "../../src/store/paths.js";
import { cleanupProjectDir, commitGitFixtureBaseline, initGitFixtureRepo, RM_RETRY } from "../helpers/index.js";
import { createScriptedClaudeCli, initLine, resultLine, setupScriptedProject } from "../helpers/scripted-claude-cli.js";

const PROJECT = "apps/example";

describe("a project in a folder of a larger repository", () => {
  let repo: string;
  let project: string;
  const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, encoding: "utf-8" });
  const put = (path: string, text: string) => {
    mkdirSync(dirname(join(repo, path)), { recursive: true });
    writeFileSync(join(repo, path), text, "utf-8");
  };
  const headFiles = () => git("show", "--name-only", "--no-renames", "--format=", "HEAD").split("\n").filter(Boolean).sort();
  const dirty = () =>
    git("status", "--porcelain", "--untracked-files=all").split("\n").filter((l) => l && !/\.hench|\.gitignore/.test(l));

  beforeEach(async () => {
    repo = realpathSync.native(mkdtempSync(join(tmpdir(), "hench-nested-commit-")));
    project = join(repo, PROJECT);
    await initGitFixtureRepo(repo);
    put(`${PROJECT}/src/a.ts`, "a\n");
    put(`${PROJECT}/src/old.ts`, "old\n");
    put("shared/lib.ts", "lib\n");
    // The same path from the repository root: a command read there would take this one.
    put("src/a.ts", "the repository's own\n");
    git("add", "-A");
    git("commit", "-qm", "base");
    vi.spyOn(console, "log").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(repo, { recursive: true, force: true, ...RM_RETRY });
  });

  /** Finalize a completed run with `autoCommit` off, after `work` changed the tree. */
  async function finish(work: () => void, over: Partial<RunRecord> = {}): Promise<RunRecord> {
    const baselineDirty = await captureBaselineDirty(project);
    const startingHead = captureStartingHead(project);
    work();
    const run: RunRecord = {
      id: "nested-run", taskId: "task-1", taskTitle: "Nested", status: "completed",
      startedAt: new Date().toISOString(), turns: 1, tokenUsage: { input: 1, output: 1 },
      turnTokenUsage: [], toolCalls: [], model: "test-model", startHead: startingHead,
      branch: git("rev-parse", "--abbrev-ref", "HEAD").trim(), ...over,
    };
    await finalizeRun({
      run, projectDir: project, henchDir: join(project, ".hench"),
      config: { ...DEFAULT_HENCH_CONFIG(), autoCommit: false },
      autonomous: true, yes: true, autoCommit: false, skipFullTestGate: true, baselineDirty, startingHead,
    });
    return run;
  }

  const fixOf = (...changedFiles: string[]): Pick<RunRecord, "quickReview"> => ({
    quickReview: {
      model: "m", reviews: 1, usable: 1, findings: [],
      fix: { vendor: "claude", model: "m", findings: [], changedFiles },
    },
  });

  it("commits a file the agent forgot to stage", async () => {
    const run = await finish(() => {
      put(`${PROJECT}/src/a.ts`, "changed\n");
      git("add", `${PROJECT}/src/a.ts`);
      put(`${PROJECT}/src/forgotten.ts`, "new\n");
      put(`${PROJECT}/.hench-commit-msg.txt`, "feat: both\n");
    });
    expect([run.status, run.error]).toEqual(["completed", undefined]);
    expect(headFiles()).toEqual([`${PROJECT}/src/a.ts`, `${PROJECT}/src/forgotten.ts`]);
    expect(dirty()).toEqual([]);
  });

  it("commits a quick review fix to a file beside the project with the task's work", async () => {
    const run = await finish(() => {
      put(`${PROJECT}/src/a.ts`, "changed\n");
      git("add", `${PROJECT}/src/a.ts`);
      put("shared/lib.ts", "fixed\n");
      put(`${PROJECT}/.hench-commit-msg.txt`, "feat: both\n");
    }, fixOf("shared/lib.ts"));
    expect([run.status, run.error]).toEqual(["completed", undefined]);
    expect(headFiles()).toEqual([`${PROJECT}/src/a.ts`, "shared/lib.ts"]);
    expect(dirty()).toEqual([]);
  });

  it("commits a quick review fix beside the project on its own when the agent had committed", async () => {
    const run = await finish(() => {
      put(`${PROJECT}/src/a.ts`, "changed\n");
      git("commit", "-qam", "feat: mine");
      put("shared/lib.ts", "fixed\n");
    }, fixOf("shared/lib.ts"));
    expect([run.status, run.error]).toEqual(["completed", undefined]);
    expect(headFiles()).toEqual(["shared/lib.ts"]);
    expect(run.quickReview!.fix!.commit).toBe(git("rev-parse", "HEAD").trim());
  });

  it("fail-forward commits leftover work, and puts the index back when it cannot", async () => {
    put(`${PROJECT}/src/a.ts`, "left\n");
    put("shared/new.ts", "left\n");
    const result = await commitFailForward(project, [`${PROJECT}/src/a.ts`, "shared/new.ts"], "loop-leftover");
    expect(result).toMatchObject({ committed: true, skipped: [] });
    expect(headFiles()).toEqual([`${PROJECT}/src/a.ts`, "shared/new.ts"]);

    put(`${PROJECT}/src/a.ts`, "again\n");
    // Without an identity git refuses the commit, after the file was staged.
    git("config", "user.useConfigOnly", "true");
    git("config", "user.email", "");
    git("config", "user.name", "");
    vi.stubEnv("GIT_AUTHOR_NAME", "");
    vi.stubEnv("GIT_COMMITTER_NAME", "");
    try {
      expect((await commitFailForward(project, [`${PROJECT}/src/a.ts`], "loop-leftover")).committed).toBe(false);
    } finally {
      vi.unstubAllEnvs();
    }
    expect(dirty()).toEqual([` M ${PROJECT}/src/a.ts`]);
  });

  /** Run the printed git lines in the project folder, without a shell: `-m "…"` is the only quoting in them. */
  function runPrinted(message: string, pick: (line: string) => boolean = () => true): string[] {
    const lines = message.split("\n").map((l) => l.trim()).filter((l) => l.startsWith("git ") && pick(l));
    for (const line of lines) {
      const args = [...line.matchAll(/"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2]!).slice(1);
      if (args[0] === "commit" && !args.includes("-m")) args.splice(1, 0, "-m", "landed");
      execFileSync("git", args, { cwd: project, encoding: "utf-8", stdio: "pipe" });
    }
    return lines;
  }
  const notStash = (line: string) => !line.startsWith("git stash");

  const LEFT = [`${PROJECT}/src/a.ts`, `${PROJECT}/src/new.ts`, `${PROJECT}/src/old.ts`, "shared/lib.ts"];
  for (const spaced of [false, true]) {
    const extra = spaced ? [`${PROJECT}/src/two words.ts`, "shared/two words.ts"] : [];
    const names = [...LEFT, ...extra].sort();
    const leave = () => {
      for (const path of names) put(path, "task work\n");
      rmSync(join(repo, PROJECT, "src", "old.ts"));
    };

    it(`a refusal's commands land the files it names${spaced ? ", through a pathspec file" : ""}`, async () => {
      // The agent wrote no message, so no commit follows and the run is refused.
      const run = await finish(leave);
      expect(run.status).toBe("failed");
      const error = run.error!;
      for (const path of names) expect(error).toContain(`\n  ${path}\n`);
      expect(error).toContain(`Run these commands in the project folder, ${PROJECT}/\n`);

      // `old.ts` is the only deleted file; the others were once taken for deleted too.
      // Git refuses `rm --pathspec-from-file` in a subfolder, so that form uses `add -u`.
      expect(error).toContain(spaced
        ? "  git add -u --pathspec-from-file=.hench/recovery/pathspec-rm.txt\n"
        : "  git rm --cached -- src/old.ts\n");
      // finalizeRun staged the deletion already; unstaged, as on a run without a baseline, every line applies.
      git("reset", "-q");

      put("src/a.ts", "not the task's\n");
      expect(runPrinted(error, notStash)).toHaveLength(3);
      expect(headFiles()).toEqual(names);
      expect(dirty()).toEqual([" M src/a.ts"]);
    });

    it(`the stash command sets aside the files it names${spaced ? ", through a pathspec file" : ""}`, async () => {
      for (const path of names) put(path, "before\n");
      git("add", "-A");
      git("commit", "-qm", "tracked");
      for (const path of names) put(path, "task work\n");
      put("src/a.ts", "not the task's\n");
      const files = await prepareRecoveryPathspecs(project, names);
      runPrinted(formatUncommittedWorkRefusal(names, new Set(), files), (l) => !notStash(l));
      expect(dirty()).toEqual([" M src/a.ts"]);
      expect(git("stash", "show", "--name-only", "stash@{0}").split("\n").filter(Boolean).sort()).toEqual(names);
    });

    it(`a rename is committed with both its paths${spaced ? ", through a pathspec file" : ""}`, async () => {
      const target = spaced ? "shared/moved here.ts" : "shared/moved.ts";
      git("mv", `${PROJECT}/src/old.ts`, target);
      put(`${PROJECT}/src/a.ts`, "task work\n");
      const left = await findUncommittedWork({ projectDir: project });
      const deleted = await deletedAmong(project, left.paths);
      const files = await prepareRecoveryPathspecs(project, left.paths, deleted, left.renames);
      const before = git("rev-parse", "HEAD").trim();
      runPrinted(formatUncommittedWorkRefusal(left.paths, deleted, files), notStash);
      expect(dirty()).toEqual([]);
      expect(headFiles()).toEqual([`${PROJECT}/src/old.ts`, target].sort());
      expect(git("diff", "--name-only", "--no-renames", before, "HEAD").split("\n").filter(Boolean).sort())
        .toEqual([`${PROJECT}/src/a.ts`, `${PROJECT}/src/old.ts`, target].sort());
    });
  }

  it("the commands for a pending record land it", async () => {
    const record = `${PROJECT}/.rex/tree-meta.json`;
    put(record, "{}\n");
    const message = formatRecordCommitPending([record], "task-1", "boom", await prepareRecoveryPathspecs(project, [record]));
    expect(message).toContain("git add -- .rex/tree-meta.json");
    runPrinted(message);
    expect(headFiles()).toEqual([record]);
  });

  it("does not tell a project at the repository root which folder to use", async () => {
    const files = await prepareRecoveryPathspecs(repo, ["shared/lib.ts"]);
    expect(files).toBeUndefined();
    expect(formatUncommittedWorkRefusal(["shared/lib.ts"], new Set(), files)).not.toContain("project folder");
  });

  it("withholds the commands, and the folder, when a listed directory holds a rename's endpoint", async () => {
    mkdirSync(join(repo, "other"));
    renameSync(join(project, "src", "old.ts"), join(repo, "other", "old.ts"));
    git("add", "-A");
    const files = await prepareRecoveryPathspecs(project, [`${PROJECT}/src/`]);
    const message = formatUncommittedWorkRefusal([`${PROJECT}/src/`], new Set(), files);
    expect(message).toContain("Automatic recovery commands are unavailable");
    expect(message).not.toContain("Run these commands");
  });
});

describe("hench's own review report in a nested project whose .gitignore does not name it", () => {
  let repo: string;
  const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, encoding: "utf-8", stdio: ["ignore", "pipe", "ignore"] });
  const put = (path: string, text: string) => {
    mkdirSync(dirname(join(repo, path)), { recursive: true });
    writeFileSync(join(repo, path), text, "utf-8");
  };

  beforeEach(() => {
    repo = realpathSync.native(mkdtempSync(join(tmpdir(), "hench-nested-report-")));
    for (const method of ["log", "error", "warn"] as const) vi.spyOn(console, method).mockImplementation(() => {});
  });

  afterEach(() => {
    vi.doUnmock("node:child_process");
    vi.restoreAllMocks();
    rmSync(repo, { recursive: true, force: true, ...RM_RETRY });
  });

  it("is not in what a pair reviewer is shown", async () => {
    put("app/src/a.ts", "a\n");
    commitGitFixtureBaseline(repo);
    put("app/src/new.ts", "new\n");
    put("app/.hench/reviews/run.json", "{}\n");

    const { changedFiles } = await collectPairReviewScope(join(repo, "app"), undefined, BOOKKEEPING_PATHS);

    expect(changedFiles).toEqual(["app/src/new.ts"]);
  });

  it("is neither a repair of the review pass nor committed with one", async () => {
    const scripted = await setupScriptedProject("hench-nested-scripted-");
    const project = join(repo, "app");
    cpSync(scripted.projectDir, project, { recursive: true, filter: (path) => basename(path) !== ".git" });
    await cleanupProjectDir(scripted.projectDir);
    put("app/old.ts", "old\n");
    commitGitFixtureBaseline(repo);

    vi.resetModules();
    const actual = await vi.importActual<typeof import("node:child_process")>("node:child_process");
    const cli = createScriptedClaudeCli(actual.spawn);
    vi.doMock("node:child_process", () => ({ ...actual, spawn: cli.spawn }));
    let report = "";
    cli.script(() => {
      put("app/feature.ts", "export const feature = 1;\n");
      git("add", "app/feature.ts");
      git("commit", "-qm", "feat: the feature");
      return { lines: [initLine("work"), resultLine("work", "Committed.")] };
    }, (call) => {
      report = /(\S+[\\/]\.hench[\\/]reviews[\\/][\w-]+\.json)/.exec(call.stdin)![1]!;
      mkdirSync(dirname(report), { recursive: true });
      writeFileSync(report, JSON.stringify({ taskId: "task-1", fixesApplied: true, summary: "s", findings: [] }), "utf-8");
      put("app/old.ts", "repaired\n");
      return { lines: [initLine("work"), resultLine("work", "Report written.")] };
    });
    const { createStore } = await import("@n-dx/rex/dist/store/index.js");
    const { cliLoop } = await import("../../src/agent/lifecycle/cli-loop.js");
    const henchDir = join(project, ".hench");
    const { run } = await cliLoop({
      config: await loadConfig(henchDir), store: createStore("file", join(project, ".rex")),
      projectDir: project, henchDir, taskId: "task-1", autonomous: true, yes: true, reviewPass: true,
    });

    expect([run.status, run.error]).toEqual(["completed", undefined]);
    expect(run.review!.repairedFiles).toEqual(["app/old.ts"]);
    expect(git("show", "HEAD:app/old.ts")).toBe("repaired\n");
    expect(existsSync(report)).toBe(true);
    expect(git("log", "--all", "--format=%H", "--", "app/.hench/reviews")).toBe("");
  });
});
