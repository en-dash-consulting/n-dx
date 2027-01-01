import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { appendFileSync, rmSync } from "node:fs";
import { makeSavePoint } from "../../src/process/save-points.js";
import { bringBack, setAside } from "../../src/process/set-aside.js";
import { asSeen, copyRequestRepo, doStep, folderOf, type RequestRepo, REQUEST } from "../helpers/request-repo.js";

/**
 * `git rm --cached .env` and a line in `.gitignore` is how people stop tracking
 * a file. Whoever does that, and whenever: a file nobody wrote to is no reason
 * to refuse setting a step aside.
 */

let r: RequestRepo;

beforeEach(() => {
  r = copyRequestRepo();
  r.put("settings.json", "{}\n");
  r.put("conf/a.json", "{}\n");
  r.put("conf/b.json", "{}\n");
  r.commit("settings");
});
afterEach(() => rmSync(r.root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

const save = async (): Promise<string> => (await makeSavePoint(r.dir, REQUEST)).id;
const refusalOf = (act: Promise<unknown>): Promise<any> => act.then((done) => ({ done }), (err) => err);
/** Stop tracking a file or a folder, and have git ignore it. The file stays as it is. */
function untrack(path: string, ignoreFile = ".gitignore"): void {
  r.git("rm", "-rqf", "--cached", "--", path);
  appendFileSync(r.at(ignoreFile), `${path}\n`);
}

/** Set the step aside, bring it back and set it aside again, each time with the folder as it was. */
async function goesBothWays(before: ReturnType<typeof r.snapshot>, id: string, files: string[]): Promise<void> {
  const stopped = r.snapshot();
  const aside = await setAside(r.dir, id);
  expect(aside!.left.map(({ path }) => path)).toEqual(files);
  expect(folderOf(r.snapshot())).toEqual(folderOf(before));
  await bringBack(r.dir, aside!.id);
  expect(asSeen(r.snapshot())).toEqual(asSeen(stopped));
  await setAside(r.dir, id);
  expect(folderOf(r.snapshot())).toEqual(folderOf(before));
}

describe("the step stops tracking a file with an edit of the person's", () => {
  const EDITS: Array<[string, () => void]> = [
    ["unsaved", () => r.put("settings.json", "the person's\n")],
    ["staged", () => { r.put("settings.json", "the person's\n"); r.git("add", "settings.json"); }],
    ["staged, with another on top", () => {
      r.put("settings.json", "staged\n");
      r.git("add", "settings.json");
      r.put("settings.json", "the person's\n");
    }],
  ];

  it.each(EDITS)("%s: the step goes, and the file keeps its edit and gets its entry back", async (_, edit) => {
    edit();
    const before = r.snapshot();
    const id = await save();
    doStep(r);
    untrack("settings.json");

    await goesBothWays(before, id, [".gitignore", "app.txt", "made/new.txt", "run.sh"]);
  });

  it("in a whole folder it stops tracking", async () => {
    r.put("conf/a.json", "the person's\n");
    const before = r.snapshot();
    const id = await save();
    untrack("conf");

    await goesBothWays(before, id, [".gitignore", "conf/b.json"]);
  });

  it("and writes to it: nothing is changed, and it is named as different", async () => {
    r.put("settings.json", "the person's\n");
    const id = await save();
    untrack("settings.json");
    r.put("settings.json", "the step's\n");
    const stopped = r.snapshot();

    const refusal = await refusalOf(setAside(r.dir, id));

    expect(refusal).toMatchObject({ code: "files-differ", files: ["settings.json"] });
    expect(refusal.message).toMatch(/they are different now/);
    expect(asSeen(r.snapshot())).toEqual(asSeen(stopped));
  });
});

describe("the person stopped tracking a file before the step, and nobody wrote to it", () => {
  it.each([
    ["a file", "settings.json", ".gitignore"],
    ["a file, ignored in this clone only", "settings.json", ".git/info/exclude"],
    ["a folder", "conf", ".gitignore"],
  ])("%s: the step goes, and the staged removal stays", async (_, path, ignoreFile) => {
    untrack(path, ignoreFile);
    const before = r.snapshot();
    const id = await save();
    doStep(r);

    await goesBothWays(before, id, ["app.txt", "made/new.txt", "run.sh"]);
  });

  it("with other line ends than git has", async () => {
    untrack("settings.json");
    r.put("settings.json", "{}\r\n");
    const before = r.snapshot();
    const id = await save();
    doStep(r);

    await goesBothWays(before, id, ["app.txt", "made/new.txt", "run.sh"]);
  });

  it("one of a folder was edited as well", async () => {
    untrack("conf");
    r.put("conf/a.json", "a real password\n");
    const before = r.snapshot();
    const id = await save();
    doStep(r);

    await goesBothWays(before, id, ["app.txt", "made/new.txt", "run.sh"]);
  });

  it("and the step commits the removal: what it left unsaved goes", async () => {
    untrack("settings.json");
    const id = await save();
    r.commit("stop tracking the settings", ".gitignore");
    r.put("app.txt", "the step's\n");

    const aside = await setAside(r.dir, id);

    expect(aside!.left.map(({ path }) => path)).toEqual(["app.txt"]);
    expect(r.read("settings.json")).toBe("{}\n");
    expect(r.git("status", "--porcelain")).toBe("");
  });

  it("the step writes to it: nothing is changed, and it is named as different", async () => {
    untrack("settings.json");
    const id = await save();
    doStep(r);
    r.put("settings.json", "the step's\n");
    const stopped = r.snapshot();

    const refusal = await refusalOf(setAside(r.dir, id));

    expect(refusal).toMatchObject({ code: "files-differ", files: ["settings.json"] });
    expect(refusal.message).toMatch(/they are different now/);
    expect(asSeen(r.snapshot())).toEqual(asSeen(stopped));
    r.put("settings.json", "{}\n");
    expect((await setAside(r.dir, id))!.left).toHaveLength(3);
  });
});
