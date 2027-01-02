import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import {
  chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync,
  utimesSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RefusalCode } from "../../src/process/save-point-refusal.js";
import { deleteSavePoint, makeSavePoint, type BeforePoint } from "../../src/process/save-points.js";
import { bringBack, setAside, type SetAsideOptions } from "../../src/process/set-aside.js";
import { asSeen, copyRequestRepo, doStep, folderOf, leaveUnsavedWork, lines, REQUEST, RequestRepo } from "../helpers/request-repo.js";
import { symlinksSupported } from "../helpers/symlinks.js";

/**
 * Setting a step aside looks at every unsaved file of the person's before it
 * says that it worked. The numbers are those of the task (bb64df4c).
 */

const posix = process.platform !== "win32";

let r: RequestRepo;
let cleanup: string[];

beforeEach(() => {
  r = copyRequestRepo();
  cleanup = [r.root];
});
afterEach(() => { for (const dir of cleanup) rmSync(dir, { recursive: true, force: true }); });

const save = (dir = r.dir): Promise<BeforePoint> => makeSavePoint(dir, REQUEST);
const refusalOf = (act: Promise<unknown>): Promise<any> => act.then((done) => ({ done }), (err) => err);
const tempDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "set-aside-look-"));
  cleanup.push(dir);
  return dir;
};
/** Whether this disk opens a file by its name in another case, or with its accents written another way. */
const ignoresCase = (): boolean => existsSync(r.at("APP.TXT"));
const ignoresForm = (): boolean => {
  writeFileSync(r.at("é.probe"), "");
  const does = existsSync(r.at("é.probe"));
  rmSync(r.at("é.probe"));
  return does;
};
const deadPid = (): number => spawnSync(process.execPath, ["-e", ""]).pid;

/** `act` stopped for ever by one of its hooks, as a killed process leaves it. */
async function killed(act: (forever: () => Promise<void>) => Promise<unknown>): Promise<void> {
  await new Promise<void>((stopped) => { void act(() => new Promise<void>(() => { stopped(); })); });
  writeFileSync(join(r.savePointsDir(), ".lock-main"), String(deadPid()));
}

/** A step that is refused: the files are named, and the folder, the index file and every ref are as they were. */
async function isRefused(
  step: () => void, files: string[], code: RefusalCode = "files-differ", options: SetAsideOptions = {},
): Promise<any> {
  const { id } = await save();
  step();
  const stopped = r.snapshot();
  const refusal = await refusalOf(setAside(r.dir, id, options));
  expect(refusal).toMatchObject({ code });
  expect([...refusal.files].sort()).toEqual([...files].sort());
  expect(r.snapshot()).toEqual(stopped);
  return refusal;
}

/** A step that goes aside and comes back, with the folder and the index as before it and as after it. */
async function goesAsideAndComesBack(step: () => void): Promise<string[]> {
  const before = r.snapshot();
  const { id } = await save();
  step();
  const stopped = r.snapshot();
  const aside = await setAside(r.dir, id);
  expect(folderOf(r.snapshot())).toEqual(folderOf(before));
  await bringBack(r.dir, aside!.id);
  expect(asSeen(r.snapshot())).toEqual(asSeen(stopped));
  return aside!.left.map(({ path }) => path);
}

describe("the rule: it worked only when every file of the person's was looked at", () => {
  it("a walk that breaks one of them is refused, with everything back", async () => {
    leaveUnsavedWork(r);
    const { id } = await save();
    doStep(r);
    r.git("add", "app.txt");
    const stopped = r.snapshot();

    const refusal = await refusalOf(setAside(r.dir, id, { beforeIndex: () => r.remove("notes.txt") }));

    expect(refusal).toMatchObject({ code: "files-differ", files: ["notes.txt"] });
    expect(refusal.message).toContain("still in the save point");
    expect(r.snapshot()).toEqual(stopped);
  });

  it("and one that is different is named, never written over", async () => {
    leaveUnsavedWork(r);
    const { id } = await save();
    doStep(r);
    const stopped = r.snapshot();

    const refusal = await refusalOf(setAside(r.dir, id, { beforeIndex: () => r.put("other.txt", "edited meanwhile\n") }));

    expect(refusal).toMatchObject({ code: "files-differ", files: ["other.txt"] });
    expect(r.read("other.txt")).toBe("edited meanwhile\n");
    r.put("other.txt", lines("other", { 18: "the person's" }));
    expect(asSeen(r.snapshot())).toEqual(asSeen(stopped));
  });

  it.skipIf(!posix)("other permission bits are a difference", async () => {
    leaveUnsavedWork(r);
    const { id } = await save();
    doStep(r);
    expect(await refusalOf(setAside(r.dir, id, { beforeIndex: () => chmodSync(r.at("notes.txt"), 0o600) })))
      .toMatchObject({ code: "files-differ", files: ["notes.txt"] });
    expect(r.read("app.txt")).toContain("the step's");
  });

  it("a file of the step's that is not where it goes to is found as well", async () => {
    const { id } = await save();
    doStep(r);
    const refusal = await refusalOf(setAside(r.dir, id, { beforeIndex: () => r.put("app.txt", "edited meanwhile\n") }));
    expect(refusal).toMatchObject({ code: "changed-meanwhile", files: ["app.txt"] });
    expect(refusal.message).not.toMatch(/everything|as it was[^.]/);
    expect(r.read("app.txt")).toBe("edited meanwhile\n");
    expect(r.read("made/new.txt")).toBe("the step's\n");
    expect(r.has("run.sh")).toBe(false);
  });

  it("the same for bringing back", async () => {
    leaveUnsavedWork(r);
    const { id } = await save();
    doStep(r);
    const aside = await setAside(r.dir, id);
    const before = r.snapshot();
    expect(await refusalOf(bringBack(r.dir, aside!.id, { beforeIndex: () => r.put("notes.txt", "edited meanwhile\n") })))
      .toMatchObject({ code: "changed-meanwhile", files: ["notes.txt"] });
    r.put("notes.txt", "the person's notes\n");
    expect(asSeen(r.snapshot())).toEqual(asSeen(before));
  });
});

describe.skipIf(!symlinksSupported())("1. a folder that was moved and replaced by a link is refused", () => {
  const link = (target: string, path: string): void => symlinkSync(target, r.at(path), "dir");

  it("with an untracked file of the person's in it", async () => {
    r.put("drafts/one.txt", "a draft\n");
    await isRefused(() => {
      renameSync(r.at("drafts"), r.at("archive"));
      link("archive", "drafts");
    }, ["drafts/one.txt"]);
    expect(r.read("archive/one.txt")).toBe("a draft\n");
  });

  it.each([false, true])("with an edited file git tracks, committed by the step: %s", async (committed) => {
    r.put("docs/readme.md", "one\n");
    r.put("docs/other.md", "other\n");
    r.commit("docs");
    r.put("docs/readme.md", "one, edited\n");
    await isRefused(() => {
      renameSync(r.at("docs"), r.at("guide"));
      link("guide", "docs");
      if (committed) r.commit("moved");
    }, ["docs/readme.md"]);
    expect(r.read("guide/readme.md")).toBe("one, edited\n");
  });

  it("when it was moved out of the repository", async () => {
    r.put("drafts/one.txt", "a draft\n");
    const elsewhere = join(tempDir(), "archive");
    await isRefused(() => {
      renameSync(r.at("drafts"), elsewhere);
      link(elsewhere, "drafts");
    }, ["drafts/one.txt"]);
    expect(readFileSync(join(elsewhere, "one.txt"), "utf-8")).toBe("a draft\n");
  });
});

describe("2. a name that changed only in case, or in how its accents are written", () => {
  /** The three ways a step can do it. */
  const ways: Array<[string, (from: string, to: string) => void]> = [
    ["with mv", (from, to) => renameSync(r.at(from), r.at(to))],
    ["with git mv", (from, to) => { r.git("mv", from, `${to}-moving`); r.git("mv", `${to}-moving`, to); }],
    ["with a commit", (from, to) => {
      r.git("mv", from, `${to}-moving`);
      r.git("mv", `${to}-moving`, to);
      r.git("commit", "-qm", "renamed");
    }],
  ];

  it.each(ways)("of a folder with files of the person's in it, %s", async (_, move) => {
    if (!ignoresCase()) return;
    r.put("Docs/readme.md", "one\n");
    r.commit("docs");
    r.put("Docs/readme.md", "one, edited\n");
    r.put("Docs/mine.txt", "mine\n");
    await isRefused(() => move("Docs", "docs"), ["Docs/mine.txt", "Docs/readme.md"]);
    expect([r.read("docs/readme.md"), r.read("docs/mine.txt")]).toEqual(["one, edited\n", "mine\n"]);
  });

  it.each(ways)("of a file of the person's, %s", async (_, move) => {
    if (!ignoresCase()) return;
    r.put("Notes.txt", "one\n");
    r.commit("notes");
    r.put("Notes.txt", "one, edited\n");
    await isRefused(() => move("Notes.txt", "notes.txt"), ["Notes.txt"]);
  });

  it("of an untracked file, and in the form of its accents", async () => {
    if (!ignoresForm()) return;
    r.git("config", "core.precomposeunicode", "false");
    r.put("café.txt", "mine\n");
    await isRefused(() => renameSync(r.at("café.txt"), r.at("café.txt")), ["café.txt"]);
  });

  it("of a file with nothing unsaved, that git takes for two", async () => {
    if (!ignoresCase()) return;
    r.git("config", "core.ignoreCase", "false");
    await isRefused(() => renameSync(r.at("app.txt"), r.at("App.txt")), ["App.txt", "app.txt"]);
    expect(r.has("app.txt")).toBe(true);
  });

  it("a file the disk spelled another way already is as it was", async () => {
    if (!ignoresCase()) return;
    renameSync(r.at("other.txt"), r.at("Other.txt"));
    r.put("other.txt", "the person's\n");
    expect(await goesAsideAndComesBack(() => doStep(r))).toEqual(["app.txt", "made/new.txt", "run.sh"]);
  });
});

it("3. another project folder than the save point's is refused before anything is read or changed", async () => {
  for (const app of ["a", "b"]) {
    r.put(`apps/${app}/index.txt`, "one\n");
    mkdirSync(r.at(`apps/${app}/.hench`));
  }
  r.commit("two projects");
  r.put("apps/b/notes.txt", "the person's\n");
  r.put("notes.txt", "the person's\n");
  const { id, project } = await save(r.at("apps/a"));
  expect(project).toBe("apps/a/");
  r.put("apps/a/index.txt", "the step's\n");
  const stopped = r.snapshot();
  for (const dir of [r.dir, r.at("apps/b")]) expect(await refusalOf(setAside(dir, id))).toMatchObject({ code: "other-folder" });
  const aside = await setAside(r.at("apps/a"), id);
  for (const dir of [r.dir, r.at("apps/b")]) expect(await refusalOf(bringBack(dir, aside!.id))).toMatchObject({ code: "other-folder" });
  await bringBack(r.at("apps/a"), aside!.id);
  expect(asSeen(r.snapshot())).toEqual(asSeen(stopped));

  // One made before save points said which.
  const file = join(r.savePointsDir(), id, "list.json");
  const { project: _, ...old } = JSON.parse(readFileSync(file, "utf-8"));
  writeFileSync(file, JSON.stringify(old));
  expect(await refusalOf(setAside(r.at("apps/a"), id))).toMatchObject({ code: "other-folder" });
  expect(asSeen(r.snapshot())).toEqual(asSeen(stopped));
});

describe("4. a difference a filter hides from git", () => {
  beforeEach(() => {
    r.put(".gitattributes", "*.nb filter=strip\ncrlf.txt text eol=crlf\nbig.bin filter=lfs\n");
    r.git("config", "filter.strip.clean", "grep -v ^output || true");
    r.git("config", "filter.lfs.clean", "tr a-z A-Z");
    r.put("a.nb", "code\n");
    r.put("b.nb", "code\n");
    r.put("crlf.txt", "one\n");
    r.put("big.bin", "big\n");
    r.commit("notebooks");
  });
  /** Staged, git remembers the file's size with the version its filter made, and says nothing any more. */
  const withOutput = (path: string, output: string): void => {
    r.put(path, `code\noutput ${output}\n`);
    r.git("add", path);
  };

  it("is in the save point with its bytes, and a step that changes it is refused", async () => {
    withOutput("a.nb", "42");
    expect(r.git("status", "--porcelain")).toBe("");
    const point = await save();
    expect(point.files.map(({ path }) => path)).toEqual(["a.nb"]);
    expect(r.saved(point.id, "files", "a.nb").toString()).toBe("code\noutput 42\n");
    r.put("a.nb", "code\noutput 43\n");
    expect(await refusalOf(setAside(r.dir, point.id))).toMatchObject({ code: "files-differ", files: ["a.nb"] });
    expect(r.read("a.nb")).toBe("code\noutput 43\n");
  });

  it("stays when the step is set aside, and one of the step's goes", async () => {
    withOutput("a.nb", "42");
    expect(await goesAsideAndComesBack(() => withOutput("b.nb", "of the step"))).toEqual(["b.nb"]);
  });

  it("is not one of line ends or of Git LFS, which git can write again", async () => {
    r.put("crlf.txt", "one\n");
    r.put("big.bin", "BIG\n");
    expect((await save()).files).toEqual([]);
  });
});

it("5. files that only the step's attributes make look unchanged are named, and it is all brought back", async () => {
  const refusal = await isRefused(() => {
    r.put(".gitattributes", "*.txt text eol=crlf\n");
    for (const name of ["app.txt", "other.txt"]) r.put(name, r.read(name).replaceAll("\n", "\r\n"));
    r.git("add", ".gitattributes", "app.txt", "other.txt");
  }, ["app.txt", "other.txt"]);
  expect(refusal.message).toMatch(/put back/);
});

describe("6. an ignore file of the step's", () => {
  it("that hides itself and a file of the person's goes with the step", async () => {
    r.put("data/m.csv", "the person's\n");
    expect(await goesAsideAndComesBack(() => r.put("data/.gitignore", "*\n"))).toEqual(["data/.gitignore"]);
    r.remove("data/.gitignore");
    expect((await save()).files.map(({ path }) => path)).toEqual(["data/m.csv"]);
  });

  it("that it committed leaves a file of the person's ignored, which is named", async () => {
    r.put("data/m.csv", "the person's\n");
    const ignore = (): void => {
      r.put(".gitignore", `${r.read(".gitignore")}*.csv\n`);
      r.git("commit", "-qm", "ignore", "--", ".gitignore");
    };
    await isRefused(ignore, ["data/m.csv"]);
    r.git("reset", "-q", "--hard", "HEAD~1");
    await isRefused(() => { ignore(); r.put("app.txt", "the step's\n"); }, ["data/m.csv"]);
  });
});

it.skipIf(!posix)("7. a folder that is made again gets the permission bits it had, both ways", async () => {
  r.put("private/only.txt", "one\n");
  r.commit("private");
  chmodSync(r.at("private"), 0o700);
  const { id } = await save();
  renameSync(r.at("private"), r.at("open"));
  chmodSync(r.at("open"), 0o750);
  const aside = await setAside(r.dir, id);
  expect(statSync(r.at("private")).mode & 0o7777).toBe(0o700);
  await bringBack(r.dir, aside!.id);
  expect(r.has("private")).toBe(false);
  expect(statSync(r.at("open")).mode & 0o7777).toBe(0o750);
  // Undone too.
  expect(await refusalOf(setAside(r.dir, id, { beforeIndex: () => r.put("since.txt", "since\n") }))).toMatchObject({ files: ["since.txt"] });
  expect(statSync(r.at("open")).mode & 0o7777).toBe(0o750);
});

describe("8. an edit made while a file is being checked is still there", () => {
  it.each(["app.txt", "made/new.txt"])("in %s, right before it is replaced or removed", async (edited) => {
    const { id } = await save();
    doStep(r);
    const stopped = r.snapshot();
    const [was, { atime, mtime }] = [r.read(edited), statSync(r.at(edited))];
    // As long as before and with the time it had, so that only a close look finds it.
    const text = was.replace("the step's", "THE STEP'S");

    const refusal = await refusalOf(setAside(r.dir, id, {
      beforeReplace: (path) => {
        if (path !== edited) return;
        r.put(edited, text);
        utimesSync(r.at(edited), atime, mtime);
      },
    }));

    expect(refusal).toMatchObject({ code: "changed-meanwhile", files: [edited] });
    expect(r.read(edited)).toBe(text);
    r.put(edited, was);
    expect(asSeen(r.snapshot())).toEqual(asSeen(stopped));
  });

  it("in a file that was put in place already", async () => {
    const { id } = await save();
    doStep(r);
    let edited = "";
    const refusal = await refusalOf(setAside(r.dir, id, {
      beforeFile: (path) => {
        if (path !== "run.sh") return;
        edited = "app.txt";
        r.put(edited, "edited meanwhile\n");
      },
    }));
    expect(edited).toBe("app.txt");
    expect(refusal.files).toEqual(["app.txt"]);
    expect(r.read("app.txt")).toBe("edited meanwhile\n");
  });
});

it("9. a file of the person's named like one of n-dx's own stays", async () => {
  const names = ["app.txt.ndx-99998", `app.txt.ndx-${process.pid}`, "made/new.txt.ndx-99998"];
  for (const name of names) r.put(name, "the person's\n");
  const { id } = await save();
  doStep(r);
  await killed((forever) => setAside(r.dir, id, { beforeFile: forever }));
  const aside = r.savedIds().find((one) => one !== id)!;
  // What a process killed while it wrote a file leaves.
  r.put(`.ndx-${aside}`, "half a fi");
  await setAside(r.dir, id);
  await bringBack(r.dir, aside);
  for (const name of names) expect(r.read(name)).toBe("the person's\n");
  expect(r.has(`.ndx-${aside}`)).toBe(false);
});

describe("10. a commit made meanwhile is noticed and stays", () => {
  it.each([
    ["while files move, with the index changed", { beforeFile: true }, true],
    ["while files move, with no index entry to change", { beforeFile: true }, false],
    ["when all have moved", { beforeIndex: true }, false],
  ] as const)("%s", async (_, when, staged) => {
    leaveUnsavedWork(r);
    const { id } = await save();
    doStep(r);
    if (staged) r.git("add", "app.txt");
    const stopped = r.snapshot();
    let head = "";
    const commit = (): void => {
      if (head) return;
      r.git("commit", "-qam", "somebody's");
      head = r.head();
    };

    const refusal = await refusalOf(setAside(r.dir, id, "beforeFile" in when
      ? { beforeFile: (path) => { if (path === "run.sh") commit(); } } : { beforeIndex: commit }));

    expect(refusal).toMatchObject({ code: "changed-meanwhile" });
    expect(r.head()).toBe(head);
    expect(r.snapshot().files).toEqual(stopped.files);
  });

  it("also one that leaves the index as it is", async () => {
    r.put("keep.txt", "staged\n");
    r.git("add", "keep.txt");
    const { id } = await save();
    doStep(r);
    const stopped = r.snapshot();
    expect(await refusalOf(setAside(r.dir, id, { beforeIndex: () => { r.git("commit", "-qm", "somebody's"); } })))
      .toMatchObject({ code: "changed-meanwhile" });
    expect(r.snapshot().files).toEqual(stopped.files);
  });
});

it("11. with other line ends git calls no moved file changed, and the next step can be set aside too", async () => {
  r.git("config", "core.autocrlf", "true");
  r.put(".gitattributes", "crlf.txt text eol=crlf\n");
  r.put("crlf.txt", "one\r\ntwo\r\n");
  r.commit("line ends");
  const { id } = await save();
  r.put("crlf.txt", "one\ntwo\n");
  r.put("app.txt", "the step's\n");
  r.git("add", "crlf.txt", "app.txt");
  // The entry of `crlf.txt` is the one it had, and now remembers the size without the line ends.
  r.put("crlf.txt", "one\ntwo\nthe step's\n");
  const stopped = r.git("status", "--porcelain");
  const aside = await setAside(r.dir, id);
  expect(r.git("status", "--porcelain")).toBe("");
  await bringBack(r.dir, aside!.id);
  expect(r.git("status", "--porcelain")).toBe(stopped);
  await setAside(r.dir, id);

  const next = await save();
  expect(next.files).toEqual([]);
  r.put("app.txt", "the next step's\n");
  expect((await setAside(r.dir, next.id))!.left.map(({ path }) => path)).toEqual(["app.txt"]);
});

it.each([1, 2, "the index"] as const)("12. bringing back that was killed after %s is taken up by setting aside", async (at) => {
  leaveUnsavedWork(r);
  const before = r.snapshot();
  const { id } = await save();
  doStep(r);
  r.git("add", "app.txt");
  const stopped = r.snapshot();
  const { id: aside } = (await setAside(r.dir, id))!;
  let seen = 0;
  await killed((forever) => bringBack(r.dir, aside, { beforeFile: () => (seen++ === at ? forever() : undefined), beforeIndex: forever }));

  expect((await setAside(r.dir, id))!.id).toBe(aside);

  expect(asSeen(r.snapshot())).toEqual(asSeen(before));
  expect(r.savedIds()).toEqual([id, aside].sort());
  await bringBack(r.dir, aside);
  expect(asSeen(r.snapshot())).toEqual(asSeen(stopped));
});

describe("13. a step that ran git add -A", () => {
  it("goes aside, and what the person had staged, in part too, is staged again", async () => {
    leaveUnsavedWork(r);
    r.put("app.txt", "staged\n");
    r.git("add", "app.txt");
    r.put("app.txt", "staged, and more\n");
    r.put("announced.txt", "announced\n");
    r.git("add", "-N", "announced.txt");
    expect(await goesAsideAndComesBack(() => {
      r.put("made/new.txt", "the step's\n");
      r.remove("run.sh");
      r.git("add", "-A");
    })).toEqual(["made/new.txt", "run.sh"]);
  });

  it("and did nothing else", async () => {
    leaveUnsavedWork(r);
    expect(await goesAsideAndComesBack(() => r.git("add", "-A"))).toEqual([]);
  });

  it("the staged half comes back also when git has dropped it since", async () => {
    r.put("app.txt", "staged\n");
    r.git("add", "app.txt");
    r.put("app.txt", "staged, and more\n");
    const before = r.snapshot();
    const { id } = await save();
    r.git("add", "-A");
    r.git("gc", "-q", "--prune=now");
    await setAside(r.dir, id);
    expect(folderOf(r.snapshot())).toEqual(folderOf(before));
    expect(r.git("show", ":app.txt")).toBe("staged\n");
  });

  it("what the person did with such a file since is theirs when the step comes back", async () => {
    leaveUnsavedWork(r);
    const { id } = await save();
    r.put("made/new.txt", "the step's\n");
    r.git("add", "-A");
    const aside = await setAside(r.dir, id);
    r.put("notes.txt", "more notes\n");
    await bringBack(r.dir, aside!.id);
    expect(r.read("notes.txt")).toBe("more notes\n");
    expect(r.git("status", "--porcelain")).toBe("M  keep.txt\nA  made/new.txt\nM  other.txt\n?? notes.txt\n");
  });

  it("and was killed there is finished either way", async () => {
    leaveUnsavedWork(r);
    const before = r.snapshot();
    const { id } = await save();
    doStep(r);
    r.git("add", "-A");
    const stopped = r.snapshot();
    await killed((forever) => setAside(r.dir, id, { beforeIndex: forever }));
    await bringBack(r.dir, r.savedIds().find((one) => one !== id)!);
    expect(asSeen(r.snapshot())).toEqual(asSeen(stopped));
    await killed((forever) => setAside(r.dir, id, { beforeIndex: forever }));
    await setAside(r.dir, id);
    expect(asSeen(r.snapshot())).toEqual(asSeen(before));
  });
});

it("14. a file of git add -N that was removed when it was killed is finished either way", async () => {
  const before = r.snapshot();
  const { id } = await save();
  const step = (): void => {
    r.put("announced.txt", "announced\n");
    r.git("add", "-N", "announced.txt");
  };
  step();
  const stopped = r.snapshot();
  const kill = (): Promise<void> => killed((forever) => setAside(r.dir, id, { beforeIndex: forever }));
  await kill();
  expect(r.has("announced.txt")).toBe(false);
  await bringBack(r.dir, r.savedIds().find((one) => one !== id)!);
  expect(asSeen(r.snapshot())).toEqual(asSeen(stopped));
  await kill();
  await setAside(r.dir, id);
  expect(asSeen(r.snapshot())).toEqual(asSeen(before));
});

it("15. asked again after its answer was lost, the answer is the same, both ways", async () => {
  leaveUnsavedWork(r);
  const { id } = await save();
  doStep(r);
  const stopped = r.snapshot();
  const aside = (await setAside(r.dir, id))!;
  const without = r.snapshot();
  expect((await setAside(r.dir, id))!.id).toBe(aside.id);
  expect(r.snapshot()).toEqual(without);

  await bringBack(r.dir, aside.id);
  const again = await bringBack(r.dir, aside.id);
  expect(again.left).toEqual(aside.left);
  expect(asSeen(r.snapshot())).toEqual(asSeen(stopped));
  expect(r.savedIds()).toEqual([id, aside.id].sort());

  // It is in the folder again, so what is set aside now is another one.
  expect((await setAside(r.dir, id))!.id).not.toBe(aside.id);
});

it("a step that was set aside goes only when the person says so", async () => {
  const { id } = await save();
  doStep(r);
  const aside = (await setAside(r.dir, id))!;
  await deleteSavePoint(r.dir, aside.id);
  expect(r.savedIds()).toEqual([id]);
});

describe("only what was looked at is said", () => {
  it("everything was moved and the last note could not be written", async () => {
    const before = r.snapshot();
    const { id } = await save();
    doStep(r);
    let list = "";
    const refusal = await refusalOf(setAside(r.dir, id, {
      beforeIndex: () => {
        list = join(r.savePointsDir(), r.savedIds().find((one) => one !== id)!, "list.json.new");
        mkdirSync(list);
      },
    }));
    expect(refusal).toMatchObject({ code: "not-noted" });
    expect(refusal.message).toMatch(/^The step was set aside, but/);
    expect(asSeen(r.snapshot())).toEqual(asSeen(before));
    rmSync(list, { recursive: true });
    expect(await setAside(r.dir, id)).toMatchObject({ finished: true });
  });

  it("a killed try left the folder half done", async () => {
    const { id } = await save();
    doStep(r);
    let seen = 0;
    await killed((forever) => setAside(r.dir, id, { beforeFile: () => (seen++ === 1 ? forever() : undefined) }));
    r.put("app.txt", "written since\n");
    r.put("since.txt", "written since\n");
    const refusal = await refusalOf(setAside(r.dir, id));
    expect(refusal).toMatchObject({ code: "changed-meanwhile" });
    expect(refusal.message).toMatch(/so nothing was changed\. An earlier try was stopped/);
  });

  it("a left-over lock of git's may be nobody's", async () => {
    const { id } = await save();
    doStep(r);
    const lock = join(r.commonDir(), "index.lock");
    writeFileSync(lock, "");
    const refusal = await refusalOf(setAside(r.dir, id));
    rmSync(lock);
    expect(refusal).toMatchObject({ code: "git-busy" });
    expect(refusal.message + refusal.advice).toMatch(/a program that has ended left/);
  });
});

it("git looks again into a file that is as new as its index, in a copy of the index too", async () => {
  // Written at the same moment as the index and as long as before: only the index's own time says it has to be read.
  const index = join(r.commonDir(), "index");
  r.git("add", "-A");
  const { atime, mtime } = statSync(index);
  r.put("app.txt", r.read("app.txt").replace("app 1\n", "APP 1\n"));
  utimesSync(r.at("app.txt"), atime, mtime);
  expect((await save()).files.map(({ path }) => path)).toEqual(["app.txt"]);
  expect(readdirSync(r.savePointsDir()).filter((name) => name.startsWith("."))).toEqual([]);
});
