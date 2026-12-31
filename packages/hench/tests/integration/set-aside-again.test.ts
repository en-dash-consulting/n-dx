import { afterEach, beforeEach, expect, it } from "vitest";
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

it("a step that is half brought back is not taken for the next step's work", async () => {
  leaveUnsavedWork(r);
  const first = await save();
  doStep(r);
  const stopped = r.snapshot();
  const { id: aside } = (await setAside(r.dir, first.id))!;
  const second = await save();
  await new Promise<void>((killed) => {
    void bringBack(r.dir, aside, { beforeIndex: () => new Promise<void>(() => { killed(); }) });
  });
  writeFileSync(join(r.savePointsDir(), ".lock-main"), String(spawnSync(process.execPath, ["-e", ""]).pid));
  const half = r.snapshot();

  const refusal = await refusalOf(setAside(r.dir, second.id));

  expect(refusal).toMatchObject({ code: "changed-meanwhile" });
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
