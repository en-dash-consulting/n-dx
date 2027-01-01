// @vitest-isolate: setupKeepUnsavedProject mocks child_process, which the scan of this file cannot see.
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setupKeepUnsavedProject, type KeepUnsavedProject } from "../helpers/keep-unsaved-project.js";

/**
 * The copy a `--keep-unsaved` run makes of every unsaved file, and
 * `hench unsaved`, which puts one back. Whole runs in a real repository with a
 * stand-in agent.
 */

const PERSONS = ["other.txt", "keep.txt", "notes.txt"];
const posix = process.platform !== "win32";
const canRead = process.getuid?.() === 0;

let p: KeepUnsavedProject;

beforeEach(async () => { p = await setupKeepUnsavedProject(); });
afterEach(async () => {
  process.exitCode = 0;
  await p.dispose();
});

/** `hench unsaved … --format=json`, and what it printed. */
async function unsaved(args: string[], flags: Record<string, string> = {}): Promise<any> {
  const { cmdUnsaved } = await import("../../src/cli/commands/unsaved.js");
  const from = p.printed.length;
  await cmdUnsaved([...args, p.projectDir], { format: "json", ...flags });
  return JSON.parse(p.printed.slice(from).join("\n"));
}

const states = async (): Promise<Record<string, string>> =>
  Object.fromEntries((await unsaved(["list"])).copies.flatMap((copy: any) => copy.files).map((f: any) => [f.path, `${f.file}/${f.index}`]));

/** A run that writes over, deletes and stages the person's files, and leaves its copy. */
async function spoil(extra: () => void = () => {}): Promise<string> {
  p.cli.script(p.agent(() => {
    p.put("other.txt", "the build's version\n");
    p.remove("notes.txt");
    p.put("keep.txt", "the build's version\n");
    p.git("add", "keep.txt");
    extra();
  }));
  const run = await p.run({ keepUnsaved: true });
  expect(run.status).toBe("failed");
  expect(p.copies()).toEqual([run.id]);
  return run.id;
}

describe("the copy", () => {
  it("holds every unsaved file before the agent starts, readable by its owner only", async () => {
    p.leaveUnsavedFiles();
    p.put("keep.txt", "staged, and edited again\n");
    let seen: Record<string, string> = {};
    let modes: number[] = [];
    let list: any;
    p.cli.script(p.agent(() => {
      const [run] = p.copies();
      const dir = join(p.copiesDir(), run!);
      seen = Object.fromEntries(PERSONS.map((path) => [path, readFileSync(join(dir, "files", path), "utf-8")]));
      seen.staged = readFileSync(join(dir, "index", readdirSync(join(dir, "index"))[0]!), "utf-8");
      modes = [p.copiesDir(), dir].map((path) => statSync(path).mode & 0o777);
      list = JSON.parse(readFileSync(join(dir, "list.json"), "utf-8"));
    }));

    const run = await p.run({ keepUnsaved: true });

    expect(run.status, run.error).toBe("completed");
    expect(seen).toEqual({
      "other.txt": "the person's edit\n", "keep.txt": "staged, and edited again\n",
      "notes.txt": "the person's notes\n", staged: "the person's staged edit\n",
    });
    if (posix) expect(modes).toEqual([0o700, 0o700]);
    expect(list.files.find((f: any) => f.path === "other.txt")).toMatchObject({ kind: "file", file: expect.any(String), index: expect.any(String) });
    expect([...run.unsavedCopy!.files].sort()).toEqual([...PERSONS].sort());
    // Everything is as it was, so nothing is left of it.
    expect(p.copies()).toEqual([]);
  });

  it("is made before the plan's files are committed, whose hook can change files", async () => {
    p.leaveUnsavedFiles();
    p.put(".rex/pending-proposals.json", "[]\n");
    p.hook("pre-commit", `ls "$(git rev-parse --git-common-dir)/ndx/unsaved" > .hench/runs/seen`);
    p.cli.script(p.agent());

    const run = await p.run({ keepUnsaved: true });

    expect(run.status, run.error).toBe("completed");
    expect(existsSync(join(p.projectDir, ".hench/runs/seen"))).toBe(true);
    expect(p.git("log", "--format=%s")).toContain("commit planning changes before run");
  });

  it("is in no commit, no ref and nothing git lists or cleans", async () => {
    p.leaveUnsavedFiles();
    p.put("notes.txt", "a secret only the person has\n");
    const id = await spoil();
    const mirror = join(p.projectDir, "..", `${p.projectDir.split("/").pop()}-mirror`);
    p.cleanup.push(mirror);
    p.git("init", "-q", "--bare", mirror);
    p.git("push", "-q", "--mirror", mirror);
    const blob = p.git("hash-object", join(p.copiesDir(), id, "files", "notes.txt")).trim();

    expect(() => p.git("-C", mirror, "cat-file", "-e", blob)).toThrow();
    expect(() => p.git("cat-file", "-e", blob)).toThrow();
    p.git("bundle", "create", "-q", join(mirror, "all.bundle"), "--all");
    expect(p.git("bundle", "list-heads", join(mirror, "all.bundle"))).not.toMatch(/unsaved/);
    expect(p.git("status", "--porcelain", "--ignored", "-uall")).not.toMatch(/ndx\/unsaved/);
    p.git("clean", "-fdxq", "-e", ".hench");
    expect(p.copies()).toEqual([id]);
  });

  it.skipIf(!posix || canRead)("keeps the run from starting when it cannot be written", async () => {
    p.leaveUnsavedFiles();
    p.put(".rex/pending-proposals.json", "[]\n");
    const ndx = join(p.copiesDir(), "..");
    mkdirSync(ndx, { recursive: true });
    chmodSync(ndx, 0o500);
    const from = p.head();
    try {
      const { resolveRun } = await import("../../src/cli/commands/run-resolve.js");
      const { refusals } = await resolveRun(p.projectDir, { task: "task-1", auto: "true", "keep-unsaved": "true" });
      const { error, runs } = await p.cmd();

      expect(error!.message).toMatch(/could not keep a copy[^]*Nothing was changed\./);
      expect(refusals.map((r) => r.code)).toContain("unsaved-unreadable");
      expect([runs, p.cli.invocations, p.head()]).toEqual([[], [], from]);
    } finally {
      chmodSync(ndx, 0o700);
    }
  });

  it.skipIf(!posix)("is not started for a named pipe, which reading would wait on for ever", async () => {
    p.remove("other.txt");
    execFileSync("mkfifo", [join(p.projectDir, "other.txt")]);

    const { error, runs } = await p.cmd();

    expect(error!.message).toMatch(/could not read these files[^]*other\.txt\nNothing was changed\./);
    expect([runs, p.cli.invocations, p.copies()]).toEqual([[], [], []]);
  });

  it("stays after a killed build and after later ones, and the next start says so", async () => {
    p.leaveUnsavedFiles();
    await p.start(); // Killed here: nothing after this ran.
    const [killed] = p.copies();
    p.cli.script(p.agent());

    const { runs } = await p.cmd();

    expect(runs.map((run) => [run.status, run.error])).toEqual([["completed", undefined]]);
    expect(p.output()).toMatch(/still has a copy of 3 file\(s\) as they were before an earlier build/);
    expect(p.copies()).toEqual([killed]);
  });

  it("is shared by the tasks of a loop, and gone when they all left the files alone", async () => {
    const { resolveStore } = await import("@n-dx/rex");
    await (await resolveStore(p.rexDir)).addItem({ id: "task-2", title: "Second", status: "pending", level: "task" } as never);
    p.git("add", "-A");
    p.git("commit", "-qm", "a second task");
    p.leaveUnsavedFiles();
    const before = p.stateOf(PERSONS);
    const seen: string[][] = [];
    p.cli.script(p.agent(() => { seen.push(p.copies()); }));
    p.cli.script(p.agent(() => { seen.push(p.copies()); p.put("app.txt", "more\n"); p.git("add", "app.txt"); }));

    const { runs } = await p.cmd({ iterations: "2" });

    expect(runs.map((run) => [run.status, run.error])).toEqual([["completed", undefined], ["completed", undefined]]);
    expect(seen).toEqual([[runs[0]!.id], [runs[0]!.id]]);
    expect(runs[1]!.unsavedCopy).toMatchObject({ run: runs[0]!.id });
    expect(p.stateOf(PERSONS)).toEqual(before);
    expect(p.copies()).toEqual([]);
  });
});

describe("hench unsaved", () => {
  it("puts each file back with its mode and index entry, and keeps what stood there", async () => {
    p.leaveUnsavedFiles();
    p.put("keep.txt", "staged, and edited again\n");
    if (posix) chmodSync(join(p.projectDir, "notes.txt"), 0o750);
    const before = p.stateOf(PERSONS);
    const id = await spoil();
    expect(await states()).toEqual({ "other.txt": "changed/same", "keep.txt": "changed/changed", "notes.txt": "gone/same" });

    const outcome = await unsaved(["put-back", id]);

    expect(outcome).toMatchObject({ run: id, alreadySame: [], failed: [] });
    expect([...outcome.putBack].sort()).toEqual([...PERSONS].sort());
    expect(p.stateOf(PERSONS)).toEqual(before);
    if (posix) expect(statSync(join(p.projectDir, "notes.txt")).mode & 0o777).toBe(0o750);
    const replaced = join(p.copiesDir(), id, "replaced", "1", "files");
    expect(readFileSync(join(replaced, "other.txt"), "utf-8")).toBe("the build's version\n");
    expect(readFileSync(join(replaced, "keep.txt"), "utf-8")).toBe("the build's version\n");
    // Its own work is still there, unstaged.
    expect(p.read("app.txt")).toBe("the run's change\n");
  });

  it("puts one file back with --path, and says when it knows no such file", async () => {
    p.leaveUnsavedFiles();
    const id = await spoil();

    expect((await unsaved(["put-back"], { path: "notes.txt" })).putBack).toEqual(["notes.txt"]);

    expect(p.read("notes.txt")).toBe("the person's notes\n");
    expect(p.read("other.txt")).toBe("the build's version\n");
    expect(await unsaved(["put-back", id], { path: "app.txt" }))
      .toMatchObject({ ok: false, code: "not-found", said: expect.stringMatching(/has no file app\.txt/) });
  });

  it.skipIf(!posix)("puts back a link, a deletion, a file whose folder became a file, and an entry of git add -N", async () => {
    symlinkSync("nowhere", join(p.projectDir, "link"));
    p.remove("other.txt");
    p.put("deep/er/note.txt", "deep\n");
    p.put("intent.txt", "announced\n");
    p.git("add", "-N", "intent.txt");
    const paths = ["other.txt", "deep/er/note.txt", "intent.txt"];
    const before = p.stateOf(paths);
    p.cli.script(p.agent(() => {
      p.remove("link");
      p.put("link", "a file now\n");
      p.put("other.txt", "back again\n");
      rmSync(join(p.projectDir, "deep"), { recursive: true });
      p.put("deep", "a file now\n");
      p.git("add", "intent.txt");
    }));
    const run = await p.run({ keepUnsaved: true });
    expect(run.status).toBe("failed");

    expect((await unsaved(["put-back"])).failed).toEqual([]);

    expect(lstatSync(join(p.projectDir, "link")).isSymbolicLink()).toBe(true);
    expect(readlinkSync(join(p.projectDir, "link"))).toBe("nowhere");
    expect(p.stateOf(paths)).toEqual(before);
    expect(readFileSync(join(p.copiesDir(), run.id, "replaced/1/in-the-way/deep"), "utf-8")).toBe("a file now\n");
  });

  it("deletes a copy only when told so", async () => {
    p.leaveUnsavedFiles();
    const id = await spoil();

    expect(await unsaved(["done", id])).toMatchObject({ ok: false, code: "needs-yes", said: expect.stringMatching(/cannot be undone/) });
    expect(p.copies()).toEqual([id]);
    expect(await unsaved(["done", id], { yes: "true" })).toEqual({ run: id, deleted: true });
    expect(p.copies()).toEqual([]);
    expect(await unsaved(["list"])).toEqual({ copies: [] });
  });

  it("does nothing while a build runs in this folder", async () => {
    p.leaveUnsavedFiles();
    const id = await spoil();
    const locks = join(p.henchDir, "locks");
    mkdirSync(locks, { recursive: true });
    writeFileSync(join(locks, `${process.pid}.lock`), JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }));

    for (const command of ["list", "put-back", "done"]) {
      expect(await unsaved([command, id], { yes: "true" }))
        .toMatchObject({ ok: false, code: "build-running", said: expect.stringMatching(/A build is running in this folder/) });
    }
    expect(p.copies()).toEqual([id]);
    expect(p.read("other.txt")).toBe("the build's version\n");
  });
});
