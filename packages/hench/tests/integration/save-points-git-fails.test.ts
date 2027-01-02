import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { existsSync, rmSync } from "node:fs";
import { copyRequestRepo, RequestRepo, REQUEST } from "../helpers/request-repo.js";

/** Git that gives no answer to one question, as when it takes too long, must not make a project the whole repository. */

const HEAD = vi.hoisted(() => "where HEAD is");
const git = vi.hoisted(() => ({
  asked: [] as string[],
  silentAt: -1,
  /** Whether this question is the one without an answer. */
  isSilent(question: string): boolean {
    return git.asked.push(question) - 1 === git.silentAt;
  },
}));

vi.mock("../../src/process/exec.js", async (original) => {
  const actual = await original<typeof import("../../src/process/exec.js")>();
  return {
    ...actual,
    execStdout: async (...args: Parameters<typeof actual.execStdout>) =>
      (git.isSilent(args[1].join(" ")) ? "" : actual.execStdout(...args)),
    getCurrentHead: (dir: string) => (git.isSilent(HEAD) ? undefined : actual.getCurrentHead(dir)),
    exec: async (...args: Parameters<typeof actual.exec>) => (args[1].includes("HEAD") && git.isSilent(HEAD)
      ? { stdout: "", stderr: "", exitCode: null, error: new Error("git took too long"), launched: true } : actual.exec(...args)),
  };
});
vi.mock("../../src/prd/llm-gateway.js", async (original) => {
  const actual = await original<typeof import("../../src/prd/llm-gateway.js")>();
  return { ...actual, getGitCommonDir: (dir: string) => (git.isSilent("common dir") ? null : actual.getGitCommonDir(dir)) };
});

let r: RequestRepo;
let top: RequestRepo;

beforeEach(() => {
  top = copyRequestRepo();
  top.put("project/a.txt", "a\n");
  top.put("project/b.txt", "b\n");
  top.commit("a project in a folder");
  r = new RequestRepo(top.root, top.at("project"));
});
afterEach(() => {
  git.silentAt = -1;
  rmSync(top.root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

/** Everything in the folder, less the project. */
function outside(): unknown {
  const { files, index } = top.snapshot();
  return {
    files: Object.entries(files).filter(([path]) => !path.startsWith("project/")),
    index: index.split("\0").filter((line) => !line.includes("\tproject/")),
  };
}

const WHERE = "rev-parse --show-toplevel";

/** The places of the questions `act` asks: each one that is `all`, and the first of every other kind. */
async function questionsOf(act: () => Promise<unknown>, all = WHERE): Promise<number[]> {
  Object.assign(git, { asked: [], silentAt: -1 });
  await act();
  return git.asked.flatMap((question, at) => (question === all || git.asked.indexOf(question) === at ? [at] : []));
}

async function withSilenceAt(at: number, act: () => Promise<unknown>): Promise<void> {
  Object.assign(git, { asked: [], silentAt: at });
  await act().catch(() => undefined);
  git.silentAt = -1;
}

it("nothing outside the project's folder is touched, whichever question git does not answer", async () => {
  const { makeSavePoint, readSavePoints, deleteSavePoint } = await import("../../src/process/save-points.js");
  const { setAside, bringBack } = await import("../../src/process/set-aside.js");
  const before = (await makeSavePoint(r.dir, REQUEST)).id;
  top.put("keep.txt", "the person's, outside\n");
  top.git("add", "keep.txt");
  top.put("other.txt", "the person's, outside\n");
  r.put("a.txt", "the step's\n");
  const there = outside();

  const ofAside = await questionsOf(() => setAside(r.dir, before));
  expect(ofAside.length).toBeGreaterThan(3);
  const last = async (): Promise<string> => (await readSavePoints(r.dir)).filter(({ kind }) => kind === "aside").at(-1)!.id;
  const ofBack = await questionsOf(async () => bringBack(r.dir, await last()));

  for (const at of ofAside) {
    await withSilenceAt(at, () => setAside(r.dir, before));
    expect(outside(), `setting aside, question ${at}`).toEqual(there);
    // Where the answer made no difference it is set aside.
    if (r.read("a.txt") === "a\n") await bringBack(r.dir, await last());
    expect(r.read("a.txt"), `setting aside, question ${at}`).toBe("the step's\n");
  }
  await setAside(r.dir, before);
  expect(r.read("a.txt")).toBe("a\n");
  for (const at of ofBack) {
    await withSilenceAt(at, async () => bringBack(r.dir, await last()));
    expect(outside(), `bringing back, question ${at}`).toEqual(there);
    if (r.read("a.txt") !== "a\n") await setAside(r.dir, before);
    expect(r.read("a.txt"), `bringing back, question ${at}`).toBe("a\n");
  }
  await bringBack(r.dir, await last());
  expect(r.read("a.txt")).toBe("the step's\n");

  const ids = new Set((await readSavePoints(r.dir)).map(({ id }) => id));
  for (const at of await questionsOf(async () => deleteSavePoint(r.dir, (await makeSavePoint(r.dir, REQUEST)).id))) {
    await withSilenceAt(at, () => makeSavePoint(r.dir, REQUEST));
    for (const point of (await readSavePoints(r.dir)).filter(({ id }) => !ids.has(id))) {
      expect([point.project, point.files.filter(({ path }) => !path.startsWith("project/"))], `saving, question ${at}`)
        .toEqual(["project/", []]);
      await deleteSavePoint(r.dir, point.id);
    }
  }
  expect(outside()).toEqual(there);
}, 600_000);

it("putting a file back writes it nowhere else, whichever time git does not say where the folder is", async () => {
  const { createCopy } = await import("../../src/process/unsaved-copy.js");
  const { recordUnsavedEntries } = await import("../../src/process/unsaved-files.js");
  const { putBack } = await import("../../src/process/unsaved-put-back.js");
  r.put("a.txt", "the person's\n");
  top.put("keep.txt", "the person's, outside\n");
  const copy = await createCopy(r.dir, "run-1", await recordUnsavedEntries(r.dir));
  const back = (): ReturnType<typeof putBack> => putBack(r.dir, copy, copy.files);
  r.put("a.txt", "later\n");
  top.put("keep.txt", "later, outside\n");

  for (const at of await questionsOf(back)) {
    r.put("a.txt", "later\n");
    top.put("keep.txt", "later, outside\n");
    const there = Object.keys(top.snapshot().files);
    Object.assign(git, { asked: [], silentAt: at });
    const done = await back().then(({ putBack: paths }) => paths, () => []);
    git.silentAt = -1;
    expect(Object.keys(top.snapshot().files), `question ${at}`).toEqual(there);
    // What it says it put back is there.
    expect(done.filter((path) => !top.read(path).startsWith("the person's")), `question ${at}`).toEqual([]);
    await back();
    expect([r.read("a.txt"), top.read("keep.txt")], `question ${at}`).toEqual(["the person's\n", "the person's, outside\n"]);
  }
}, 600_000);

it("n-dx's own records are never taken for the person's files, whichever question git does not answer", async () => {
  const { makeSavePoint } = await import("../../src/process/save-points.js");
  const { recordUnsavedEntries } = await import("../../src/process/unsaved-files.js");
  r.put(".gitignore", "other\n");
  r.put(".hench/runs/run-1.json", "{}\n");
  top.git("add", "-f", "project/.hench/runs/run-1.json");
  top.commit("a record in git");
  r.put(".hench/runs/run-1.json", '{ "status": "completed" }\n');
  r.put("a.txt", "the person's\n");

  const pathsOf = (files: ReadonlyArray<{ path: string }>): string[] => files.map(({ path }) => path);
  const saving = async (): Promise<string[]> => pathsOf((await makeSavePoint(r.dir, REQUEST)).files);
  const recording = async (): Promise<string[]> => pathsOf(await recordUnsavedEntries(r.dir));
  for (const read of [saving, recording]) {
    for (const at of await questionsOf(read)) {
      Object.assign(git, { asked: [], silentAt: at });
      const paths = await read().catch(() => undefined);
      git.silentAt = -1;
      if (paths) expect(paths, `question ${at}`).toEqual(["project/a.txt"]);
    }
  }
}, 600_000);

it("bringing back stages nothing that was not staged, whichever time git does not say where HEAD is", async () => {
  const { makeSavePoint, readSavePoints } = await import("../../src/process/save-points.js");
  const { setAside, bringBack } = await import("../../src/process/set-aside.js");
  const before = (await makeSavePoint(r.dir, REQUEST)).id;
  r.put("a.txt", "the step's\n");
  r.remove("b.txt");
  const { index } = top.snapshot();
  await setAside(r.dir, before);
  const back = async (): Promise<unknown> =>
    bringBack(r.dir, (await readSavePoints(r.dir)).filter(({ kind }) => kind === "aside").at(-1)!.id);

  for (const at of await questionsOf(back, HEAD)) {
    await setAside(r.dir, before);
    await withSilenceAt(at, back);
    expect(top.snapshot().index, `question ${at}`).toBe(index);
    if (r.read("a.txt") === "a\n") await back();
  }
  expect([r.read("a.txt"), r.has("b.txt")]).toEqual(["the step's\n", false]);
}, 600_000);

it("putting back stages nothing that was not staged, whichever time git does not say where HEAD is", async () => {
  const { createCopy } = await import("../../src/process/unsaved-copy.js");
  const { recordUnsavedEntries } = await import("../../src/process/unsaved-files.js");
  const { putBack } = await import("../../src/process/unsaved-put-back.js");
  r.put("a.txt", "the person's\n");
  const { index } = top.snapshot();
  const copy = await createCopy(r.dir, "run-1", await recordUnsavedEntries(r.dir));
  const back = (): Promise<unknown> => putBack(r.dir, copy, copy.files);

  r.put("a.txt", "the build's\n");
  for (const at of await questionsOf(back, HEAD)) {
    r.put("a.txt", "the build's\n");
    await withSilenceAt(at, back);
    expect(top.snapshot().index, `question ${at}`).toBe(index);
  }
  await back();
  expect(r.read("a.txt")).toBe("the person's\n");
}, 600_000);

it("a copy is taken for no other folder when git does not say where it is", async () => {
  const { createCopy, lostFromCopy, readCopies, removeCopy } = await import("../../src/process/unsaved-copy.js");
  const { recordUnsavedEntries } = await import("../../src/process/unsaved-files.js");
  const { putBack } = await import("../../src/process/unsaved-put-back.js");
  r.put("a.txt", "the person's\n");
  const copy = await createCopy(r.dir, "run-1", await recordUnsavedEntries(r.dir));
  r.put("a.txt", "the build's\n");

  const silently = <T>(act: () => Promise<T>): Promise<T> => {
    Object.assign(git, { asked: [], silentAt: 0 });
    return act();
  };
  await expect(silently(() => removeCopy(r.dir, "run-1"))).rejects.toThrow("Git did not say where the copies");
  await expect(silently(() => putBack(r.dir, copy, copy.files))).rejects.toThrow("Git did not say where the copies");
  expect(await silently(() => lostFromCopy(r.dir, "run-1", ["project/a.txt"]))).toEqual([]);

  expect([r.read("a.txt"), existsSync("run-1")]).toEqual(["the build's\n", false]);
  expect(await readCopies(r.dir)).toHaveLength(1);
  await removeCopy(r.dir, "run-1");
  expect(await readCopies(r.dir)).toEqual([]);
});
