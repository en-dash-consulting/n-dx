import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, linkSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { asRefusal } from "../../src/process/save-point-refusal.js";
import { aloneInFolder, deleteSavePoint, makeSavePoint, savePointWorkRefusal } from "../../src/process/save-points.js";
import { bringBack, setAside } from "../../src/process/set-aside.js";
import { asSeen, copyRequestRepo, doStep, folderOf, lines, REQUEST, RequestRepo } from "../helpers/request-repo.js";

/** What a folder, git and a killed process can put in the way of setting a step aside. */

const posix = process.platform !== "win32";
const readsAll = !posix || process.getuid?.() === 0;

let r: RequestRepo;
let unlock: string[];

beforeEach(() => {
  r = copyRequestRepo();
  unlock = [];
});
afterEach(() => {
  for (const path of unlock) chmodSync(path, 0o755);
  rmSync(r.root, { recursive: true, force: true });
});

const save = async (): Promise<string> => (await makeSavePoint(r.dir, REQUEST)).id;
const refusalOf = (act: Promise<unknown>): Promise<any> => act.then((done) => ({ done }), (err) => err);
/** The number of a process that has ended. */
const deadPid = (): number => spawnSync(process.execPath, ["-e", ""]).pid;
const lockPath = (): string => join(r.savePointsDir(), ".lock-main");

/** Set the step aside, compare with before it, bring it back and compare with after it. */
async function comesAndGoes(step: () => void): Promise<string[]> {
  const before = r.snapshot();
  const id = await save();
  step();
  const stopped = r.snapshot();
  const aside = await setAside(r.dir, id);
  expect(folderOf(r.snapshot())).toEqual(folderOf(before));
  await bringBack(r.dir, aside!.id);
  expect(asSeen(r.snapshot())).toEqual(asSeen(stopped));
  return aside!.left.map(({ path }) => path);
}

/** Set aside up to the file `at`, or up to git's index, as a process killed there leaves it. */
async function killedAt(id: string, at: number | "the index"): Promise<void> {
  let seen = 0;
  await new Promise<void>((stopped) => {
    const forever = (): Promise<void> => new Promise<void>(() => { stopped(); });
    void setAside(r.dir, id, { beforeFile: () => (seen++ === at ? forever() : undefined), beforeIndex: forever });
  });
  writeFileSync(lockPath(), String(deadPid()));
}

describe("a file of the step's is never lost", () => {
  it.skipIf(readsAll)("when its emptied folder cannot be removed: the folder stays, and the file comes back", async () => {
    const id = await save();
    r.put("closed/made/new.txt", "the step's\n");
    chmodSync(r.at("closed"), 0o555);
    unlock.push(r.at("closed"));

    const aside = await setAside(r.dir, id);

    expect(aside!.left.map(({ path }) => path)).toEqual(["closed/made/new.txt"]);
    expect(r.has("closed/made/new.txt")).toBe(false);
    expect(r.git("status", "--porcelain")).toBe("");
    await bringBack(r.dir, aside!.id);
    expect(r.read("closed/made/new.txt")).toBe("the step's\n");
  });

  it("when git ignores it by a rule of the step's own: nothing is changed, and its folder is named once", async () => {
    const id = await save();
    r.put(".gitignore", `${r.read(".gitignore")}dist/\n*.tmp\n`);
    r.put("dist/a.js", "a\n");
    r.put("dist/deep/b.js", "b\n");
    r.put("left.tmp", "c\n");
    const stopped = r.snapshot();

    const refusal = await refusalOf(setAside(r.dir, id));

    expect(refusal).toMatchObject({ code: "in-the-way" });
    expect([...refusal.files].sort()).toEqual(["dist/", "left.tmp"]);
    expect(asSeen(r.snapshot())).toEqual(asSeen(stopped));
  });

  it("when the step took it out of git and made git ignore it", async () => {
    r.put("dist/x.js", "x\n");
    r.commit("dist");
    expect(await comesAndGoes(() => {
      r.git("rm", "-q", "--cached", "dist/x.js");
      r.put(".gitignore", `${r.read(".gitignore")}dist/\n`);
    })).toEqual([".gitignore", "dist/x.js"]);
  });
});

describe("git's copy is written as git writes it", () => {
  it.skipIf(!posix)("with a filter named by its place in the project", async () => {
    r.put("tools/smudge.sh", "#!/bin/sh\ntr A-Z a-z\n");
    chmodSync(r.at("tools/smudge.sh"), 0o755);
    r.put(".gitattributes", "filtered.txt filter=case\n");
    r.git("config", "filter.case.clean", "tr a-z A-Z");
    r.git("config", "filter.case.smudge", "./tools/smudge.sh");
    r.put("filtered.txt", "one\n");
    r.commit("filter");
    expect(await comesAndGoes(() => { r.put("filtered.txt", "the step's\n"); })).toEqual(["filtered.txt"]);
  });

  it("or not at all, when its filter fails", async () => {
    r.put(".gitattributes", "filtered.txt filter=case\n");
    r.git("config", "filter.case.clean", "cat");
    r.put("filtered.txt", "one\n");
    r.commit("filter");
    const id = await save();
    r.put("filtered.txt", "the step's\n");
    r.git("config", "filter.case.smudge", "exit 3 #");
    const stopped = r.snapshot();

    expect(asRefusal(await refusalOf(setAside(r.dir, id)))).toMatchObject({
      code: "not-saved", files: ["filtered.txt"], message: "Git could not write its own version of the step's files, so nothing was changed.",
    });

    expect(asSeen(r.snapshot())).toEqual(asSeen(stopped));
    expect(r.savedIds()).toEqual([id]);
  });

  it("by unsaved attributes in a folder above the project", async () => {
    r.put("app/a.txt", "one\ntwo\n");
    r.commit("a project in a folder");
    const above = r;
    above.put(".gitattributes", "*.txt text eol=crlf\n");
    above.remove("app/a.txt");
    above.git("checkout", "--", "app/a.txt");
    expect(above.read("app/a.txt")).toBe("one\r\ntwo\r\n");
    r = new RequestRepo(above.root, above.at("app"));
    expect(await comesAndGoes(() => { r.put("a.txt", "the step's\r\n"); })).toEqual(["app/a.txt"]);
  });
});

describe("files with a conflict that is not resolved", () => {
  /** An edit that was stashed and does not go with the commit made since. */
  function stashAnEdit(): void {
    r.put("other.txt", lines("other", { 3: "stashed" }));
    r.git("stash", "--quiet");
    r.put("other.txt", lines("other", { 3: "committed since" }));
    r.commit("since", "other.txt");
  }
  const popIt = (): void => {
    expect(() => r.git("stash", "pop")).toThrow();
    expect(r.git("ls-files", "-u")).not.toBe("");
  };

  it("go with the step that made it and come back with every version git had", async () => {
    stashAnEdit();
    expect(await comesAndGoes(() => {
      popIt();
      r.put("made.txt", "the step's\n");
    })).toEqual(["made.txt", "other.txt"]);
  });

  it("stay as they are when they were there before the step, or came while it was set aside", async () => {
    stashAnEdit();
    const id = await save();
    r.put("made.txt", "the step's\n");
    const aside = await setAside(r.dir, id);
    popIt();
    const unresolved = folderOf(r.snapshot());
    expect((await bringBack(r.dir, aside!.id)).kept).toEqual([]);
    expect(r.read("made.txt")).toBe("the step's\n");
    expect(r.git("ls-files", "-u")).toBe(r.git("ls-files", "-u", "other.txt"));
    r.remove("made.txt");
    expect(folderOf(r.snapshot())).toEqual(unresolved);
    expect(await comesAndGoes(() => r.put("made.txt", "another step's\n"))).toEqual(["made.txt"]);
  });
});

describe("after a setting aside was killed", () => {
  it.each([0, 1, 2, 3, "the index"] as const)("before %s, doing it again finishes it, and so does bringing back", async (at) => {
    const before = r.snapshot();
    const id = await save();
    doStep(r);
    r.put("made/other.txt", "the step's\n");
    r.git("add", "app.txt");
    const stopped = r.snapshot();
    await killedAt(id, at);
    const [aside] = r.savedIds().filter((one) => one !== id);

    await bringBack(r.dir, aside!);
    expect(asSeen(r.snapshot())).toEqual(asSeen(stopped));

    await killedAt(id, at);
    await setAside(r.dir, id);
    expect(asSeen(r.snapshot())).toEqual(asSeen(before));
  });

  it("a commit made since is not undone: it is refused, and bringing back first is the way", async () => {
    const id = await save();
    doStep(r);
    await killedAt(id, 0);
    r.git("commit", "-qm", "kept after all", "--", "app.txt");
    const between = r.snapshot();

    expect(await refusalOf(setAside(r.dir, id))).toMatchObject({ code: "changed-meanwhile", files: ["app.txt"] });

    expect(asSeen(r.snapshot())).toEqual(asSeen(between));
    const aside = r.savedIds().find((one) => one !== id)!;
    await bringBack(r.dir, aside);
    expect(asSeen(r.snapshot())).toEqual(asSeen(between));
    const again = await setAside(r.dir, id);
    expect(again!.left.map(({ path }) => path)).toEqual(["made/new.txt", "run.sh"]);
    expect(r.read("app.txt")).toBe(lines("app", { 5: "the step's" }));
  });

  it("its own lock on git's index is removed by the next try, and one of git's is not", async () => {
    const before = r.snapshot();
    const id = await save();
    doStep(r);
    r.git("add", "app.txt");
    await killedAt(id, "the index");
    const [index, lock] = [join(r.commonDir(), "index"), join(r.commonDir(), "index.lock")];
    writeFileSync(lock, "");
    expect(await refusalOf(setAside(r.dir, id))).toMatchObject({ code: "git-busy" });
    expect(existsSync(lock)).toBe(true);
    rmSync(lock);

    const scratch = join(r.commonDir(), `hench-commit-${deadPid()}-killed`);
    mkdirSync(scratch);
    copyFileSync(index, join(scratch, "index"));
    linkSync(join(scratch, "index"), lock);
    await setAside(r.dir, id);

    expect(existsSync(lock)).toBe(false);
    expect(existsSync(scratch)).toBe(false);
    expect(asSeen(r.snapshot())).toEqual(asSeen(before));
  });

  it("of several tries at the same moment one works, and the others are refused", async () => {
    await save();
    writeFileSync(lockPath(), String(deadPid()));
    // The one that gets in stays until each of the eight got in or was refused.
    let [inside, refused] = [0, 0];
    let allAnswered!: () => void;
    const answers = new Promise<void>((resolve) => { allAnswered = resolve; });
    const answered = (): void => { if (inside + refused === 8) allAnswered(); };
    await Promise.all(Array.from({ length: 8 }, () => aloneInFolder(r.dir, async () => {
      inside++;
      answered();
      await answers;
    }).catch((err) => {
      expect(err).toMatchObject({ code: "build-running" });
      refused++;
      answered();
    })));
    expect([inside, refused]).toEqual([1, 7]);
    expect(existsSync(lockPath())).toBe(false);
  });
});

it("while a step is set aside, no build starts and no save point is made or deleted", async () => {
  const id = await save();
  expect(await savePointWorkRefusal(r.dir)).toBeUndefined();
  await aloneInFolder(r.dir, async () => {
    expect(await savePointWorkRefusal(r.dir)).toMatch(/^n-dx is already working .*\.$/);
    expect(await refusalOf(makeSavePoint(r.dir, REQUEST))).toMatchObject({ code: "build-running" });
    expect(await refusalOf(deleteSavePoint(r.dir, id))).toMatchObject({ code: "build-running" });
  });
  expect(r.savedIds()).toEqual([id]);
  expect(await savePointWorkRefusal(r.dir)).toBeUndefined();
});
