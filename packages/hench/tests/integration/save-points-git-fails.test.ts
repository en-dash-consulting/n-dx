import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { rmSync } from "node:fs";
import { copyRequestRepo, RequestRepo, REQUEST } from "../helpers/request-repo.js";

/** Git that gives no answer to one question, as when it takes too long, must not make a project the whole repository. */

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
    getCurrentHead: (dir: string) => (git.isSilent("head") ? undefined : actual.getCurrentHead(dir)),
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

/** The places of the questions `act` asks: each one about where the repository is, and the first of every other kind. */
async function questionsOf(act: () => Promise<unknown>): Promise<number[]> {
  Object.assign(git, { asked: [], silentAt: -1 });
  await act();
  return git.asked.flatMap((question, at) => (question === WHERE || git.asked.indexOf(question) === at ? [at] : []));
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
