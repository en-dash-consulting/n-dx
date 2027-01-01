import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

/**
 * The quick reviewers' two contacts with the outside world, against real
 * processes: the diff they are shown (a real git repository) and the call one
 * of them makes (a fake `claude` binary that records what it was given).
 */

import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { lstat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  QUICK_REVIEW_PROMPT,
  buildQuickReviewMessage,
  collectQuickReviewDiff,
  readQuickReviewBaseline,
  untrackedFileDiff,
  writeQuickReviewReply,
} from "../../src/agent/analysis/quick-review.js";
import { chargeQuickReviewToRun } from "../../src/agent/lifecycle/cli-loop.js";
import { runQuickReviewStep } from "../../src/agent/lifecycle/quick-review-step.js";
import { createQuickReviewer, QUICK_REVIEW_CLAUDE_FLAGS } from "../../src/agent/lifecycle/quick-reviewer-call.js";
import { defaultRegistry } from "../../src/prd/llm-gateway.js";
import type { RunRecord } from "../../src/schema/index.js";
import { BOOKKEEPING_PATHS } from "../../src/store/paths.js";
import { writeFakeCli } from "../../../llm-client/tests/helpers/fake-cli.js";
import { untilStarted } from "../helpers/until-started.js";

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf-8" });
}

describe("collectQuickReviewDiff", () => {
  let repo: string;

  beforeEach(() => {
    repo = mkdtempSync(join(tmpdir(), "hench-quick-diff-"));
    git(repo, "init", "-q");
    git(repo, "config", "user.email", "t@example.com");
    git(repo, "config", "user.name", "T");
    git(repo, "config", "commit.gpgsign", "false");
    writeFileSync(join(repo, "a.ts"), "export const a = 1;\n");
    writeFileSync(join(repo, "operator-notes.txt"), "mine\n");
    git(repo, "add", "a.ts");
    git(repo, "commit", "-q", "-m", "base");
  });

  afterEach(() => rmSync(repo, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

  it("shows a new uncommitted file with its contents, and names test files only", async () => {
    const base = git(repo, "rev-parse", "HEAD").trim();
    writeFileSync(join(repo, "a.ts"), "export const a = 2;\n");
    writeFileSync(join(repo, "b.ts"), "export const b = 'new';\n");
    mkdirSync(join(repo, "tests"));
    writeFileSync(join(repo, "tests", "b.test.ts"), "TEST BODY\n");
    mkdirSync(join(repo, ".hench"));
    writeFileSync(join(repo, ".hench", "state.json"), "{}\n");

    const scope = await collectQuickReviewDiff(repo, base, {
      bookkeepingPaths: BOOKKEEPING_PATHS,
      baselineUntracked: ["operator-notes.txt"],
    });

    expect(scope.files).toEqual(["a.ts", "b.ts"]);
    expect(scope.diff).toContain("+export const a = 2;");
    expect(scope.diff).toContain("+++ b/b.ts");
    expect(scope.diff).toContain("+export const b = 'new';");
    expect(scope.testFiles).toEqual(["tests/b.test.ts"]);
    expect(scope.diff).not.toContain("TEST BODY");
    // The operator's own untracked file and hench's state are not the change.
    expect(scope.diff).not.toContain("operator-notes");
    expect(scope.diff).not.toContain(".hench");
  });

  it("cuts an over-long diff between files and names the ones left out", async () => {
    const base = git(repo, "rev-parse", "HEAD").trim();
    writeFileSync(join(repo, "big.ts"), `${"x".repeat(500)}\n`);
    writeFileSync(join(repo, "small.ts"), "export const s = 1;\n");

    const scope = await collectQuickReviewDiff(repo, base, {
      bookkeepingPaths: BOOKKEEPING_PATHS,
      baselineUntracked: ["operator-notes.txt"],
      limit: 300,
    });

    expect(scope.omittedFiles).toEqual(["big.ts"]);
    expect(scope.files).toEqual(["small.ts"]);
    expect(scope.diff).not.toContain("xxxx");
  });

  /** A tracked change, a rename and a new file, collected with whatever config the repository has. */
  async function collectStandardChange(): Promise<Awaited<ReturnType<typeof collectQuickReviewDiff>>> {
    writeFileSync(join(repo, "old.ts"), "export const old = 1;\nexport const keep = 2;\nexport const more = 3;\n");
    git(repo, "add", "old.ts");
    git(repo, "commit", "-q", "-m", "old");
    const base = git(repo, "rev-parse", "HEAD").trim();
    writeFileSync(join(repo, "a.ts"), "export const a = 2;\n");
    git(repo, "mv", "old.ts", "new.ts");
    writeFileSync(join(repo, "b.ts"), "export const b = 'new';\n");
    return collectQuickReviewDiff(repo, base, { bookkeepingPaths: BOOKKEEPING_PATHS, baselineUntracked: ["operator-notes.txt"] });
  }

  it.each([
    ["color.ui=always", [["color.ui", "always"]]],
    ["color.diff=always", [["color.diff", "always"]]],
    ["diff.external", [["diff.external", "false"]]],
    ["diff.noprefix", [["diff.noprefix", "true"]]],
    ["diff.mnemonicPrefix", [["diff.mnemonicPrefix", "true"]]],
    ["diff.relative and diff.submodule=log", [["diff.relative", "true"], ["diff.submodule", "log"]]],
  ])("shows the same diff and names with %s set", async (_label, settings) => {
    const plain = await collectStandardChange();
    git(repo, "reset", "-q", "--hard");
    rmSync(join(repo, "b.ts"));
    git(repo, "reset", "-q", "--hard", "HEAD~1");
    for (const [key, value] of settings) git(repo, "config", key!, value!);

    const configured = await collectStandardChange();
    expect(plain.files).toEqual(["a.ts", "b.ts", "new.ts"]);
    expect(configured).toEqual(plain);
    expect(configured.diff).not.toContain("\u001b[");
    expect(configured.diff).toContain("+++ b/a.ts");
  });

  it("names a changed test file with a space without showing it, and a name with a quote as it is", async () => {
    writeFileSync(join(repo, "my spec.test.ts"), "TEST BODY\n");
    writeFileSync(join(repo, 'say "hi".ts'), "export const hi = 1;\n");
    git(repo, "add", "my spec.test.ts", 'say "hi".ts');
    git(repo, "commit", "-q", "-m", "names");
    const base = git(repo, "rev-parse", "HEAD").trim();
    writeFileSync(join(repo, "my spec.test.ts"), "TEST BODY 2\n");
    writeFileSync(join(repo, 'say "hi".ts'), "export const hi = 2;\n");

    const scope = await collectQuickReviewDiff(repo, base, {
      bookkeepingPaths: BOOKKEEPING_PATHS,
      baselineUntracked: ["operator-notes.txt"],
    });

    expect(scope.testFiles).toEqual(["my spec.test.ts"]);
    expect(scope.diff).not.toContain("TEST BODY");
    expect(scope.files).toEqual(['say "hi".ts']);
    expect(scope.diff).toContain("+export const hi = 2;");
    expect(scope.unreadFiles).toBeUndefined();
  });

  it("in a project in a subfolder, shows a new file with its contents and leaves only that project's hench and rex files out", async () => {
    const project = join(repo, "app");
    mkdirSync(join(project, ".hench"), { recursive: true });
    mkdirSync(join(project, ".rex"), { recursive: true });
    writeFileSync(join(project, "main.ts"), "export const main = 1;\n");
    git(repo, "add", "app/main.ts");
    git(repo, "commit", "-q", "-m", "app");
    const base = git(repo, "rev-parse", "HEAD").trim();
    writeFileSync(join(project, "main.ts"), "export const main = 2;\n");
    writeFileSync(join(project, "added.ts"), "export const added = 'shown';\n");
    writeFileSync(join(project, ".hench", "state.json"), "{}\n");
    writeFileSync(join(project, ".rex", "execution-log.jsonl"), "{}\n");
    mkdirSync(join(repo, "other", ".hench"), { recursive: true });
    writeFileSync(join(repo, "other", ".hench", "state.json"), "{}\n");

    const scope = await collectQuickReviewDiff(project, base, {
      bookkeepingPaths: BOOKKEEPING_PATHS,
      baselineUntracked: ["operator-notes.txt"],
    });

    expect(scope.files).toEqual(["app/added.ts", "app/main.ts", "other/.hench/state.json"]);
    expect(scope.diff).toContain("+export const added = 'shown';");
    expect(scope.diff).toContain("+export const main = 2;");
    expect(scope.diff).not.toContain("app/.hench");
    expect(scope.diff).not.toContain("app/.rex");
  });

  describe.each([["nested in its repository", "app"], ["at the repository root", ""]])("a project %s", (_label, folder) => {
    it.each([["committed by the run", true], ["left uncommitted", false]])(
      "shows the run's changes anywhere in the repository, and only names or leaves out what was there before, %s",
      async (_when, committed) => {
        const project = join(repo, folder);
        for (const dir of ["app", "shared"]) mkdirSync(join(repo, dir));
        writeFileSync(join(repo, "shared", ".gitignore"), "*.log\n");
        writeFileSync(join(repo, "app", "main.ts"), "export const main = 1;\n");
        writeFileSync(join(repo, "shared", "lib.ts"), "export const lib = 1;\n");
        writeFileSync(join(repo, "shared", "mine.ts"), "export const mine = 1;\n");
        git(repo, "add", "app", "shared");
        git(repo, "commit", "-q", "-m", "layout");
        const base = git(repo, "rev-parse", "HEAD").trim();
        writeFileSync(join(repo, "shared", "mine.ts"), "PRIVATE edit\n");
        writeFileSync(join(repo, "shared", "notes.txt"), "PRIVATE notes\n");
        writeFileSync(join(repo, "shared", "local.log"), "PRIVATE log\n");
        const read = await readQuickReviewBaseline(project);
        if ("unavailable" in read) throw new Error(read.unavailable);

        writeFileSync(join(repo, "app", "main.ts"), "export const main = 2;\n");
        writeFileSync(join(repo, "shared", "lib.ts"), "export const lib = 2;\n");
        writeFileSync(join(repo, "shared", "new.ts"), "export const fresh = 1;\n");
        // Without its rule, git lists the ignored file as new.
        writeFileSync(join(repo, "shared", ".gitignore"), "# nothing\n");
        if (committed) {
          git(repo, "add", "app", "shared/lib.ts", "shared/new.ts", "shared/.gitignore");
          git(repo, "commit", "-q", "-m", "the run");
        }

        const scope = await collectQuickReviewDiff(project, base, { bookkeepingPaths: BOOKKEEPING_PATHS, ...read.baseline });
        const message = buildQuickReviewMessage({ taskTitle: "T", taskBrief: "b", base, scope });

        expect(scope.files).toEqual(["app/main.ts", "shared/.gitignore", "shared/lib.ts", "shared/new.ts"]);
        expect(message).toContain("+export const lib = 2;");
        expect(message).toContain("+export const fresh = 1;");
        expect(scope.preRunFiles).toEqual(["shared/mine.ts"]);
        expect(scope.unignored).toEqual(["shared/local.log"]);
        expect(message).not.toMatch(/PRIVATE|notes\.txt/);
      });
  });
});

describe("what the reviewers must not see", () => {
  let dir: string;
  let repo: string;
  let base: string;
  const PRIVATE = "PRIVATE CONTENTS";

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "hench-quick-private-"));
    repo = join(dir, "repo");
    mkdirSync(repo);
    git(repo, "init", "-q");
    git(repo, "config", "user.email", "t@example.com");
    git(repo, "config", "user.name", "T");
    git(repo, "config", "commit.gpgsign", "false");
    writeFileSync(join(repo, ".gitignore"), "local.log\n");
    for (const name of ["staged.ts", "unstaged.ts", "task.ts", "old.ts"]) {
      writeFileSync(join(repo, name), `export const file = "${name}";\nexport const second = 2;\nexport const third = 3;\n`);
    }
    git(repo, "add", ".");
    git(repo, "commit", "-q", "-m", "base");
    base = git(repo, "rev-parse", "HEAD").trim();
  });

  afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

  /** Snapshot what is dirty now, as cli-loop does before the agent starts. */
  const snapshot = async () => {
    const read = await readQuickReviewBaseline(repo);
    if ("unavailable" in read) throw new Error(read.unavailable);
    return read.baseline;
  };

  async function collect(baseline: Partial<Awaited<ReturnType<typeof snapshot>>> = {}) {
    const scope = await collectQuickReviewDiff(repo, base, { bookkeepingPaths: BOOKKEEPING_PATHS, ...baseline });
    return { scope, message: buildQuickReviewMessage({ taskTitle: "T", taskBrief: "b", base, scope }) };
  }

  // Creating a symlink on Windows needs a privilege CI accounts may lack.
  it.skipIf(process.platform === "win32")("shows a new symlink as its own text, never its target's contents", async () => {
    writeFileSync(join(repo, "local.log"), PRIVATE);
    writeFileSync(join(dir, "outside.txt"), PRIVATE);
    mkdirSync(join(dir, "folder"));
    writeFileSync(join(dir, "folder", "inner.txt"), PRIVATE);
    symlinkSync("local.log", join(repo, "to-ignored"));
    symlinkSync("../outside.txt", join(repo, "to-outside"));
    symlinkSync("../folder", join(repo, "to-folder"));
    symlinkSync("nowhere", join(repo, "to-nothing"));

    const { scope, message } = await collect();

    expect(message).not.toContain(PRIVATE);
    expect(scope.files).toEqual(["to-folder", "to-ignored", "to-nothing", "to-outside"]);
    expect(scope.diff).toContain([
      "diff --git a/to-ignored b/to-ignored",
      "new file mode 120000 (symbolic link, not committed yet)",
      "--- /dev/null",
      "+++ b/to-ignored",
      "@@ -0,0 +1 @@",
      "+local.log",
      "\\ No newline at end of file",
      "",
    ].join("\n"));
    for (const target of ["../outside.txt", "../folder", "nowhere"]) expect(scope.diff).toContain(`\n+${target}\n`);
  });

  it.skipIf(process.platform === "win32")("does not follow a link, or wait on a pipe, put in a file's place after the check", async () => {
    writeFileSync(join(dir, "outside.txt"), PRIVATE);
    symlinkSync("../outside.txt", join(repo, "swapped"));
    execFileSync("mkfifo", [join(repo, "pipe")]);
    const looksRegular = () => lstat(join(repo, "task.ts"));

    await expect(untrackedFileDiff(join(repo, "swapped"), "swapped", 1000, looksRegular)).rejects.toThrow(/ELOOP/);
    expect(await untrackedFileDiff(join(repo, "pipe"), "pipe", 1000, looksRegular)).toMatch(/new special file .*contents left out/);
  });

  it.skipIf(process.platform === "win32")("names a pipe without opening it", async () => {
    execFileSync("mkfifo", [join(repo, "pipe")]);
    expect(await untrackedFileDiff(join(repo, "pipe"), "pipe", 1000)).toMatch(/new special file .*contents left out/);
    // Git does not list one, so it holds nothing up either.
    expect((await collect()).scope.files).toEqual([]);
  });

  // Root reads everything, and Windows has no such permissions.
  const cannotBlockReads = process.platform === "win32" || process.getuid?.() === 0;

  it.skipIf(cannotBlockReads)("collects nothing when a new file cannot be read", async () => {
    writeFileSync(join(repo, "task.ts"), "export const task = 'done';\n");
    writeFileSync(join(repo, "locked.ts"), "export const locked = 1;\n", { mode: 0o000 });

    await expect(collect()).rejects.toThrow(/EACCES.*locked\.ts/);
  });

  it.skipIf(cannotBlockReads)("collects nothing when it cannot tell whether a file from before the run is still there", async () => {
    mkdirSync(join(repo, "folder"));
    writeFileSync(join(repo, "folder", "notes.txt"), PRIVATE);
    const baseline = await snapshot();
    renameSync(join(repo, "folder", "notes.txt"), join(repo, "moved.txt"));
    chmodSync(join(repo, "folder"), 0o000);
    try {
      await expect(collect(baseline)).rejects.toThrow(/EACCES/);
    } finally {
      chmodSync(join(repo, "folder"), 0o755);
    }
  });

  it("names a nested repository without reading it", async () => {
    mkdirSync(join(repo, "nested"));
    git(join(repo, "nested"), "init", "-q");
    writeFileSync(join(repo, "nested", "file.txt"), PRIVATE);

    const { scope, message } = await collect();

    expect(scope.files).toEqual(["nested/"]);
    expect(message).toContain("new nested git repository (not committed yet), contents left out");
    expect(message).not.toContain(PRIVATE);
  });

  it("names tracked files edited before the run, staged or not and also when the task edits them, beside the task's own", async () => {
    writeFileSync(join(repo, "staged.ts"), `${PRIVATE} staged\n`);
    git(repo, "add", "staged.ts");
    writeFileSync(join(repo, "unstaged.ts"), `${PRIVATE} unstaged\n`);
    writeFileSync(join(repo, "notes.txt"), PRIVATE);
    writeFileSync(join(repo, "later.txt"), PRIVATE);
    const baseline = await snapshot();

    writeFileSync(join(repo, "unstaged.ts"), `${PRIVATE} unstaged\nthe task's line\n`);
    writeFileSync(join(repo, "task.ts"), "export const task = 'done';\n");
    git(repo, "add", "later.txt");

    const { scope, message } = await collect(baseline);

    expect(scope.files).toEqual(["task.ts"]);
    expect(message).toContain("+export const task = 'done';");
    expect(message).not.toContain(PRIVATE);
    expect(message).not.toContain("the task's line");
    expect(message).not.toContain("notes.txt");
    // Untracked before the run, but git lists it once the task adds it.
    expect(scope.preRunFiles).toEqual(["later.txt", "staged.ts", "unstaged.ts"]);
  });

  it("covers both names of a file renamed before the run, and a file the task moves after it was edited", async () => {
    git(repo, "mv", "old.ts", "new.ts");
    writeFileSync(join(repo, "staged.ts"), `export const file = "staged.ts";\nexport const second = 2;\nexport const third = 3;\n// ${PRIVATE}\n`);
    const baseline = await snapshot();
    expect(baseline.baselineDirty).toEqual(expect.arrayContaining(["old.ts", "new.ts"]));

    writeFileSync(join(repo, "new.ts"), "nothing in common any more\n");
    writeFileSync(join(repo, "old.ts"), "put back by the task\n");
    git(repo, "mv", "staged.ts", "moved.ts");

    const { scope, message } = await collect(baseline);

    expect(scope.files).toEqual([]);
    expect(scope.preRunFiles).toEqual(["moved.ts", "new.ts", "old.ts"]);
    expect(message).not.toMatch(/PRIVATE|nothing in common|put back|export const/);
  });

  it("names a file edited before the run that the task stops tracking", async () => {
    writeFileSync(join(repo, "unstaged.ts"), PRIVATE);
    const baseline = await snapshot();
    git(repo, "rm", "-q", "--cached", "unstaged.ts");

    const { scope, message } = await collect(baseline);

    expect(scope.preRunFiles).toEqual(["unstaged.ts"]);
    expect(message).not.toContain(PRIVATE);
  });

  it.each([["left untracked", false], ["added", true]])(
    "names every new file when the task moves a tracked file edited before the run with a plain mv, %s", async (_label, added) => {
      writeFileSync(join(repo, "unstaged.ts"), `${PRIVATE}\n`);
      const baseline = await snapshot();
      renameSync(join(repo, "unstaged.ts"), join(repo, "moved.ts"));
      writeFileSync(join(repo, "extra.ts"), "export const extra = 1;\n");
      writeFileSync(join(repo, "task.ts"), "export const task = 'done';\n");
      if (added) git(repo, "add", "-A");

      const { scope, message } = await collect(baseline);

      expect(scope.files).toEqual(["task.ts"]);
      expect(scope.preRunFiles).toEqual(["extra.ts", "moved.ts", "unstaged.ts"]);
      expect(message).toContain("may hold changes from before the run");
      expect(message).not.toContain(PRIVATE);
    });

  // A name changed only in case is still found under the old one on macOS and Windows.
  it.each(["moved.txt", "Notes.txt"])("does not show an untracked file from before the run moved to %s", async (name) => {
    writeFileSync(join(repo, "notes.txt"), PRIVATE);
    const baseline = await snapshot();
    renameSync(join(repo, "notes.txt"), join(repo, name));

    const { scope, message } = await collect(baseline);

    expect(scope.files).toEqual([]);
    expect(scope.preRunFiles).toEqual([name]);
    expect(message).not.toContain(PRIVATE);
  });

  it("still shows new files when the missing ones were gone before the run, or are hench's own", async () => {
    rmSync(join(repo, "unstaged.ts"));
    git(repo, "mv", "old.ts", "new.ts");
    mkdirSync(join(repo, ".hench", "locks"), { recursive: true });
    writeFileSync(join(repo, ".hench", "locks", "run.lock"), "1\n");
    writeFileSync(join(repo, "notes.txt"), PRIVATE);
    const baseline = await snapshot();
    expect(baseline.baselineOnDisk).toContain(".hench/locks/run.lock");
    rmSync(join(repo, ".hench"), { recursive: true, maxRetries: 10, retryDelay: 100 });
    writeFileSync(join(repo, "added.ts"), "export const added = 'shown';\n");

    const { scope, message } = await collect(baseline);

    expect(scope.files).toEqual(["added.ts"]);
    expect(message).toContain("+export const added = 'shown';");
    expect(message).not.toContain(PRIVATE);
  });
});

describe("what git ignored before the run", () => {
  let repo: string;

  beforeEach(() => {
    repo = mkdtempSync(join(tmpdir(), "hench-quick-ignored-"));
    git(repo, "init", "-q");
    git(repo, "config", "user.email", "t@example.com");
    git(repo, "config", "user.name", "T");
    git(repo, "config", "commit.gpgsign", "false");
  });

  afterEach(() => rmSync(repo, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

  it("names at most ten entries and counts the rest, a folder and a nested repository once", async () => {
    writeFileSync(join(repo, ".gitignore"), "*.log\nprivate/\nnested/\n");
    git(repo, "add", ".");
    git(repo, "commit", "-q", "-m", "base");
    const base = git(repo, "rev-parse", "HEAD").trim();
    for (let i = 10; i < 20; i++) writeFileSync(join(repo, `${i}.log`), "PRIVATE");
    mkdirSync(join(repo, "private", "deep"), { recursive: true });
    for (const name of ["a.txt", "deep/b.txt"]) writeFileSync(join(repo, "private", name), "PRIVATE");
    mkdirSync(join(repo, "nested"));
    git(join(repo, "nested"), "init", "-q");
    writeFileSync(join(repo, "nested", "c.txt"), "PRIVATE");
    const read = await readQuickReviewBaseline(repo);
    if ("unavailable" in read) throw new Error(read.unavailable);

    writeFileSync(join(repo, ".gitignore"), "");
    writeFileSync(join(repo, "new.ts"), "export const fresh = 1;\n");
    const scope = await collectQuickReviewDiff(repo, base, { bookkeepingPaths: BOOKKEEPING_PATHS, ...read.baseline });

    expect(scope.unignored).toEqual([
      ...Array.from({ length: 10 }, (_, i) => `${i + 10}.log`), "and 2 more that git ignored before the run",
    ]);
    expect(scope.files).toEqual([".gitignore", "new.ts"]);
    expect(scope.diff).not.toContain("PRIVATE");
  });

  it("gives a reason instead of an empty record when git cannot name the checkout", async () => {
    expect(await readQuickReviewBaseline(repo)).toEqual({ unavailable: "git could not say which commit is checked out" });
  });
});

describe("writeQuickReviewReply", () => {
  it("saves the reply as it came, beside the report", async () => {
    const henchDir = mkdtempSync(join(tmpdir(), "hench-quick-reply-"));
    try {
      const path = await writeQuickReviewReply(henchDir, "run-1", "reviewer-2", "$ ls\nno report");
      expect(path).toBe(join(henchDir, "reviews", "run-1-quick-reviewer-2.txt"));
      expect(readFileSync(path, "utf-8")).toBe("$ ls\nno report");
    } finally {
      rmSync(henchDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });
});

describe("createQuickReviewer (Claude CLI)", () => {
  let dir: string;
  let binary: string;
  let record: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "hench-quick-call-"));
    record = join(dir, "record.json");
    const impl = join(dir, "claude-impl.mjs");
    writeFileSync(impl, `
      import fs from 'node:fs';
      let prompt = '';
      for await (const chunk of process.stdin) prompt += chunk;
      fs.writeFileSync(${JSON.stringify(record)}, JSON.stringify({
        args: process.argv.slice(2), cwd: process.cwd(), cwdEntries: fs.readdirSync(process.cwd()),
        mark: process.env.NDX_QUICK_MARK ?? null,
        cacheOff: process.env.DISABLE_PROMPT_CACHING ?? null, cache5m: process.env.FORCE_PROMPT_CACHING_5M ?? null, prompt }));
      if (prompt.includes('HANG')) setTimeout(() => {}, 60_000);
      else process.stdout.write(JSON.stringify({ type: 'result', result: '{"findings":[],"summary":"ok"}',
        usage: { input_tokens: 12, output_tokens: 3 } }));
    `);
    if (process.platform === "win32") {
      binary = join(dir, "claude.cmd");
      writeFileSync(binary, `@echo off\r\nnode "${impl}" %*\r\nexit /b %ERRORLEVEL%\r\n`);
    } else {
      binary = join(dir, "claude");
      writeFileSync(binary, `#!/bin/sh\nexec node "${impl}" "$@"\n`);
      chmodSync(binary, 0o755);
    }
  });

  afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

  const cliEnv = { PATH: process.env.PATH, ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}), NDX_QUICK_MARK: "trust-checked" };
  const reviewer = (extra: { cliBinary?: string; signal?: AbortSignal; timeoutMs?: number; platform?: NodeJS.Platform } = {}) => createQuickReviewer({
    vendor: "claude",
    llmConfig: { vendor: "claude" },
    cliBinary: binary,
    cliEnv,
    model: "claude-opus-5",
    ...extra,
  });

  it("passes the trial prompt as the system prompt, only the task and diff as the message, and saves no session", async () => {
    await reviewer()("## Task: T\n\ndiff");
    const seen = JSON.parse(readFileSync(record, "utf-8")) as { args: string[]; prompt: string };
    const system = seen.args.indexOf("--system-prompt");
    expect(system).toBeGreaterThan(-1);
    expect(seen.args[system + 1]).toBe(QUICK_REVIEW_PROMPT);
    expect(seen.args).toContain("--no-session-persistence");
    expect(seen.prompt).toBe("## Task: T\n\ndiff");
  });

  it("on Windows passes the system prompt as a file outside the reviewer's folder", async () => {
    const impl = join(dir, "claude-impl.mjs");
    // Read the file while the call runs: it is removed after.
    writeFileSync(impl, readFileSync(impl, "utf-8").replace(
      "mark: process.env.NDX_QUICK_MARK ?? null,",
      "mark: process.env.NDX_QUICK_MARK ?? null, systemFile: fs.readFileSync(process.argv[process.argv.indexOf('--system-prompt-file') + 1], 'utf-8'),",
    ));
    await reviewer({ platform: "win32" })("message");
    const seen = JSON.parse(readFileSync(record, "utf-8")) as { args: string[]; cwd: string; systemFile: string; cwdEntries: string[] };
    expect(seen.args).not.toContain("--system-prompt");
    expect(seen.systemFile).toBe(QUICK_REVIEW_PROMPT);
    expect(seen.cwdEntries).toEqual([]);
  });

  it("turns off tools, settings, MCP servers and slash commands, in an empty folder", async () => {
    const reply = await reviewer()("review this");
    const seen = JSON.parse(readFileSync(record, "utf-8")) as {
      args: string[]; cwd: string; cwdEntries: string[]; mark: string | null; prompt: string;
    };
    expect(seen.args).toEqual(expect.arrayContaining([...QUICK_REVIEW_CLAUDE_FLAGS]));
    const tools = seen.args.indexOf("--tools");
    expect(seen.args[tools + 1]).toBe("");
    expect(seen.args).toEqual(expect.arrayContaining(["--model", "claude-opus-5", "-p"]));
    expect(seen.cwdEntries).toEqual([]);
    expect(seen.cwd).not.toBe(process.cwd());
    expect(seen.mark).toBe("trust-checked");
    expect(seen.prompt).toBe("review this");
    expect(reply.text).toBe('{"findings":[],"summary":"ok"}');
    expect(reply.tokenUsage).toMatchObject({ input: 12, output: 3 });
  });

  it("turns the prompt cache off for its own call only", async () => {
    const before = { ...cliEnv };
    await reviewer()("review this");
    expect(JSON.parse(readFileSync(record, "utf-8"))).toMatchObject({ cacheOff: "1", cache5m: null });
    expect(cliEnv).toEqual(before);
  });

  it("stops the call on the run's interrupt", async () => {
    const controller = new AbortController();
    const call = reviewer({ signal: controller.signal })("HANG");
    setTimeout(() => controller.abort(), 300);
    await expect(call).rejects.toThrow(/aborted/);
  });

  it("stops the call at the session time limit", async () => {
    await expect(reviewer({ timeoutMs: 300 })("HANG")).rejects.toThrow(/timed out/);
  });

  it("charges the step and the run once for a reviewer that fails after spending tokens", async () => {
    const cliBinary = writeFakeCli(dir, {
      name: "claude-failing",
      drainStdin: true,
      exitCode: 1,
      stdout: JSON.stringify({
        type: "result", is_error: true, api_error_status: 400, result: "output limit reached",
        usage: { input_tokens: 9, output_tokens: 32_000 },
      }),
    });
    const run = { id: "run-1", tokenUsage: { input: 0, output: 0 } } as RunRecord;
    const { record: step } = await runQuickReviewStep({
      run,
      reviews: 1,
      model: "claude-opus-5",
      taskTitle: "T",
      taskBrief: "b",
      collect: async () => ({ diff: "+a\n", files: ["a.ts"], testFiles: [], omittedFiles: [] }),
      review: reviewer({ cliBinary }),
      charge: (usage) => chargeQuickReviewToRun(run, usage, "claude-opus-5", "claude"),
    });
    expect(step.failures).toEqual(["reviewer 1: output limit reached (HTTP 400)"]);
    expect(step.spend).toEqual({ turns: 1, input: 9, output: 32_000, cacheCreationInput: 0, cacheReadInput: 0 });
    expect(run.tokenUsage).toMatchObject({ input: 9, output: 32_000 });
    expect(run.turnTokenUsage).toHaveLength(1);
  });
});

describe("createQuickReviewer (Codex CLI)", () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "hench-quick-codex-"));
  });

  afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

  it("charges the step and the run once for a reviewer that reports usage and then times out", async () => {
    const ready = join(dir, "ready");
    const usageLine = `${JSON.stringify({
      type: "turn.completed",
      usage: { input_tokens: 10, output_tokens: 4, cached_input_tokens: 3 },
    })}\n`;
    const cliBinary = writeFakeCli(dir, {
      name: "codex",
      codexConfigRead: {},
      // The usage is in the pipe before `ready` exists.
      script: `
        import fs from 'node:fs';
        fs.writeSync(1, ${JSON.stringify(usageLine)});
        fs.writeFileSync(${JSON.stringify(ready)}, 'x');
        setTimeout(() => process.exit(0), 60_000);
      `,
    });

    const { outcome, windowMs } = await untilStarted({
      windowsMs: [1_500, 30_000],
      started: () => existsSync(ready),
      attempt: async (timeoutMs) => {
        const run = { id: "run-1", tokenUsage: { input: 0, output: 0 } } as RunRecord;
        const review = createQuickReviewer({
          vendor: "codex",
          llmConfig: { vendor: "codex" },
          cliBinary,
          cliEnv: { PATH: process.env.PATH, ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}) },
          model: "gpt-test",
          timeoutMs,
        });
        const { record } = await runQuickReviewStep({
          run,
          reviews: 1,
          model: "gpt-test",
          taskTitle: "T",
          taskBrief: "b",
          collect: async () => ({ diff: "+a\n", files: ["a.ts"], testFiles: [], omittedFiles: [] }),
          review,
          charge: (usage) => chargeQuickReviewToRun(run, usage, "gpt-test", "codex"),
        });
        return { run, record };
      },
    });

    expect(existsSync(ready)).toBe(true);
    expect(outcome.record.failures).toEqual([`reviewer 1: codex exec timed out after ${windowMs}ms`]);
    expect(outcome.record.usable).toBe(0);
    expect(outcome.record.spend).toEqual({ turns: 1, input: 7, output: 4, cacheCreationInput: 0, cacheReadInput: 3 });
    expect(outcome.run.tokenUsage).toMatchObject({ input: 7, output: 4, cacheReadInput: 3 });
    expect(outcome.run.turnTokenUsage).toHaveLength(1);
  });
});

describe("createQuickReviewer (Codex CLI)", () => {
  afterEach(() => vi.restoreAllMocks());

  it("passes the run's environment as it is", async () => {
    const complete = vi.fn().mockResolvedValue({ text: "ok" });
    vi.spyOn(defaultRegistry, "create").mockReturnValue({ complete } as unknown as ReturnType<typeof defaultRegistry.create>);
    const cliEnv = { NDX_QUICK_MARK: "trust-checked" };
    await createQuickReviewer({ vendor: "codex", llmConfig: { vendor: "codex" }, cliBinary: "codex", cliEnv, model: "m" })("review this");
    expect(complete.mock.calls[0]![0].env).toEqual({ NDX_QUICK_MARK: "trust-checked" });
  });
});
