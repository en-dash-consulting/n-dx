import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeSavePoint, type BeforePoint } from "../../src/process/save-points.js";
import { bringBack, setAside } from "../../src/process/set-aside.js";
import { asSeen, copyRequestRepo, doStep, folderOf, leaveUnsavedWork, REQUEST, RequestRepo } from "../helpers/request-repo.js";

/** Setting aside and bringing back a second time, over a try that stopped half way, and where little is there yet. */

let r: RequestRepo;
let cleanup: string[];

beforeEach(() => {
  r = copyRequestRepo();
  cleanup = [r.root];
});
afterEach(() => { for (const dir of cleanup) rmSync(dir, { recursive: true, force: true }); });

const save = (dir = r.dir): Promise<BeforePoint> => makeSavePoint(dir, REQUEST);
const refusalOf = (act: Promise<unknown>): Promise<any> => act.then((done) => ({ done }), (err) => err);

/** `act` stopped for ever by one of its hooks, as a killed process leaves it. */
async function killed(act: (forever: () => Promise<void>) => Promise<unknown>): Promise<void> {
  await new Promise<void>((stopped, fail) => {
    act(() => new Promise<void>(() => { stopped(); })).then(() => { fail(new Error("it was not stopped")); }, fail);
  });
  writeFileSync(join(r.savePointsDir(), ".lock-main"), String(spawnSync(process.execPath, ["-e", ""]).pid));
}

const createdAt = (id: string): number => Date.parse(JSON.parse(r.saved(id, "list.json").toString()).createdAt);

it("a step that is half brought back is not taken for the next step's work", async () => {
  leaveUnsavedWork(r);
  const first = await save();
  doStep(r);
  const stopped = r.snapshot();
  const { id: aside } = (await setAside(r.dir, first.id))!;
  const second = await save();
  await killed((forever) => bringBack(r.dir, aside, { beforeIndex: forever }));
  const half = r.snapshot();

  const refusal = await refusalOf(setAside(r.dir, second.id));

  expect(refusal).toMatchObject({ code: "half-done" });
  expect(refusal.message).toContain(aside);
  expect(r.snapshot()).toEqual(half);
  expect(r.savedIds()).toEqual([first.id, second.id, aside].sort());
  await bringBack(r.dir, aside);
  expect(asSeen(r.snapshot())).toEqual(asSeen(stopped));
});

it("bringing back again stages what the step had staged, when it is not staged any more", async () => {
  leaveUnsavedWork(r);
  const { id } = await save();
  doStep(r);
  r.git("add", "-A");
  const stopped = r.snapshot();
  const { id: aside } = (await setAside(r.dir, id))!;
  const staging = r.git("diff", "--cached", "--name-only");
  await bringBack(r.dir, aside);
  expect(r.git("diff", "--cached", "--name-only")).not.toBe(staging);
  r.git("reset", "-q", "app.txt", "made/new.txt");

  await bringBack(r.dir, aside);

  expect(asSeen(r.snapshot())).toEqual(asSeen(stopped));
});

it("a step can be set aside and brought back in a repository where nothing was ever staged", async () => {
  const dir = mkdtempSync(join(tmpdir(), "set-aside-again-"));
  cleanup.push(dir);
  execFileSync("git", ["init", "-q", dir]);
  mkdirSync(join(dir, ".hench"));
  writeFileSync(join(dir, "mine.txt"), "the person's\n");
  const { id } = await save(dir);
  writeFileSync(join(dir, "new.txt"), "the step's\n");
  expect(existsSync(join(dir, ".git", "index"))).toBe(false);

  const aside = (await setAside(dir, id))!;

  expect(aside.left.map(({ path }) => path)).toEqual(["new.txt"]);
  expect(existsSync(join(dir, "new.txt"))).toBe(false);
  expect(readFileSync(join(dir, "mine.txt"), "utf-8")).toBe("the person's\n");
  await bringBack(dir, aside.id);
  expect(readFileSync(join(dir, "new.txt"), "utf-8")).toBe("the step's\n");
});

it("a file of the person's that goes away while a step is brought back is put back", async () => {
  leaveUnsavedWork(r);
  const { id } = await save();
  doStep(r);
  const { id: aside } = (await setAside(r.dir, id))!;
  const before = r.snapshot();

  const refusal = await refusalOf(bringBack(r.dir, aside, { beforeIndex: () => r.remove("notes.txt") }));

  expect(refusal).toMatchObject({ code: "changed-meanwhile", files: ["notes.txt"] });
  expect(refusal.message).toContain("everything was put back as it was");
  expect(folderOf(r.snapshot())).toEqual(folderOf(before));
});

it("and one n-dx has no copy of is named, and never called put back", async () => {
  leaveUnsavedWork(r);
  const { id } = await save();
  doStep(r);
  const { id: aside } = (await setAside(r.dir, id))!;
  r.put("later.txt", "written after the step was set aside\n");

  const refusal = await refusalOf(bringBack(r.dir, aside, { beforeIndex: () => r.remove("later.txt") }));

  expect(refusal).toMatchObject({ code: "not-undone", files: ["later.txt"] });
  expect(refusal.message).toContain("except of later.txt");
  expect(refusal.message).not.toContain("everything was put back");
});

it("a lock git left behind says that nothing was changed, and what to do about it", async () => {
  const { id } = await save();
  doStep(r);
  const stopped = r.snapshot();
  writeFileSync(join(r.commonDir(), "index.lock"), "");
  const refusal = await refusalOf(setAside(r.dir, id));
  rmSync(join(r.commonDir(), "index.lock"));
  expect(refusal).toMatchObject({ code: "git-busy" });
  expect(refusal.message).toContain("nothing was changed");
  expect(refusal.message).toContain("index.lock");
  expect(r.snapshot()).toEqual(stopped);
});

it("git never sees a file of n-dx's own while a step is set aside or brought back", async () => {
  leaveUnsavedWork(r);
  const { id } = await save();
  doStep(r);
  r.git("add", "app.txt");
  const seen: string[] = [];
  const look = (): void => { seen.push(r.git("status", "--porcelain", "--untracked-files=all", "--ignored")); };
  const aside = (await setAside(r.dir, id, { beforeReplace: look }))!;
  const out = seen.length;
  await bringBack(r.dir, aside.id, { beforeReplace: look });
  expect(out).toBeGreaterThan(0);
  expect(seen.length).toBeGreaterThan(out);
  expect(seen.filter((status) => status.includes(".ndx-"))).toEqual([]);
});

it("asked again after the person went on, it gives the same answer and leaves their new work", async () => {
  leaveUnsavedWork(r);
  const { id } = await save();
  doStep(r);
  const aside = (await setAside(r.dir, id))!;
  r.put("later.txt", "the person's new work\n");
  r.put("notes.txt", "the person's notes, and more\n");
  const before = r.snapshot();

  expect((await setAside(r.dir, id))!.id).toBe(aside.id);

  expect(r.snapshot()).toEqual(before);
  expect(r.savedIds()).toEqual([id, aside.id].sort());
});

describe("a file somebody changed after it was moved", () => {
  it("stays as they have it, the rest is put back, and the step can be set aside with it", async () => {
    leaveUnsavedWork(r);
    const { id } = await save();
    doStep(r);
    const stepsVersion = r.read("app.txt");

    const refusal = await refusalOf(setAside(r.dir, id, { beforeIndex: () => r.put("app.txt", "written meanwhile\n") }));

    const first = r.savedIds().find((one) => one !== id)!;
    expect(refusal).toMatchObject({ code: "changed-meanwhile", files: ["app.txt"] });
    expect(refusal.message).toMatch(/stay as they are now\. Everything else was put back/);
    expect(refusal.message).toContain(first);
    expect(r.read("made/new.txt")).toBe("the step's\n");
    expect(r.saved(first, "files", "app.txt").toString()).toBe(stepsVersion);

    const aside = (await setAside(r.dir, id))!;
    expect(aside.id).not.toBe(first);
    expect(aside.left.map(({ path }) => path)).toContain("app.txt");
    await bringBack(r.dir, aside.id);
    expect(r.read("app.txt")).toBe("written meanwhile\n");
    expect(r.savedIds()).toContain(first);
  });

  it("the same while a step is brought back, which works again once their change is undone", async () => {
    leaveUnsavedWork(r);
    const { id } = await save();
    doStep(r);
    const stepsVersion = r.read("app.txt");
    const aside = (await setAside(r.dir, id))!;

    const refusal = await refusalOf(bringBack(r.dir, aside.id, { beforeIndex: () => r.put("app.txt", "written meanwhile\n") }));

    expect(refusal).toMatchObject({ code: "changed-meanwhile", files: ["app.txt"] });
    expect(r.read("app.txt")).toBe("written meanwhile\n");
    expect(r.has("made/new.txt")).toBe(false);
    const again = await refusalOf(bringBack(r.dir, aside.id));
    expect(again).toMatchObject({ code: "files-differ", files: ["app.txt"] });
    expect(again.message).toContain("keep a copy of your changes elsewhere and undo them");
    expect(await save()).toMatchObject({ kind: "before" });
    r.git("checkout", "--", "app.txt");
    await bringBack(r.dir, aside.id);
    expect(r.read("app.txt")).toBe(stepsVersion);
  });
});

describe("after a try that was killed", () => {
  it("a file changed since is refused with a way on, and bringing back leaves it and names it", async () => {
    leaveUnsavedWork(r);
    const { id } = await save();
    doStep(r);
    const stopped = r.snapshot();
    await killed((forever) => setAside(r.dir, id, { beforeIndex: forever }));
    r.put("app.txt", "written since\n");
    r.put("later.txt", "new since\n");

    const refusal = await refusalOf(setAside(r.dir, id));
    expect(refusal).toMatchObject({ code: "changed-meanwhile" });
    expect([...refusal.files].sort()).toEqual(["app.txt", "later.txt"]);
    expect(refusal.message).toContain("Bring the step back");
    expect(refusal.message).not.toContain("while n-dx was working");

    const first = r.savedIds().find((one) => one !== id)!;
    expect((await bringBack(r.dir, first)).kept).toEqual(["app.txt"]);
    expect(r.read("app.txt")).toBe("written since\n");
    r.remove("later.txt");
    const { files } = r.snapshot();
    expect({ ...files, "app.txt": "" }).toEqual({ ...stopped.files, "app.txt": "" });
    expect((await setAside(r.dir, id))!.left.map(({ path }) => path)).toContain("app.txt");
  });

  it("no save point is made until that step is whole again, so the next one is not mixed with it", async () => {
    leaveUnsavedWork(r);
    const { id } = await save();
    doStep(r);
    await killed((forever) => setAside(r.dir, id, { beforeIndex: forever }));
    const aside = r.savedIds().find((one) => one !== id)!;

    const refusal = await refusalOf(save());

    expect(refusal).toMatchObject({ code: "half-done" });
    expect(refusal.message).toContain(aside);
    expect(r.savedIds()).toEqual([id, aside].sort());
    await setAside(r.dir, id);
    expect(await save()).toMatchObject({ kind: "before" });
  });
});

it.each([
  ["commit", "-qam", "all"], ["add", "-A"],
])("a file the person had staged in part does not stop it once it is committed whole: git %s", async (...args) => {
  leaveUnsavedWork(r);
  r.put("other.txt", "half\n");
  r.git("add", "other.txt");
  r.put("other.txt", "half\nand half\n");
  const { id } = await save();
  r.put("app.txt", "the step's\n");
  r.git(...args);
  if (args[0] === "add") r.git("commit", "-qm", "all");
  r.put("step.txt", "the step's\n");

  const aside = (await setAside(r.dir, id))!;

  expect(aside.left.map(({ path }) => path)).toEqual(["step.txt"]);
  expect(r.read("other.txt")).toBe("half\nand half\n");
  expect(r.git("status", "--porcelain", "other.txt")).toBe("");
});

it("bringing back names a file of the person's whose staging they changed since", async () => {
  leaveUnsavedWork(r);
  const { id } = await save();
  doStep(r);
  r.git("add", "-A");
  const { id: aside } = (await setAside(r.dir, id))!;
  r.put("notes.txt", "more notes\n");
  r.git("add", "notes.txt");

  expect((await bringBack(r.dir, aside)).kept).toEqual(["notes.txt"]);
  expect((await bringBack(r.dir, aside)).kept).toEqual(["notes.txt"]);
  expect(r.read("notes.txt")).toBe("more notes\n");
});

describe.each([
  ["a file became a folder", "conf", "conf/a.txt"], ["a folder became a file", "conf/a.txt", "conf"],
])("killed anywhere in a step in which %s", (_, was, is) => {
  it.each([
    ["setting aside", "the same command"], ["setting aside", "the opposite one"],
    ["bringing back", "the same command"], ["bringing back", "the opposite one"],
  ])("%s is finished by %s", async (act, by) => {
    r.put(was, "before\n");
    r.commit("conf");
    leaveUnsavedWork(r);
    const before = r.snapshot();
    const { id } = await save();
    r.remove("conf");
    r.put(is, "the step's\n");
    r.put("app.txt", "the step's\n");
    const stopped = r.snapshot();
    const isOut = act === "setting aside";

    // Each has moved one more of the three files. Every file is where it goes to at the last.
    for (const moved of [1, 2, 3]) {
      const last = (): string => r.savedIds().filter((one) => one !== id).sort((a, b) => createdAt(a) - createdAt(b)).at(-1)!;
      if (!isOut) await setAside(r.dir, id);
      let seen = 0;
      await killed((forever) => {
        const options = { beforeFile: () => (seen++ === moved ? forever() : undefined), beforeIndex: forever };
        return isOut ? setAside(r.dir, id, options) : bringBack(r.dir, last(), options);
      });
      expect(seen).toBe(Math.min(moved + 1, 3));
      if (isOut === (by === "the same command")) {
        await setAside(r.dir, id);
        expect(asSeen(r.snapshot())).toEqual(asSeen(before));
      }
      await bringBack(r.dir, last());
      expect(asSeen(r.snapshot())).toEqual(asSeen(stopped));
    }
  });
});

it("an ignore file at the top of a project with nothing else in it yet is the step's", async () => {
  const dir = mkdtempSync(join(tmpdir(), "set-aside-again-"));
  cleanup.push(dir);
  execFileSync("git", ["init", "-q", dir]);
  const { id } = await save(dir);
  writeFileSync(join(dir, ".gitignore"), "*\n");
  expect((await setAside(dir, id))!.left.map(({ path }) => path)).toEqual([".gitignore"]);
  expect(existsSync(join(dir, ".gitignore"))).toBe(false);
});

describe("a folder with an ignore file of its own, as pytest and other tools make for their cache", () => {
  it("stays like all ignored files, and does not stop the step from going aside", async () => {
    leaveUnsavedWork(r);
    const before = r.snapshot();
    const { id } = await save();
    doStep(r);
    r.put(".pytest_cache/.gitignore", "# Created by pytest automatically.\n*\n");
    r.put(".pytest_cache/v/cache/lastfailed", "{}\n");
    r.put(".pytest_cache/README.md", "a cache\n");
    const stopped = r.snapshot();
    const isCache = (path: string): boolean => path.startsWith(".pytest_cache/");
    const without = ({ files }: { files: Record<string, string> }): object =>
      Object.fromEntries(Object.entries(files).filter(([path]) => !isCache(path)));

    const aside = (await setAside(r.dir, id))!;

    expect(aside.left.map(({ path }) => path).filter(isCache)).toEqual([]);
    expect(r.read(".pytest_cache/v/cache/lastfailed")).toBe("{}\n");
    expect(r.snapshot()).toMatchObject({ index: before.index, status: before.status });
    expect(without(r.snapshot())).toEqual(without(before));
    await bringBack(r.dir, aside.id);
    expect(asSeen(r.snapshot())).toEqual(asSeen(stopped));
  });

  it.each([
    ["with a file git tracks", () => { r.put("src/a.txt", "a\n"); r.commit("src"); }],
    ["with an unsaved file of the person's", () => { r.put("src/mine.txt", "mine\n"); }],
    ["that was the person's and empty", () => { mkdirSync(r.at("src/later"), { recursive: true }); }],
  ])("but in a folder %s it is the step's, and what it hides is named", async (_, prepare) => {
    prepare();
    const { id } = await save();
    r.put("src/.gitignore", "*\n");
    r.put("src/hidden.txt", "the step's\n");
    const stopped = r.snapshot();
    expect(await refusalOf(setAside(r.dir, id))).toMatchObject({ code: "in-the-way", files: ["src/hidden.txt"] });
    expect(asSeen(r.snapshot())).toEqual(asSeen(stopped));
  });
});
