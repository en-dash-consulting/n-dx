import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { spawnSync } from "node:child_process";
import {
  chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cmdSavePoints } from "../../src/cli/commands/save-points.js";
import { bringBack, setAside } from "../../src/process/set-aside.js";
import {
  asSeen, copyRequestRepo, doStep, folderOf, leaveUnsavedWork, lines, ODD_NAMES, PLAN_STATE, RequestRepo, REQUEST, type Snapshot,
} from "../helpers/request-repo.js";
import { symlinksSupported } from "../helpers/symlinks.js";

/** Setting a stopped step aside and bringing it back, in a real repository. The numbers are the task's. */

const posix = process.platform !== "win32";

let r: RequestRepo;
let printed: string[];
let cleanup: string[];

beforeEach(() => {
  r = copyRequestRepo();
  cleanup = [r.root];
  vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => { printed.push(args.join(" ")); });
});
afterEach(() => {
  vi.restoreAllMocks();
  process.exitCode = 0;
  for (const dir of cleanup) rmSync(dir, { recursive: true, force: true });
});

async function points(args: string[], flags: Record<string, string> = {}, dir = r.dir): Promise<any> {
  printed = [];
  await cmdSavePoints([...args, dir], { format: "json", ...flags });
  return JSON.parse(printed.join("\n"));
}
const save = async (): Promise<string> => (await points(["save"], { for: REQUEST })).id;
const tempDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "set-aside-"));
  cleanup.push(dir);
  return dir;
};
const list = (id: string): any => JSON.parse(r.saved(id, "list.json").toString("utf-8"));
const ignoresCase = (): boolean => existsSync(r.at("APP.TXT"));

/**
 * A step between a save point and its end, set aside and brought back: the
 * folder and the index as before it, everything it did in a save point, no ref
 * moved, and all of it there again afterwards.
 */
async function goesAsideAndComesBack(step: () => void, files: string[]): Promise<{ before: Snapshot; aside: string }> {
  const before = r.snapshot();
  const id = await save();
  step();
  const stopped = r.snapshot();

  const answer = await points(["set-aside", id]);

  expect(answer, answer.said).toMatchObject({ ok: true, aside: expect.any(String) });
  expect(answer.files).toEqual([...files].sort());
  const now = r.snapshot();
  expect(folderOf(now)).toEqual(folderOf(before));
  expect(now.refs).toBe(stopped.refs);
  for (const file of list(answer.aside).files) {
    if (file.kind !== "file") continue;
    expect(stopped.files[file.path]).toMatch(file.file.replace("+x", ""));
    expect(lstatSync(join(r.savePointsDir(), answer.aside, "files", file.path)).isFile()).toBe(true);
  }

  expect(await points(["bring-back", answer.aside])).toEqual({ ok: true, id: answer.aside, files: [...files].sort(), kept: [] });

  expect(asSeen(r.snapshot())).toEqual(asSeen(stopped));
  expect(r.savedIds()).toContain(answer.aside);
  return { before, aside: answer.aside };
}

/** A step that is refused, with everything as it was and no second save point. */
async function isRefused(step: () => void, code: string, files: string[], flags: Record<string, string> = {}): Promise<any> {
  const id = await save();
  step();
  const stopped = r.snapshot();

  const answer = await points(["set-aside", id], flags);

  expect(answer).toMatchObject({ ok: false, code });
  expect([...answer.files].sort()).toEqual([...files].sort());
  expect(answer.said).toMatch(/^[A-Z].*\.$/s);
  expect(r.snapshot()).toEqual(stopped);
  expect(r.savedIds()).toEqual([id]);
  return answer;
}

describe("a stopped step goes aside, and comes back", () => {
  it("10. 27. that changed a file, added one in a new folder and deleted one", async () => {
    const { aside } = await goesAsideAndComesBack(() => doStep(r), ["app.txt", "made/new.txt", "run.sh"]);
    expect(list(aside)).toMatchObject({ kind: "aside", request: REQUEST, before: expect.any(String), finished: true });
  });

  it("11. but nothing happens when it changed nothing", async () => {
    leaveUnsavedWork(r);
    const id = await save();
    const before = r.snapshot();
    expect(await points(["set-aside", id])).toEqual({ ok: true, aside: null, files: [], unnamed: [] });
    expect(r.snapshot()).toEqual(before);
    expect(r.savedIds()).toEqual([id]);
  });

  it("12. and what it committed stays", async () => {
    const id = await save();
    r.put("app.txt", "committed\n");
    r.commit("the step's");
    const committed = r.snapshot();
    expect(await points(["set-aside", id])).toMatchObject({ ok: true, aside: null });
    expect(r.snapshot()).toEqual(committed);

    r.put("app.txt", "after the commit\n");
    expect(await points(["set-aside", id])).toMatchObject({ ok: true, files: ["app.txt"] });
    expect(asSeen(r.snapshot())).toEqual(asSeen(committed));
  });

  it("13. 29. beside the person's own unsaved files, which stay", async () => {
    leaveUnsavedWork(r);
    await goesAsideAndComesBack(() => doStep(r), ["app.txt", "made/new.txt", "run.sh"]);
  });

  it("13. also when the step committed one of the person's files as it was", async () => {
    leaveUnsavedWork(r);
    const id = await save();
    r.commit("the step's, with everything");
    const committed = r.snapshot();
    r.put("app.txt", "after it\n");
    expect(await points(["set-aside", id])).toMatchObject({ ok: true, files: ["app.txt"] });
    expect(asSeen(r.snapshot())).toEqual(asSeen(committed));
  });

  it("15. 27. with both halves of a half staged file, the person's and the step's", async () => {
    r.put("other.txt", "staged\n");
    r.git("add", "other.txt");
    r.put("other.txt", "staged, and more\n");
    await goesAsideAndComesBack(() => {
      r.put("app.txt", "the step's, staged\n");
      r.git("add", "app.txt");
      r.put("app.txt", "the step's, staged, and more\n");
      r.put("intent.txt", "announced\n");
      r.git("add", "-N", "intent.txt");
      r.git("rm", "-q", "--cached", "run.sh");
    }, ["app.txt", "intent.txt", "run.sh"]);
  });

  it("16. out of a folder that holds a file of the person's, or was there empty", async () => {
    r.put("notes/mine.txt", "the person's\n");
    mkdirSync(r.at("empty/deep"), { recursive: true });
    await goesAsideAndComesBack(() => {
      r.put("notes/its.txt", "the step's\n");
      r.put("notes/more/its.txt", "the step's\n");
      r.put("empty/deep/its.txt", "the step's\n");
    }, ["notes/its.txt", "notes/more/its.txt", "empty/deep/its.txt"]);
  });

  it("17. with somebody's commit between two of the step's", async () => {
    const id = await save();
    r.put("app.txt", "one\n");
    r.commit("one");
    r.put("other.txt", "somebody's\n");
    r.commit("somebody's");
    r.put("app.txt", "two\n");
    r.commit("two");
    const committed = r.snapshot();
    r.put("keep.txt", "unsaved\n");
    expect(await points(["set-aside", id])).toMatchObject({ ok: true, files: ["keep.txt"] });
    expect(asSeen(r.snapshot())).toEqual(asSeen(committed));
  });

  it("19. 27. that renamed a file, staged and not", async () => {
    await goesAsideAndComesBack(() => {
      renameSync(r.at("app.txt"), r.at("main.txt"));
      r.git("mv", "other.txt", "moved.txt");
    }, ["app.txt", "main.txt", "moved.txt", "other.txt"]);
  });

  it("19. 27. that renamed a file and a folder in case only", async () => {
    r.put("Docs/a.txt", "a\n");
    r.commit("docs");
    await goesAsideAndComesBack(() => {
      r.git("mv", "app.txt", "App.txt");
      r.git("mv", "Docs", "docs-moving");
      r.git("mv", "docs-moving", "docs");
    }, ["App.txt", "Docs/a.txt", "app.txt", "docs/a.txt"]);
  });

  it("19. a rename of case only that git does not see loses nothing", async () => {
    if (!ignoresCase()) return;
    const id = await save();
    renameSync(r.at("app.txt"), r.at("App.txt"));
    r.put("other.txt", "the step's\n");
    expect(await points(["set-aside", id])).toMatchObject({ ok: true, files: ["other.txt"] });
    expect(r.read("app.txt")).toBe(r.git("show", "HEAD:app.txt"));
  });

  it.skipIf(!posix)("20. 27. that changed a mode, seen by git or not, and made a file a link", async () => {
    await goesAsideAndComesBack(() => {
      chmodSync(r.at("run.sh"), 0o755);
      unlinkSync(r.at("app.txt"));
      symlinkSync("other.txt", r.at("app.txt"));
    }, ["app.txt", "run.sh"]);
    r.git("checkout", "-q", "--", ".");
    r.git("config", "core.fileMode", "false");
    chmodSync(r.at("keep.txt"), 0o755);
    await goesAsideAndComesBack(() => {
      chmodSync(r.at("run.sh"), 0o755);
      r.put("keep.txt", "the step's\n");
      chmodSync(r.at("keep.txt"), 0o644);
    }, ["keep.txt", "run.sh"]);
  });

  it.skipIf(!symlinksSupported())("20. that made a folder a link, and what it points at is untouched", async () => {
    const elsewhere = tempDir();
    writeFileSync(join(elsewhere, "a.txt"), "elsewhere\n");
    r.put("conf/a.txt", "a\n");
    r.commit("conf");
    await goesAsideAndComesBack(() => {
      r.remove("conf");
      symlinkSync(elsewhere, r.at("conf"));
    }, ["conf", "conf/a.txt"]);
    expect(readdirSync(elsewhere)).toEqual(["a.txt"]);
  });

  it("20. that made a file a folder, and a folder a file", async () => {
    r.put("conf/a.txt", "a\n");
    r.put("conf/b.txt", "b\n");
    r.commit("conf");
    await goesAsideAndComesBack(() => {
      r.remove("app.txt");
      r.put("app.txt/inside.txt", "inside\n");
      r.remove("conf");
      r.put("conf", "a file\n");
    }, ["app.txt", "app.txt/inside.txt", "conf", "conf/a.txt", "conf/b.txt"]);
  });

  it("21. and leaves a submodule and a nested repository that are as they were", async () => {
    const source = new RequestRepo(tempDir()).nested("lib");
    r.git("-c", "protocol.file.allow=always", "submodule", "add", "-q", source.dir, "lib");
    r.git("commit", "-qm", "lib");
    r.put("lib/inside.txt", "the person's, unsaved\n");
    r.nested("nested");
    await goesAsideAndComesBack(() => doStep(r), ["app.txt", "made/new.txt", "run.sh"]);
  });

  it("22. in a linked worktree, with the main folder as it was", async () => {
    const main = r;
    const linked = join(tempDir(), "linked");
    r.git("worktree", "add", "-q", "-b", "side", linked);
    main.put("app.txt", "the main folder's\n");
    const before = folderOf(main.snapshot());
    r = new RequestRepo(linked);
    await goesAsideAndComesBack(() => doStep(r), ["app.txt", "made/new.txt", "run.sh"]);
    expect(folderOf(main.snapshot())).toEqual(before);

    const [id] = main.savedIds();
    expect(await points(["set-aside", id!], {}, main.dir)).toMatchObject({ ok: false, code: "other-folder" });
  });

  it("24. and the plan stays as the build recorded it", async () => {
    const id = await save();
    r.put("app.txt", "the step's\n");
    r.put(PLAN_STATE, "recorded by the build\n");
    r.put(".rex/changes/new.md", "added by the build\n");
    r.git("add", ".rex");
    expect(await points(["set-aside", id])).toMatchObject({ ok: true, files: ["app.txt"] });
    expect(r.read(PLAN_STATE)).toBe("recorded by the build\n");
    expect(r.git("diff", "--cached", "--name-only")).toBe(`${PLAN_STATE}\n.rex/changes/new.md\n`.split("\n").filter(Boolean).sort((a, b) => a < b ? -1 : 1).join("\n") + "\n");
  });

  it("26. with names git quotes, in a project that is a folder of the repository", async () => {
    mkdirSync(r.at("project/.hench"), { recursive: true });
    const names = ODD_NAMES.map((name) => `project/${name}`);
    for (const name of names.slice(1)) r.put(name, "before\n");
    r.commit("project", "project");
    const outer = r;
    r = new RequestRepo(outer.root, outer.at("project"));
    outer.put("notes.txt", "outside\n");
    const id = await save();
    const before = outer.snapshot();
    for (const name of names) outer.put(name, "the step's\n");
    outer.git("add", names[1]!);
    const stopped = outer.snapshot();

    const answer = await points(["set-aside", id]);

    expect(answer.files).toEqual([...names].sort());
    expect(asSeen(outer.snapshot())).toEqual(asSeen(before));
    outer.put("app.txt", "changed outside\n");
    expect(await points(["bring-back", answer.aside])).toMatchObject({ ok: true });
    outer.git("checkout", "-q", "--", ":(top)app.txt");
    expect(asSeen(outer.snapshot())).toEqual(asSeen(stopped));
  });

  it("writes git's copy with its filters and line endings, by the attributes from before the step", async () => {
    r.put(".gitattributes", "crlf.txt text eol=crlf\nfiltered.txt filter=case\n");
    r.git("config", "filter.case.clean", "tr a-z A-Z");
    r.git("config", "filter.case.smudge", "tr A-Z a-z");
    r.put("crlf.txt", "one\r\ntwo\r\n");
    r.put("filtered.txt", "one\n");
    r.commit("attributes");
    await goesAsideAndComesBack(() => {
      r.put(".gitattributes", "crlf.txt text eol=lf\n");
      r.put("crlf.txt", "the step's\n");
      r.put("filtered.txt", "the step's\n");
    }, [".gitattributes", "crlf.txt", "filtered.txt"]);
  });

  it("with files git was told not to look at", async () => {
    r.git("update-index", "--skip-worktree", "app.txt", "keep.txt");
    r.remove("keep.txt");
    r.git("update-index", "--assume-unchanged", "other.txt", "run.sh");
    await goesAsideAndComesBack(() => {
      r.put("app.txt", "the step's\n");
      r.put("keep.txt", "the step's\n");
      r.put("other.txt", "the step's\n");
      r.remove("run.sh");
    }, ["app.txt", "keep.txt", "other.txt", "run.sh"]);
  });

  it("runs none of the person's hooks", async () => {
    const hooks = join(r.commonDir(), "hooks");
    mkdirSync(hooks, { recursive: true });
    for (const name of ["post-index-change", "reference-transaction", "post-checkout"]) {
      writeFileSync(join(hooks, name), `#!/bin/sh\necho ran >> "${join(r.root, "hook-ran")}"\nexit 1\n`);
      chmodSync(join(hooks, name), 0o755);
    }
    const id = await save();
    doStep(r);
    r.git("add", "app.txt");
    r.git("config", "core.hooksPath", hooks);
    const { aside } = await points(["set-aside", id]);
    expect(await points(["bring-back", aside])).toMatchObject({ ok: true });
    expect(r.has("hook-ran")).toBe(false);
  });
});

describe("a stopped step is refused, with nothing changed", () => {
  it("14. when it is in the file the person had unsaved", async () => {
    r.put("app.txt", lines("app", { 18: "the person's" }));
    await isRefused(() => {
      r.put("app.txt", lines("app", { 5: "the step's", 18: "the person's" }));
      r.put("made.txt", "the step's\n");
    }, "files-differ", ["app.txt"]);
  });

  it("14. when it staged otherwise, committed otherwise or deleted what the person had unsaved", async () => {
    leaveUnsavedWork(r);
    const theirs = r.read("other.txt");
    await isRefused(() => {
      r.put("other.txt", "the step's, staged\n");
      r.git("add", "other.txt");
      r.put("other.txt", theirs);
      r.put("keep.txt", "the step's\n");
      r.git("commit", "-qm", "the step's", "--", "keep.txt");
      r.remove("notes.txt");
    }, "files-differ", ["keep.txt", "notes.txt", "other.txt"]);
  });

  it("16. 26. when it replaced an untracked file of the person's, whatever its name", async () => {
    for (const name of ODD_NAMES) r.put(name, "the person's\n");
    await isRefused(() => { for (const name of ODD_NAMES) r.put(name, "the step's\n"); }, "files-differ", ODD_NAMES);
  });

  it("18. when a file changes between the check and the write", async () => {
    leaveUnsavedWork(r);
    const id = await save();
    doStep(r);
    r.git("add", "app.txt");
    const stopped = r.snapshot();
    const seen: string[] = [];

    const refusal = await setAside(r.dir, id, {
      beforeFile: (path) => {
        seen.push(path);
        if (seen.length === 3) r.put("run.sh", "written meanwhile\n");
      },
    }).then(() => undefined, (err) => err);

    expect(refusal).toMatchObject({ code: "changed-meanwhile", files: ["run.sh"] });
    expect(r.read("run.sh")).toBe("written meanwhile\n");
    r.remove("run.sh");
    expect(asSeen(r.snapshot())).toEqual(asSeen(stopped));
    expect(r.savedIds()).toHaveLength(2);
  });

  it("18. when git's index is locked at the end, with every file put back", async () => {
    const id = await save();
    doStep(r);
    r.git("add", "app.txt");
    const stopped = r.snapshot();
    const lock = join(r.commonDir(), "index.lock");

    const refusal = await setAside(r.dir, id, { beforeFile: () => writeFileSync(lock, "") }).then(() => undefined, (err) => err);

    rmSync(lock);
    expect(refusal).toMatchObject({ code: "git-busy" });
    expect(r.snapshot()).toEqual(stopped);
  });

  it("21. when a submodule or a nested repository changed", async () => {
    const source = new RequestRepo(tempDir()).nested("lib");
    r.git("-c", "protocol.file.allow=always", "submodule", "add", "-q", source.dir, "lib");
    r.git("commit", "-qm", "lib");
    r.nested("nested");
    await isRefused(() => {
      r.put("lib/inside.txt", "the step's\n");
      r.put("nested/more.txt", "the step's\n");
      r.nested("another");
    }, "repository-changed", ["another", "lib", "nested"]);
  });

  it("21. when a submodule moved to another commit", async () => {
    const source = new RequestRepo(tempDir()).nested("lib");
    r.git("-c", "protocol.file.allow=always", "submodule", "add", "-q", source.dir, "lib");
    r.git("commit", "-qm", "lib");
    await isRefused(() => {
      const lib = new RequestRepo(r.at("lib"));
      lib.put("more.txt", "more\n");
      lib.commit("moved");
      r.git("add", "lib");
    }, "repository-changed", ["lib"]);
  });

  it("23. while git is in the middle of something", async () => {
    r.git("checkout", "-q", "-b", "side", "HEAD~1");
    r.put("app.txt", "side\n");
    const side = r.commit("side");
    r.git("checkout", "-q", "main");
    for (const [begin, end] of [["merge", "merge --abort"], ["cherry-pick", "cherry-pick --abort"], ["rebase", "rebase --abort"]] as const) {
      const id = await save();
      spawnSync("git", [begin, side], { cwd: r.dir, stdio: "ignore" });
      const stopped = r.snapshot();
      expect(await points(["set-aside", id])).toMatchObject({ ok: false, code: "git-busy" });
      expect(r.snapshot()).toEqual(stopped);
      r.git(...end.split(" "));
    }
    const lock = join(r.commonDir(), "index.lock");
    const id = await save();
    doStep(r);
    writeFileSync(lock, "");
    const answer = await points(["set-aside", id]);
    rmSync(lock);
    expect(answer).toMatchObject({ ok: false, code: "git-busy" });
  });

  it("23. while a build runs in the folder, that of the step itself included", async () => {
    const lock = r.at(`.hench/locks/${process.pid}.lock`);
    await isRefused(() => {
      doStep(r);
      r.put(`.hench/locks/${process.pid}.lock`, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }));
    }, "build-running", []);
    rmSync(lock);
    rmSync(r.savePointsDir(), { recursive: true });
    await isRefused(() => {
      r.put(".hench/runs/run-1.json", JSON.stringify({ ...RUN, status: "running", pid: process.pid, lastActivityAt: new Date().toISOString() }));
    }, "build-running", [], { run: "run-1" });
  });

  it("when a file git ignored before is not ignored any more, it stays and is not copied", async () => {
    const id = await save();
    r.put(".gitignore", ".hench/\n");
    const { ok, files, aside } = await points(["set-aside", id]);
    expect({ ok, files }).toEqual({ ok: true, files: [".gitignore"] });
    expect(r.read("secret.env")).toBe("a password\n");
    expect(existsSync(join(r.savePointsDir(), aside, "files", "secret.env"))).toBe(false);
  });

  it("when the step made git follow a file it ignored before", async () => {
    await isRefused(() => { r.git("add", "-f", "secret.env"); }, "files-differ", ["secret.env"]);
  });

  it("when an ignored file is where a file goes back to", async () => {
    r.put(".gitignore", "secret.env\n.hench/\n*.log\n");
    r.commit("ignore");
    await isRefused(() => {
      r.remove("app.txt");
      r.put("app.txt/kept.log", "ignored\n");
    }, "in-the-way", ["app.txt/kept.log"]);
  });
});

describe("25. a step whose setting aside was killed", () => {
  /** Stops for ever before the file `at`, as a killed process does. */
  async function killedAt(id: string, at: number): Promise<void> {
    let seen = 0;
    await new Promise<void>((stopped) => {
      void setAside(r.dir, id, {
        beforeFile: () => {
          if (seen++ < at) return;
          stopped();
          return new Promise<void>(() => {});
        },
      });
    });
    // The lock of a process that is gone.
    for (const name of readdirSync(r.savePointsDir()).filter((file) => file.startsWith(".lock"))) rmSync(join(r.savePointsDir(), name));
  }

  it.each([0, 1, 2])("is finished by doing it again, after %i files", async (at) => {
    leaveUnsavedWork(r);
    const before = r.snapshot();
    const id = await save();
    doStep(r);
    r.git("add", "app.txt");
    const stopped = r.snapshot();
    await killedAt(id, at);
    const ids = r.savedIds();
    expect(ids).toHaveLength(2);

    const answer = await points(["set-aside", id]);

    expect(answer).toMatchObject({ ok: true, files: ["app.txt", "made/new.txt", "run.sh"] });
    expect(asSeen(r.snapshot())).toEqual(asSeen(before));
    expect(r.savedIds()).toEqual(ids);
    expect(await points(["bring-back", answer.aside])).toMatchObject({ ok: true });
    expect(asSeen(r.snapshot())).toEqual(asSeen(stopped));
  });

  it("is refused when a file is neither as it was nor as git has it", async () => {
    const id = await save();
    doStep(r);
    await killedAt(id, 1);
    r.put("app.txt", "written since\n");
    r.put("since.txt", "written since\n");
    const between = r.snapshot();
    const answer = await points(["set-aside", id]);
    expect(answer).toMatchObject({ ok: false, code: "changed-meanwhile" });
    expect(answer.files.sort()).toEqual(["app.txt", "since.txt"]);
    expect(asSeen(r.snapshot())).toEqual(asSeen(between));
  });
});

const RUN = {
  id: "run-1", taskId: REQUEST, taskTitle: "R", startedAt: "2026-12-31T10:00:00.000Z", status: "failed", turns: 1, model: "m",
  tokenUsage: { input: 0, output: 0 }, toolCalls: [],
};

it("the answer lists every file, and names those the AI is not recorded to have edited", async () => {
  const id = await save();
  doStep(r);
  // When a run ends, its summary lists all git sees changed, whoever did it.
  const structuredSummary = {
    filesChanged: ["app.txt", "made/new.txt", "run.sh"], filesRead: [], commandsExecuted: [], testsRun: [],
    counts: { filesRead: 0, filesChanged: 3, commandsExecuted: 0, testsRun: 0, toolCallsTotal: 0 },
  };
  r.put(".hench/runs/run-1.json", JSON.stringify({ ...RUN, structuredSummary }));
  const event = (detail: string) => JSON.stringify({ kind: "file_edited", at: RUN.startedAt, summary: "Edited", detail });
  r.put(".hench/runs/run-1.events.jsonl", `${event(r.at("app.txt"))}\n${event("made/new.txt")}\nhalf a li`);

  const answer = await points(["set-aside", id], { run: "run-1" });

  expect(answer).toMatchObject({ files: ["app.txt", "made/new.txt", "run.sh"], unnamed: ["run.sh"] });
  expect(list(answer.aside)).toMatchObject({ run: "run-1", unnamed: ["run.sh"] });
  expect((await points(["list"], { for: REQUEST })).savePoints).toMatchObject([
    { id, kind: "before" }, { id: answer.aside, kind: "aside", before: id, run: "run-1", files: answer.files },
  ]);
});

describe("28. bringing back is refused, with nothing changed", () => {
  async function asideThen(change: () => void, files: string[]): Promise<void> {
    const id = await save();
    doStep(r);
    const { aside } = await points(["set-aside", id]);
    change();
    const before = r.snapshot();
    const answer = await points(["bring-back", aside]);
    expect(answer).toMatchObject({ ok: false });
    expect(answer.files.sort()).toEqual([...files].sort());
    expect(r.snapshot()).toEqual(before);
  }

  it("when one of the files changed or was staged since", () => asideThen(() => {
    r.put("app.txt", "since\n");
    r.git("rm", "-q", "--cached", "run.sh");
  }, ["app.txt", "run.sh"]));

  it("when somebody committed another version since", () => asideThen(() => {
    r.put("app.txt", "since\n");
    r.commit("since");
  }, ["app.txt"]));

  it("when a new file is in the way", () => asideThen(() => { r.put("made/new.txt", "since\n"); }, ["made/new.txt"]));

  it("when an ignored file is in the way, or a file where its folder was", async () => {
    await asideThen(() => {
      r.put(".gitignore", ".hench/\nsecret.env\nmade/\n");
      r.put("made/new.txt", "ignored\n");
    }, ["made/new.txt"]);
    r.remove("made");
    r.git("checkout", "-q", "--", ".");
    await asideThen(() => { r.put("made", "a file\n"); }, ["made"]);
  });

  it("when a file changes between the check and the write", async () => {
    const id = await save();
    doStep(r);
    const { aside } = await points(["set-aside", id]);
    const before = r.snapshot();
    let seen = 0;
    const refusal = await bringBack(r.dir, aside, {
      beforeFile: () => { if (++seen === 3) r.put("made/new.txt", "written meanwhile\n"); },
    }).then(() => undefined, (err) => err);
    expect(refusal).toMatchObject({ code: "changed-meanwhile", files: ["made/new.txt"] });
    r.remove("made");
    expect(asSeen(r.snapshot())).toEqual(asSeen(before));
  });

  it("when its copy was changed since", async () => {
    const id = await save();
    doStep(r);
    const { aside } = await points(["set-aside", id]);
    writeFileSync(join(r.savePointsDir(), aside, "files", "app.txt"), "tampered\n");
    const before = r.snapshot();
    expect(await points(["bring-back", aside])).toMatchObject({ ok: false, code: "copy-damaged", files: ["app.txt"] });
    expect(r.snapshot()).toEqual(before);
    expect(statSync(r.savePointsDir()).isDirectory()).toBe(true);
  });
});
