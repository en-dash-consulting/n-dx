import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { spawnSync } from "node:child_process";
import {
  chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hermeticEnv } from "../../../../tests/hermetic-harness.mjs";
import { cmdSavePoints } from "../../src/cli/commands/save-points.js";
import { makeSavePoint, readSavePoints } from "../../src/process/save-points.js";
import { bringBack, setAside } from "../../src/process/set-aside.js";
import { asSeen, copyRequestRepo, doStep, folderOf, RequestRepo, REQUEST } from "../helpers/request-repo.js";

/**
 * Save points keep to the folder they were made in: nothing staged is dropped,
 * nothing git ignores is copied or replaced, and no other copy of the project
 * takes one for its own.
 */

const REMOVAL = { recursive: true, force: true, maxRetries: 10, retryDelay: 100 };
const CLI = join(import.meta.dirname, "../../dist/cli/index.js");

let r: RequestRepo;
let printed: string[];
let cleanup: string[];

beforeEach(() => {
  r = copyRequestRepo();
  cleanup = [r.root];
  printed = [];
  vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => { printed.push(args.join(" ")); });
});
afterEach(() => {
  vi.restoreAllMocks();
  process.exitCode = 0;
  for (const dir of cleanup) rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const tempDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "own-folder-"));
  cleanup.push(dir);
  return dir;
};
async function points(args: string[], flags: Record<string, string> = {}, dir = r.dir): Promise<any> {
  printed = [];
  await cmdSavePoints([...args, dir], { format: "json", ...flags });
  return JSON.parse(printed.join("\n"));
}
const save = async (dir = r.dir): Promise<string> => (await makeSavePoint(dir, REQUEST)).id;
const refusalOf = (act: Promise<unknown>): Promise<any> => act.then((done) => ({ done }), (err) => err);

describe("1. what is staged and no part of the step stays staged", () => {
  it.each([["fresh", "fresh/new"], ["fresh/new", "fresh"]])("when %s comes back and %s is staged", async (steps, theirs) => {
    const id = await save();
    r.put(steps, "the step's\n");
    r.git("add", steps);
    const aside = await setAside(r.dir, id);
    r.put(theirs, "the person's\n");
    r.git("add", theirs);
    rmSync(r.at("fresh"), REMOVAL);
    const before = r.snapshot();

    const refusal = await refusalOf(bringBack(r.dir, aside!.id));

    expect(refusal).toMatchObject({ code: "in-the-way", files: [theirs] });
    expect(asSeen(r.snapshot())).toEqual(asSeen(before));

    r.git("rm", "-q", "--cached", theirs);
    await bringBack(r.dir, aside!.id);
    expect(r.read(steps)).toBe("the step's\n");
    expect(r.git("diff", "--cached", "--name-only").trim()).toBe(steps);
  });
});

describe("2. a file that left git and is ignored now", () => {
  beforeEach(() => {
    r.put("settings.env", "a placeholder\n");
    r.commit("settings");
  });
  const untrack = (): void => {
    r.put(".gitignore", `${r.read(".gitignore")}settings.env\n`);
    r.git("rm", "-q", "--cached", "settings.env");
    r.put("settings.env", "a real password\n");
  };
  /** Files n-dx keeps that hold it. */
  const kept = (): string[] => readdirSync(r.savePointsDir(), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name))
    .filter((path) => readFileSync(path, "utf-8").includes("a real password"));

  it("before the step: it is not in the save point, and the step goes and comes back around it", async () => {
    untrack();
    const before = r.snapshot();
    const id = await save();
    expect(kept()).toEqual([]);
    doStep(r);
    const stopped = r.snapshot();

    const aside = await setAside(r.dir, id);

    expect(folderOf(r.snapshot())).toEqual(folderOf(before));
    r.put("settings.env", "a real password, and another\n");
    await bringBack(r.dir, aside!.id);
    expect(r.read("settings.env")).toBe("a real password, and another\n");
    r.put("settings.env", "a real password\n");
    expect(asSeen(r.snapshot())).toEqual(asSeen(stopped));
    expect(kept()).toEqual([]);
  });

  it("during the step: nothing is changed, and it is named", async () => {
    const id = await save();
    doStep(r);
    untrack();
    const stopped = r.snapshot();

    expect(await refusalOf(setAside(r.dir, id))).toMatchObject({ code: "in-the-way", files: ["settings.env"] });

    expect(asSeen(r.snapshot())).toEqual(asSeen(stopped));
    expect(kept()).toEqual([]);
    expect(r.savedIds()).toEqual([id]);
  });

  it("and that the step made git follow again: nothing is changed or copied, and it is named", async () => {
    untrack();
    const id = await save();
    r.git("add", "-f", "settings.env");
    const stopped = r.snapshot();

    expect(await refusalOf(setAside(r.dir, id))).toMatchObject({ code: "files-differ", files: ["settings.env"] });

    expect(asSeen(r.snapshot())).toEqual(asSeen(stopped));
    expect(kept()).toEqual([]);
  });
});

describe("3. a save point is of the worktree it was made in", () => {
  let at: string;
  let there: RequestRepo;
  const add = (): void => {
    r.git("worktree", "add", "-q", "--force", "-B", "side", at);
    there = new RequestRepo(at);
  };
  beforeEach(() => {
    at = join(tempDir(), "linked");
    add();
  });
  const editList = (id: string, change: object): void => {
    const file = join(r.savePointsDir(), id, "list.json");
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf-8")), ...change }));
  };

  it("and not of a new one by the same name in the same place, which a half-done step does not block either", async () => {
    const id = await save(at);
    doStep(there);
    const aside = await setAside(at, id);
    editList(aside!.id, { finished: false });
    r.git("worktree", "remove", "--force", at);
    add();
    there.put("app.txt", "the person's\n");

    expect(await refusalOf(setAside(at, id))).toMatchObject({ code: "other-folder" });
    expect(await refusalOf(bringBack(at, aside!.id))).toMatchObject({ code: "other-folder" });
    expect(there.read("app.txt")).toBe("the person's\n");
    await save(at);
  });

  it.each(["git worktree move", "a move and a repair", "the main folder renamed"])("also after %s", async (how) => {
    const id = await save(at);
    const main = await save();
    doStep(there);
    let now = join(tempDir(), "elsewhere");
    if (how === "git worktree move") r.git("worktree", "move", at, now);
    else if (how === "a move and a repair") {
      renameSync(at, now);
      r.git("worktree", "repair", now);
    } else {
      now = at;
      const root = join(tempDir(), "renamed");
      renameSync(r.root, root);
      r = new RequestRepo(root);
      r.git("worktree", "repair", at);
      expect((await points(["list"])).savePoints.find((one: any) => one.id === main).here).toBe(true);
    }

    const aside = await setAside(now, id);

    expect(aside!.left).toHaveLength(3);
    await bringBack(now, aside!.id);
    expect(new RequestRepo(now).read("made/new.txt")).toBe("the step's\n");
  });

  it("from before there was a mark: when it names this folder, and not when it names another", async () => {
    const id = await save(at);
    editList(id, { worktree: "worktrees/linked" });
    doStep(there);
    const aside = await setAside(at, id);
    // Asked again, the same answer: the two are still taken for one pair.
    expect((await setAside(at, id))!.id).toBe(aside!.id);
    await bringBack(at, aside!.id);

    editList(id, { folder: join(tempDir(), "linked") });
    expect(await refusalOf(setAside(at, id))).toMatchObject({ code: "other-folder" });
  });
});

it("4. a project in a folder whose name starts with two dots is not the whole repository", async () => {
  r.put("..scratch/a.txt", "a\n");
  r.commit("a project in a folder");
  const project = new RequestRepo(r.root, r.at("..scratch"));
  const id = await save(project.dir);
  project.put("a.txt", "the step's\n");
  r.put("keep.txt", "the person's, outside the project\n");

  const aside = await setAside(project.dir, id);

  expect(aside!.left.map(({ path }) => path)).toEqual(["..scratch/a.txt"]);
  expect(r.read("keep.txt")).toBe("the person's, outside the project\n");
});

describe("5. names every JavaScript object has", () => {
  const NAMES = ["constructor", "toString", "__proto__", "hasOwnProperty"];

  it.each([
    ["files", NAMES],
    ["folders", NAMES.map((name) => `${name}/a.txt`)],
  ])("as %s, the person's and the step's, go and come back", async (_, paths) => {
    const [theirs, steps] = [[paths[0]!, paths[2]!], [paths[1]!, paths[3]!]];
    for (const path of paths) r.put(path, "committed\n");
    r.commit("odd names");
    for (const path of theirs) r.put(path, "the person's\n");
    const before = r.snapshot();
    const id = await save();
    for (const path of steps) r.put(path, "the step's\n");
    const stopped = r.snapshot();

    const aside = await setAside(r.dir, id);
    expect(aside!.left.map(({ path }) => path)).toEqual([...steps].sort());
    expect(folderOf(r.snapshot())).toEqual(folderOf(before));
    await bringBack(r.dir, aside!.id);
    expect(asSeen(r.snapshot())).toEqual(asSeen(stopped));
  });

  it.each(NAMES)("as the step's new %s, a file and then a folder", async (name) => {
    for (const path of [name, `${name}/deep/a.txt`]) {
      const before = r.snapshot();
      const id = await save();
      r.put(path, "the step's\n");
      const stopped = r.snapshot();
      const aside = await setAside(r.dir, id);
      expect(folderOf(r.snapshot())).toEqual(folderOf(before));
      await bringBack(r.dir, aside!.id);
      expect(asSeen(r.snapshot())).toEqual(asSeen(stopped));
      await setAside(r.dir, id);
    }
  });

  it.skipIf(process.platform === "win32")("keep the permission bits a list has for them", async () => {
    r.put("__proto__/a.txt", "committed\n");
    r.commit("odd names");
    chmodSync(r.at("__proto__/a.txt"), 0o600);
    chmodSync(r.at("__proto__"), 0o700);
    const id = await save();
    rmSync(r.at("__proto__"), REMOVAL);

    await setAside(r.dir, id);

    expect([r.at("__proto__/a.txt"), r.at("__proto__")].map((path) => statSync(path).mode & 0o777)).toEqual([0o600, 0o700]);
    for (const { modes, marked, spelled } of await readSavePoints(r.dir)) {
      expect([modes, marked, spelled].map((list) => "constructor" in list)).toEqual([false, false, false]);
    }
  });
});

describe("6. every refusal is an answer, wherever it is asked from", () => {
  const ask = (cwd: string, ...args: string[]): any => {
    const { stdout, status } = spawnSync(process.execPath, [CLI, "save-points", ...args, "--format=json"], {
      cwd, encoding: "utf-8", env: hermeticEnv(),
    });
    return { ...JSON.parse(stdout), status };
  };

  it("for a command there is not", () => {
    const plain = tempDir();
    for (const cwd of [r.dir, plain]) {
      for (const args of [["frob"], ["frob", "."], ["frob", plain], []]) {
        expect(ask(cwd, ...args)).toMatchObject({ ok: false, code: "usage", files: [], status: 1 });
      }
    }
  });

  it("for a folder that is not set up, a repository or not", () => {
    mkdirSync(r.at("inside"));
    for (const dir of [tempDir(), r.at("inside")]) {
      for (const args of [["list"], ["save", "--for=a"], ["set-aside", "an-id"], ["bring-back", "an-id"], ["delete", "an-id", "--yes"]]) {
        const answer = ask(dir, ...args);
        expect(answer).toMatchObject({ ok: false, code: "not-set-up", files: [], status: 1 });
        expect(answer.said).toContain("n-dx init");
      }
      expect(existsSync(join(dir, ".hench"))).toBe(false);
    }
  });
});
