// @vitest-isolate: setupKeepUnsavedProject mocks child_process, which the scan of this file cannot see.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { pathToFileURL } from "node:url";
import { gitMayFail, setupKeepUnsavedProject, type KeepUnsavedProject } from "../helpers/keep-unsaved-project.js";

/**
 * A `--keep-unsaved` run asks git once about all files, not once about each:
 * with thousands of them a build would never end. Git itself counts its calls.
 */

const FEW = 5;
const MANY = 50;
/** A hook's line that ends it for every commit but the one of the build's work. */
const IN_WORK_COMMIT = "git diff --cached --quiet -- app.txt && exit 0";

let p: KeepUnsavedProject;

beforeEach(async () => { await setUp(); });
afterEach(async () => { await p.dispose(); });

async function setUp(): Promise<void> {
  p = await setupKeepUnsavedProject("hench-keep-many-");
  p.put(".gitignore", `${p.read(".gitignore")}out/\n`);
  p.git("commit", "-qam", "ignore a folder");
}

const fill = (folder: string, count: number, text = "a text of the person's"): void => {
  for (let i = 0; i < count; i++) p.put(`${folder}/file ${i}.txt`, `${text} ${i}\n`);
};

/** The git calls while `work` runs, by what was asked. */
async function gitCalls(work: () => Promise<unknown>): Promise<string[]> {
  const trace = join(p.projectDir, ".git", "trace");
  vi.stubEnv("GIT_TRACE", trace);
  await work();
  vi.stubEnv("GIT_TRACE", undefined);
  return existsSync(trace)
    ? [...readFileSync(trace, "utf-8").matchAll(/trace: built-in: git (\S+)/g)].map((match) => match[1]!)
    : [];
}

/** How often each command ran more with {@link MANY} files than with {@link FEW}. */
async function moreCallsWithMany(work: (count: number) => Promise<unknown>): Promise<Record<string, number>> {
  const few = await gitCalls(() => work(FEW));
  await p.dispose();
  await setUp();
  const many = await gitCalls(() => work(MANY));
  expect(few.length).toBeGreaterThan(0);
  const count = (calls: string[], name: string): number => calls.filter((call) => call === name).length;
  return Object.fromEntries([...new Set([...few, ...many])].map((name) => [name, count(many, name) - count(few, name)] as const)
    .filter(([, more]) => more !== 0));
}

describe("the look at a commit makes as many git calls for 50 files as for 5", () => {
  it.each<[string, (count: number) => void, string[], RegExp]>([
    ["adds everything", (count) => fill("notes", count), ["git add -A"], /took \d+ file\(s\) that were unsaved/],
    ["adds an ignored folder", (count) => fill("out", count), ["git add -f out"], /took \d+ file\(s\) that git ignored/],
    ["copies an ignored folder into the project", (count) => fill("out", count),
      ["cp -r out copied", "git add copied", "rm -r copied"], /took copied\/file 0\.txt \(it holds the same as out\/file 0\.txt\)/],
    ["copies unsaved files", (count) => fill("notes", count),
      ["cp -r notes copied", "git add copied", "rm -r copied"], /took copied\/file 0\.txt \(it holds the same as notes\/file 0\.txt\)/],
  ])("when a hook %s", async (_what, leave, lines, said) => {
    const more = await moreCallsWithMany(async (count) => {
      leave(count);
      p.hook("pre-commit", IN_WORK_COMMIT, ...lines);
      p.cli.script(p.agent());
      const from = p.head();

      const run = await p.run({ keepUnsaved: true });

      expect([run.status, run.error]).toEqual(["completed", undefined]);
      expect(p.committedSince(from)).toContain("app.txt");
      expect(p.committedSince(from).filter((path) => /^(notes|out|copied)\//.test(path))).toEqual([]);
      expect(p.output()).toMatch(said);
    });

    expect(more).toEqual({});
  });
});

describe("the other checks do too", () => {
  /** What the agent does with its copies. */
  const COMMITS = (): void => { p.git("add", "copied"); p.git("commit", "-qm", "copies", "--", "copied"); };

  it.each<[string, string, () => void]>([
    ["copied ignored files", "out", () => {}],
    ["copied unsaved files", "notes", () => {}],
    ["committed copies of ignored files", "out", COMMITS],
    ["committed copies of unsaved files", "notes", COMMITS],
  ])("when the agent %s", async (_what, folder, then) => {
    const more = await moreCallsWithMany(async (count) => {
      fill(folder, count);
      const { KeepUnsavedChecks } = await import("../../src/agent/lifecycle/keep-unsaved-checks.js");
      const unsavedBefore = await p.start();
      const run = { id: "run-1", status: "completed", unsavedBefore, startHead: p.head() };
      fill("copied", count);
      then();

      const checks = new KeepUnsavedChecks({ run: run as never, projectDir: p.projectDir, withdraw: async () => {} });
      await checks.refuseIgnored();
      await checks.committed();

      expect((run as { error?: string }).error).toMatch(/holds? the same as/);
      await p.end();
    });

    expect(more).toEqual({});
  });

  it("when a hook n-dx does not see copied unsaved files, and they are taken out after the commit", async () => {
    const more = await moreCallsWithMany(async (count) => {
      fill("notes", count);
      const unsavedBefore = await p.start();
      const { commitAndSettle } = await import("../../src/process/unsaved-commits.js");
      p.put("app.txt", "the run's change\n");
      fill("copied", count);
      p.git("add", "app.txt", "copied");

      await commitAndSettle(p.projectDir, async () => { p.git("commit", "-qm", "feat: the app"); }, unsavedBefore);

      expect(p.git("ls-tree", "-r", "--name-only", "HEAD")).not.toContain("copied");
      await p.end();
    });

    expect(more).toEqual({});
  });

  it("when everything stays staged because of a merge", async () => {
    const more = await moreCallsWithMany(async (count) => {
      const on = p.git("rev-parse", "--abbrev-ref", "HEAD").trim();
      p.git("checkout", "-qb", "theirs");
      p.put("app.txt", "theirs\n");
      p.git("commit", "-qam", "theirs");
      p.git("checkout", "-q", on);
      p.put("app.txt", "ours\n");
      p.git("commit", "-qam", "ours");
      fill("out", count);
      const unsavedBefore = await p.start();
      gitMayFail(p.projectDir, "merge", "theirs");
      fill("copied", count);
      p.git("add", "copied");
      const { unstageOwnWork } = await import("../../src/process/unsaved-commits.js");

      await unstageOwnWork(p.projectDir, unsavedBefore);

      expect(p.output()).toContain("copied/file 0.txt (it holds the same as out/file 0.txt)");
      await p.end();
    });

    expect(more).toEqual({});
  });
});

describe("a clone without its old files", () => {
  const OLDER = "an older version of it\n";

  /** Clone the project without them. */
  function cloneWithoutOld(): string {
    p.git("config", "uploadpack.allowFilter", "true");
    const clone = join(p.projectDir, "..", `${basename(p.projectDir)}-clone`);
    p.cleanup.push(clone);
    p.git("clone", "-q", "--filter=blob:none", pathToFileURL(p.projectDir).href, clone);
    return clone;
  }
  /** Nobody answers at the origin any more. */
  const loseOrigin = (clone: string): void => {
    p.git("-C", clone, "remote", "set-url", "origin", pathToFileURL(join(clone, "gone")).href);
  };
  /** Commit `page.txt` in three versions. Gives back the object of the first. */
  function commitVersions(): string {
    for (const text of [OLDER, "one in between\n", "a newer version of it\n"]) {
      p.put("page.txt", text);
      p.git("add", "page.txt");
      p.git("commit", "-qm", "a page");
    }
    return p.git("rev-parse", "HEAD~2:page.txt").trim();
  }

  it.each<[string, (clone: string) => void]>([
    ["when the origin answers", () => {}],
    ["when nobody answers there", loseOrigin],
    ["when only the setting of older repositories says what it is", (clone) => {
      p.git("-C", clone, "config", "core.repositoryformatversion", "1");
      p.git("-C", clone, "config", "extensions.partialClone", "origin");
      p.git("-C", clone, "config", "--unset-all", "remote.origin.promisor");
    }],
  ])("knows one old content of its history without fetching it, %s", async (_what, change) => {
    const old = commitVersions();
    const clone = cloneWithoutOld();
    change(clone);
    const { committedAmong } = await import("../../src/process/unsaved-history.js");

    expect([...await committedAmong(clone, [old], [p.head()])]).toEqual([old]);
    expect([...await committedAmong(clone, ["1".repeat(40)], [p.head()])]).toEqual([]);

    expect(p.git("-C", clone, "rev-list", "--objects", "--missing=print", "HEAD")).toContain(`?${old}`);
  });

  it("is built in also when the build brings back an old version of a file", async () => {
    commitVersions();
    const clone = cloneWithoutOld();
    p.moveInto(join("..", basename(clone)));
    loseOrigin(clone);
    p.put("out/page.txt", OLDER);
    p.cli.script(p.agent(() => { p.put("page.txt", OLDER); p.git("add", "page.txt"); }));

    const run = await p.run({ keepUnsaved: true });

    expect([run.status, run.error]).toEqual(["completed", undefined]);
    expect(p.git("show", "HEAD:page.txt")).toBe(OLDER);
  });

  it("knows what its history holds without asking for it", async () => {
    const old = ["one\n", "two\n"].map((text, i) => {
      p.put(`old-${i}.txt`, text);
      return p.git("hash-object", "--", `old-${i}.txt`).trim();
    });
    p.git("add", "-A");
    p.git("commit", "-qm", "old files");
    p.git("rm", "-q", "old-0.txt", "old-1.txt");
    p.git("commit", "-qm", "without them");
    const clone = cloneWithoutOld();
    loseOrigin(clone);
    const { committedAmong } = await import("../../src/process/unsaved-history.js");

    const absent = "1".repeat(40);
    expect([...await committedAmong(clone, [...old, absent], [p.head()])].sort()).toEqual([...old].sort());
  });
});

vi.setConfig({ testTimeout: 120_000 });
