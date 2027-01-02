// @vitest-isolate: setupKeepUnsavedProject mocks child_process, which the scan of this file cannot see.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { setupKeepUnsavedProject, type KeepUnsavedProject } from "../helpers/keep-unsaved-project.js";

/**
 * `--keep-unsaved` and `hench unsaved` keep to their own folder: what git
 * ignores is not copied, a copy is used only in the worktree it was made in, and
 * no build starts in the folder while n-dx changes files there.
 */

let p: KeepUnsavedProject;

beforeEach(async () => { p = await setupKeepUnsavedProject(); });
afterEach(async () => {
  vi.doUnmock("../../src/process/unsaved-put-back.js");
  vi.doUnmock("../../src/process/unsaved-copy.js");
  await p.dispose();
});

/** The error of `hench unsaved <sub> --yes`, or undefined when it did it. */
async function unsavedError(sub: string, dir = p.projectDir): Promise<string | undefined> {
  const { cmdUnsaved } = await import("../../src/cli/commands/unsaved.js");
  return cmdUnsaved([sub, dir], { yes: "true" }).then(() => undefined, (err: Error) => err.message);
}

describe("a file that was taken out of git and is ignored now", () => {
  const PASSWORD = "a real password\n";
  beforeEach(() => {
    p.put("settings.env", "a placeholder\n");
    p.put(".gitignore", `${p.read(".gitignore")}settings.env\n`);
    p.git("add", "-f", "settings.env", ".gitignore");
    p.git("commit", "-qm", "settings");
    p.git("rm", "-q", "--cached", "settings.env");
    p.put("settings.env", PASSWORD);
  });
  const kept = (): string[] => readdirSync(dirname(p.copiesDir()), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name))
    .filter((path) => readFileSync(path, "utf-8").includes("a real password"));

  it("is not copied, and a program may write to it while the build runs", async () => {
    let during: string[] | undefined;
    p.cli.script(p.agent(() => {
      during = kept();
      p.put("settings.env", `${PASSWORD}and another\n`);
    }));

    const { error, runs } = await p.cmd();

    expect(error).toBeUndefined();
    expect(runs.map((run) => [run.status, run.error])).toEqual([["completed", undefined]]);
    expect(during).toEqual([]);
    expect(p.read("settings.env")).toBe(`${PASSWORD}and another\n`);
    expect(p.staged()).toContain("settings.env");
  });

  it("is named when a commit of the build holds it, and no copy is claimed", async () => {
    p.cli.script(p.agent(() => {
      p.git("add", "-f", "settings.env");
      p.git("commit", "-qm", "wip", "--", "settings.env");
    }, null));

    const { runs } = await p.cmd();

    expect(runs[0]!.status).toBe("failed");
    expect(runs[0]!.error).toContain("settings.env");
    expect(runs[0]!.error).not.toMatch(/kept a copy/);
    expect(kept()).toEqual([]);
  });

  it("is taken out of git again by putting it back, and holds what it held", async () => {
    p.cli.script(p.agent(() => p.git("reset", "-q", "--", "settings.env")));

    const { runs } = await p.cmd();
    expect(runs[0]!.status).toBe("failed");
    expect(p.staged()).not.toContain("settings.env");

    expect(await unsavedError("put-back")).toBeUndefined();
    expect(p.staged()).toContain("settings.env");
    expect(p.read("settings.env")).toBe(PASSWORD);
    expect(kept()).toEqual([]);
  });
});

describe("a copy is of the worktree it was made in", () => {
  let linked: string;
  const add = (): void => { p.git("worktree", "add", "-q", "--force", "-B", "side", linked); };
  beforeEach(() => {
    linked = `${p.projectDir}-linked`;
    p.cleanup.push(linked);
    add();
  });
  const copyOf = async (): Promise<void> => {
    const { createCopy } = await import("../../src/process/unsaved-copy.js");
    const { recordUnsavedEntries } = await import("../../src/process/unsaved-files.js");
    writeFileSync(join(linked, "other.txt"), "the old one's\n");
    await createCopy(linked, "run-1", await recordUnsavedEntries(linked));
  };
  const editList = (change: object): void => {
    const file = join(p.copiesDir(), "run-1", "list.json");
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf-8")), ...change }));
  };
  const other = (): string => readFileSync(join(linked, "other.txt"), "utf-8");

  it("and not of a new one by the same name", async () => {
    await copyOf();
    p.git("worktree", "remove", "--force", linked);
    add();
    writeFileSync(join(linked, "other.txt"), "the person's\n");

    expect(await unsavedError("put-back", linked)).toMatch(/There is no copy/);
    expect(await unsavedError("done", linked)).toMatch(/There is no copy/);
    expect([other(), p.copies()]).toEqual(["the person's\n", ["run-1"]]);

    const { beginKeepUnsaved, endKeepUnsaved } = await import("../../src/agent/lifecycle/keep-unsaved-start.js");
    await beginKeepUnsaved(linked);
    await endKeepUnsaved(linked);
    expect(p.output()).not.toMatch(/still has a copy/);
  });

  it("also after a move, and from before there was a mark only when it names this folder", async () => {
    await copyOf();
    const moved = `${linked}-moved`;
    p.cleanup.push(moved);
    p.git("worktree", "move", linked, moved);
    linked = moved;
    writeFileSync(join(linked, "other.txt"), "later\n");
    expect(await unsavedError("put-back", linked)).toBeUndefined();
    expect(other()).toBe("the old one's\n");

    const { worktreeDirName } = await import("../../src/process/unsaved-copy.js");
    const worktree = worktreeDirName(readFileSync(join(linked, ".git"), "utf-8").replace("gitdir: ", "").trim());
    editList({ worktree });
    expect(await unsavedError("put-back", linked)).toMatch(/There is no copy/);
    const root = p.git("-C", linked, "rev-parse", "--show-toplevel").trim();
    editList({ worktree, folder: root });
    expect(await unsavedError("put-back", linked)).toBeUndefined();
  });
});

describe("a build and a change to the folder's files, one of which starts while the other is at it", () => {
  let top: string;
  /** The project is a folder of the repository from here on; the repository's own folder is another project. */
  beforeEach(() => {
    top = p.projectDir;
    const inner = join(top, "app");
    mkdirSync(inner);
    for (const name of p.git("ls-tree", "--name-only", "HEAD").split("\n").filter(Boolean)) {
      if (name !== ".gitignore") renameSync(join(top, name), join(inner, name));
    }
    p.put(".gitignore", ".run-logs/\n.hench/\n.rex/execution-log*.jsonl\n.rex/.cache/\n");
    p.git("add", "-A");
    p.git("commit", "-qm", "a folder of its own");
    p.moveInto("app");
  });
  const WHERE = ["the same project", "another project"] as const;
  const from = (where: string): string => (where === "the same project" ? p.projectDir : top);
  const IN_USE = /^n-dx is already working .*\.$/;
  const RUNNING = /A build is running in (this folder|another project of this repository, .*app)\. Wait/;

  /** A build that changed a file of the person's and left its copy. */
  async function leaveCopy(): Promise<void> {
    p.leaveUnsavedFiles();
    p.cli.script(p.agent(() => p.put("other.txt", "the build's version\n")));
    await p.cmd();
    expect(p.copies()).toHaveLength(1);
  }
  /** Start a build, which must be refused. */
  async function startBuild(): Promise<void> {
    const runs = (await import("../../src/store/runs.js")).listRuns;
    const before = (await runs(p.henchDir)).length;
    const started = await p.cmd();
    expect(started.error?.message).toMatch(IN_USE);
    expect(started.runs).toHaveLength(before);
  }

  it.each(WHERE)("putting back in %s: the build does not start", async (where) => {
    await leaveCopy();
    vi.resetModules();
    const actual = await vi.importActual<typeof import("../../src/process/unsaved-put-back.js")>("../../src/process/unsaved-put-back.js");
    const putBack = vi.fn(async (...args: Parameters<typeof actual.putBack>) => { await startBuild(); return actual.putBack(...args); });
    vi.doMock("../../src/process/unsaved-put-back.js", () => ({ ...actual, putBack }));

    expect(await unsavedError("put-back", from(where))).toBeUndefined();

    expect(putBack).toHaveBeenCalledOnce();
    expect([p.read("other.txt"), p.copies().length]).toEqual(["the person's edit\n", 1]);
  });

  it.each(WHERE)("letting a copy go in %s: the build does not start", async (where) => {
    await leaveCopy();
    vi.resetModules();
    const actual = await vi.importActual<typeof import("../../src/process/unsaved-copy.js")>("../../src/process/unsaved-copy.js");
    const removeCopy = vi.fn(async (...args: Parameters<typeof actual.removeCopy>) => {
      await startBuild();
      return actual.removeCopy(...args);
    });
    vi.doMock("../../src/process/unsaved-copy.js", () => ({ ...actual, removeCopy }));

    expect(await unsavedError("done", from(where))).toBeUndefined();

    expect(removeCopy).toHaveBeenCalledOnce();
    expect(p.copies()).toEqual([]);
  });

  it.each(WHERE)("setting aside and bringing back in %s: the build does not start", async (where) => {
    const { makeSavePoint } = await import("../../src/process/save-points.js");
    const { setAside, bringBack } = await import("../../src/process/set-aside.js");
    const point = await makeSavePoint(from(where), "c0000000-0000-4000-8000-000000000001");
    p.put("other.txt", "the step's\n");
    const beforeFile = vi.fn(startBuild);

    const aside = await setAside(from(where), point.id, { beforeFile });
    expect(p.read("other.txt")).toBe("other line one\nline two\n");
    await bringBack(from(where), aside!.id, { beforeFile });

    expect(beforeFile).toHaveBeenCalledTimes(2);
    expect(p.read("other.txt")).toBe("the step's\n");
  });

  it("the other way round, while a build runs nothing is put back, let go of or set aside", async () => {
    await leaveCopy();
    const { makeSavePoint } = await import("../../src/process/save-points.js");
    const { setAside } = await import("../../src/process/set-aside.js");
    const request = "c0000000-0000-4000-8000-000000000001";
    const points = [(await makeSavePoint(top, request)).id, (await makeSavePoint(p.projectDir, request)).id];
    const { ProcessLimiter } = await import("../../src/process/limiter.js");
    const { acquire } = ProcessLimiter.prototype;
    const { noteProject } = await import("../../src/process/checkout-builds.js");
    // As the run that left the copy did it: its project is on the list, and it holds its lock.
    const build = new ProcessLimiter(p.henchDir, 3);
    await acquire.call(build);
    try {
      await noteProject(p.projectDir);
      for (const [i, dir] of [top, p.projectDir].entries()) {
        expect([await unsavedError("put-back", dir), await unsavedError("done", dir), await unsavedError("list", dir)])
          .toEqual([expect.stringMatching(RUNNING), expect.stringMatching(RUNNING), expect.stringMatching(RUNNING)]);
        await expect(setAside(dir, points[i]!)).rejects.toMatchObject({ code: "build-running" });
      }
      expect([p.read("other.txt"), p.copies().length]).toEqual(["the build's version\n", 1]);
    } finally {
      await build.release();
    }
    expect(await unsavedError("put-back", top)).toBeUndefined();
  });

  const projects = (): string => join(dirname(p.copiesDir()), "projects");

  it("a build notes its project once, and one that is gone counts as no build", async () => {
    const { noteProject, findBuild } = await import("../../src/process/checkout-builds.js");
    await noteProject(p.projectDir);
    await noteProject(p.projectDir);
    await noteProject(top);
    const files = readdirSync(join(projects(), "main"));
    expect(files.map((name) => readFileSync(join(projects(), "main", name), "utf-8"))).toEqual(["app/"]);
    rmSync(p.projectDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    expect(await findBuild(top)).toBeUndefined();
  });

  it("when it can't be noted, a build over unsaved files does not start, and another one goes on", async () => {
    mkdirSync(dirname(projects()), { recursive: true });
    writeFileSync(projects(), "in the way");
    p.leaveUnsavedFiles();

    const refused = await p.cmd();
    expect(refused.error?.message).toMatch(/^The build did not start, [^]*Nothing was changed\.$/);
    expect([refused.runs, p.copies()]).toEqual([[], []]);
    expect(readdirSync(join(p.henchDir, "locks")).filter((name) => name.endsWith(".lock"))).toEqual([]);

    p.git("add", "-A");
    p.git("commit", "-qm", "saved");
    p.cli.script(p.agent());
    const { error, runs } = await p.cmd({ "keep-unsaved": "false" });
    expect(error).toBeUndefined();
    expect(runs).toHaveLength(1);
    expect(existsSync(projects())).toBe(true);
  });
});
