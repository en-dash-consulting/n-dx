// @vitest-isolate: setupKeepUnsavedProject mocks child_process, which the scan of this file cannot see.
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { COPY_KEPT } from "../../src/process/unsaved-messages.js";
import { setupKeepUnsavedProject, type KeepUnsavedProject } from "../helpers/keep-unsaved-project.js";

/**
 * `hench unsaved put-back` when one of the files is in a state it cannot deal
 * with, or sits where a folder was. It is the way back for somebody who lost
 * something already, so one such file never keeps the others from coming back.
 */

let p: KeepUnsavedProject;

beforeEach(async () => { p = await setupKeepUnsavedProject(); });
afterEach(async () => { await p.dispose(); });

const mayReadAll = process.platform === "win32" || process.getuid?.() === 0;
const at = (path: string): string => join(p.projectDir, path);

async function unsaved(...args: string[]): Promise<any> {
  const { cmdUnsaved } = await import("../../src/cli/commands/unsaved.js");
  const from = p.printed.length;
  await cmdUnsaved([...args, p.projectDir], { format: "json" });
  return JSON.parse(p.printed.slice(from).join("\n"));
}

/** What a careless build does: everything back to the last commit, everything new gone. */
const resetAndClean = (): void => {
  p.git("reset", "-q", "--hard");
  p.git("clean", "-qfd", "-e", ".hench", "-e", ".rex");
};

async function buildThat(spoils: () => void): Promise<string> {
  p.cli.script(p.agent(spoils));
  const run = await p.run({ keepUnsaved: true });
  expect(run.status).toBe("failed");
  return run.id;
}

afterEach(() => { process.exitCode = 0; });

describe("put-back brings everything back", () => {
  it("when a file of the person's had become a folder", async () => {
    p.leaveUnsavedFiles();
    p.remove("other.txt");
    p.put("other.txt/inside.txt", "the person's\n");
    const paths = ["keep.txt", "notes.txt", "other.txt/inside.txt"];
    const before = p.stateOf(paths);
    await buildThat(resetAndClean);

    expect((await unsaved("put-back")).failed).toEqual([]);

    expect(p.stateOf(paths)).toEqual(before);
    expect((await unsaved("list")).copies[0].files.every((f: any) => f.file === "same" && f.index === "same")).toBe(true);
  });

  it("when a folder of the person's had become a file, and that file is not moved away again", async () => {
    p.put("conf/a.txt", "a\n");
    p.put("conf/b.txt", "b\n");
    p.git("add", "conf");
    p.git("commit", "-qm", "conf");
    p.leaveUnsavedFiles();
    rmSync(at("conf"), { recursive: true });
    p.put("conf", "a file now\n");
    const paths = ["conf", "other.txt", "keep.txt", "notes.txt"];
    const before = p.stateOf(paths);
    await buildThat(resetAndClean);

    expect((await unsaved("put-back")).failed).toEqual([]);

    expect(p.stateOf(paths)).toEqual(before);
  });

  it.skipIf(mayReadAll)("when the build made a file unreadable, which is moved into the copy", async () => {
    p.leaveUnsavedFiles();
    const before = p.stateOf(["other.txt", "keep.txt", "notes.txt"]);
    const id = await buildThat(() => {
      p.put("other.txt", "the build's\n");
      p.put("keep.txt", "the build's\n");
      chmodSync(at("keep.txt"), 0o000);
    });
    expect((await unsaved("list")).copies[0].files.find((f: any) => f.path === "keep.txt").file).toBe("changed");

    expect((await unsaved("put-back")).failed).toEqual([]);

    expect(p.stateOf(["other.txt", "keep.txt", "notes.txt"])).toEqual(before);
    expect(statSync(at("keep.txt")).mode & 0o777).toBe(0o644);
    const moved = join(p.copiesDir(), id, "replaced", "1", "files", "keep.txt");
    chmodSync(moved, 0o600);
    expect(readFileSync(moved, "utf-8")).toBe("the build's\n");
  });
});

describe("put-back names a file it cannot put back, and brings the others back", () => {
  it.skipIf(mayReadAll)("in a folder nobody may write to or look into", async () => {
    p.put("shut/a.txt", "the person's\n");
    p.leaveUnsavedFiles();
    const before = p.stateOf(["other.txt", "keep.txt", "notes.txt"]);
    await buildThat(() => {
      p.put("other.txt", "the build's\n");
      p.put("shut/a.txt", "the build's\n");
      chmodSync(at("shut"), 0o000);
    });
    try {
      const outcome = await unsaved("put-back");

      expect(outcome.failed.map((f: any) => f.path)).toEqual(["shut/a.txt"]);
      expect(process.exitCode).toBe(1);
      expect(p.stateOf(["other.txt", "keep.txt", "notes.txt"])).toEqual(before);
    } finally {
      chmodSync(at("shut"), 0o755);
    }
    expect((await unsaved("put-back")).putBack).toEqual(["shut/a.txt"]);
    expect(p.read("shut/a.txt")).toBe("the person's\n");
  });

  it("whose copy somebody changed", async () => {
    p.leaveUnsavedFiles();
    const id = await buildThat(() => { p.put("other.txt", "the build's\n"); p.remove("notes.txt"); });
    writeFileSync(join(p.copiesDir(), id, "files", "other.txt"), "tampered\n");

    const outcome = await unsaved("put-back");

    expect(outcome).toMatchObject({ putBack: ["notes.txt"], failed: [{ path: "other.txt" }] });
    expect(p.read("other.txt")).toBe("the build's\n");
  });

  it("while git's index is locked, and doing it again finishes it", async () => {
    p.leaveUnsavedFiles();
    const before = p.stateOf(["other.txt", "keep.txt", "notes.txt"]);
    await buildThat(() => { p.put("other.txt", "the build's\n"); p.put("keep.txt", "the build's\n"); p.git("add", "keep.txt"); });
    const lock = join(p.gitDir(), "index.lock");
    writeFileSync(lock, "");

    const outcome = await unsaved("put-back");

    expect(outcome).toMatchObject({ putBack: ["other.txt"], failed: [{ path: "keep.txt" }] });
    rmSync(lock);
    expect((await unsaved("put-back")).failed).toEqual([]);
    expect(p.stateOf(["other.txt", "keep.txt", "notes.txt"])).toEqual(before);
  });
});

describe("put-back keeps the staged versions it takes the place of", () => {
  const STAGED = "staged after the build, and nowhere else\n";
  /** What `replaced/1` holds of a path's index entry. */
  const keptVersion = (id: string, path: string): string => {
    const replaced = join(p.copiesDir(), id, "replaced", "1");
    const { files } = JSON.parse(readFileSync(join(replaced, "list.json"), "utf-8"));
    const [object] = files.find((file: any) => file.path === path).objects;
    return readFileSync(join(replaced, "index", object), "utf-8");
  };
  const stageOnly = (path: string): string => {
    p.put(path, STAGED);
    p.git("add", "-f", path);
    p.remove(path);
    return p.git("ls-files", "-s", path).split(" ")[1]!;
  };

  it("when a file had become a folder, also of a child that is only staged", async () => {
    p.leaveUnsavedFiles();
    const id = await buildThat(() => p.remove("notes.txt"));
    p.put("notes.txt/a.txt", STAGED);
    p.git("add", "notes.txt/a.txt");
    p.put("notes.txt/a.txt", "edited after staging\n");
    stageOnly("notes.txt/deep/b.txt");

    // Not staged by the person, so it goes back without an entry; staged, its entry takes the others' place.
    expect(await unsaved("put-back", id)).toMatchObject({ putBack: ["notes.txt"], failed: [] });

    expect(p.read("notes.txt")).toBe("the person's notes\n");
    expect([keptVersion(id, "notes.txt/a.txt"), keptVersion(id, "notes.txt/deep/b.txt")]).toEqual([STAGED, STAGED]);
    expect((await unsaved("list")).copies[0].replaced).toBe(2);
  });

  it("when a staged file of the person's had become a folder that is only staged", async () => {
    p.leaveUnsavedFiles();
    const id = await buildThat(() => { p.git("rm", "-q", "-f", "keep.txt"); });
    stageOnly("keep.txt/b.txt");

    expect((await unsaved("put-back", id)).failed).toEqual([]);

    expect(p.git("ls-files", "keep.txt")).toBe("keep.txt\n");
    expect(keptVersion(id, "keep.txt/b.txt")).toBe(STAGED);
  });

  it("when a folder had become a file", async () => {
    p.put("conf/a.txt", "the person's\n");
    p.git("add", "conf/a.txt");
    const id = await buildThat(() => { p.git("rm", "-q", "-r", "-f", "conf"); });
    p.put("conf", STAGED);
    p.git("add", "conf");
    p.put("conf", "edited after staging\n");

    expect(await unsaved("put-back", id)).toMatchObject({ putBack: ["conf/a.txt"], failed: [] });

    expect(p.read("conf/a.txt")).toBe("the person's\n");
    expect(keptVersion(id, "conf")).toBe(STAGED);
    expect((await unsaved("list")).copies[0].replaced).toBe(1);
  });

  it.each([
    ["git no longer has it", (object: string) => {
      rmSync(join(p.gitDir(), "objects", object.slice(0, 2), object.slice(2)), { force: true });
    }],
    ["it is half of a conflict", (object: string) => {
      p.git("rm", "-q", "--cached", "keep.txt/b.txt");
      const stages = [2, 3].map((stage) => `100644 ${object} ${stage}\tkeep.txt/b.txt\n`).join("");
      execFileSync("git", ["update-index", "--index-info"], { cwd: p.projectDir, input: stages });
    }],
  ])("or leaves the file alone and names it, when %s", async (_, spoil) => {
    p.leaveUnsavedFiles();
    const id = await buildThat(() => { p.git("rm", "-q", "-f", "keep.txt"); p.put("other.txt", "the build's\n"); });
    spoil(stageOnly("keep.txt/b.txt"));
    const index = p.git("ls-files", "-s", "keep.txt");

    const outcome = await unsaved("put-back", id);

    expect(outcome).toMatchObject({
      putBack: ["other.txt"], failed: [{ path: "keep.txt", reason: expect.stringContaining("keep.txt/b.txt") }],
    });
    expect(p.git("ls-files", "-s", "keep.txt")).toBe(index);
    expect(existsSync(at("keep.txt/b.txt"))).toBe(false);
    expect(p.read("other.txt")).toBe("the person's edit\n");
  });
});

describe("a commit made after put-back undoes nobody's work", () => {
  const stagedPaths = () => p.git("diff", "--cached", "--name-only").split("\n").filter(Boolean);
  const commitNewer = () => {
    p.put("other.txt", "somebody else's newer version\n");
    p.git("commit", "-qm", "newer", "--", "other.txt");
  };

  it("a file that was not staged is not staged afterwards, and the newer version is told", async () => {
    p.leaveUnsavedFiles();
    p.git("reset", "-q");
    await buildThat(() => p.put("other.txt", "the build's\n"));
    commitNewer();

    const outcome = await unsaved("put-back");

    expect(outcome).toMatchObject({ putBack: ["other.txt"], newer: ["other.txt"], failed: [] });
    expect(p.read("other.txt")).toBe("the person's edit\n");
    expect(stagedPaths()).toEqual([]);
    expect((await unsaved("list")).copies[0].files.find((f: any) => f.path === "other.txt")).toMatchObject({ file: "same", index: "same" });
  });

  it("a new file the agent committed is not staged as deleted", async () => {
    p.leaveUnsavedFiles();
    p.git("reset", "-q");
    await buildThat(() => {
      p.put("notes.txt", "the build's\n");
      p.git("add", "notes.txt");
      p.git("commit", "-qm", "feat: notes");
    });

    const outcome = await unsaved("put-back");

    expect(outcome).toMatchObject({ putBack: ["notes.txt"], newer: ["notes.txt"], failed: [] });
    expect(p.git("ls-files", "notes.txt")).toBe("notes.txt\n");
    expect(stagedPaths()).toEqual([]);
  });

  it("a file the person had staged is staged again, and the newer version is told", async () => {
    p.leaveUnsavedFiles();
    p.put("other.txt", "staged by the person\n");
    p.git("add", "other.txt");
    const [staged] = p.git("ls-files", "-s", "other.txt").split("\t");
    await buildThat(() => p.put("other.txt", "the build's\n"));
    commitNewer();

    expect(await unsaved("put-back")).toMatchObject({ putBack: ["other.txt"], newer: ["other.txt"], failed: [] });

    expect(p.git("ls-files", "-s", "other.txt").split("\t")[0]).toBe(staged);
  });

  it("nothing is put back in the middle of a merge, which a commit would then finish unseen", async () => {
    p.leaveUnsavedFiles();
    await buildThat(resetAndClean);
    const on = p.git("rev-parse", "--abbrev-ref", "HEAD").trim();
    p.git("checkout", "-qb", "theirs");
    p.put("other.txt", "theirs\n");
    p.git("commit", "-qm", "theirs", "--", "other.txt");
    p.git("checkout", "-q", on);
    p.put("other.txt", "ours\n");
    p.git("commit", "-qm", "ours", "--", "other.txt");
    expect(() => p.git("merge", "-q", "theirs")).toThrow();
    const before = p.git("status", "--porcelain", "--", "other.txt");
    expect(before).toBe("UU other.txt\n");

    expect(await unsaved("put-back"))
      .toMatchObject({ ok: false, code: "git-busy", said: expect.stringMatching(/in the middle of a merge/) });

    expect(p.git("status", "--porcelain", "--", "other.txt")).toBe(before);
  });

  it("a staged file is told when the commit from the start is gone from git", async () => {
    p.leaveUnsavedFiles();
    const id = await buildThat(() => p.put("keep.txt", "the build's\n"));
    const file = join(p.copiesDir(), id, "list.json");
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf-8")), head: "1".repeat(40) }));

    expect((await unsaved("put-back")).newer).toContain("keep.txt");
  });

  it("a file is told when a newer commit has a folder in its place", async () => {
    p.leaveUnsavedFiles();
    p.git("add", "notes.txt");
    await buildThat(() => p.remove("notes.txt"));
    p.git("reset", "-q");
    p.put("notes.txt/x", "somebody else's\n");
    p.git("add", "notes.txt");
    p.git("commit", "-qm", "a folder", "--", "notes.txt");

    expect(await unsaved("put-back")).toMatchObject({ newer: ["notes.txt"], failed: [] });
    expect(p.read("notes.txt")).toBe("the person's notes\n");
  });

  it("a file git was told not to look at comes back also when a newer commit deleted it", async () => {
    p.leaveUnsavedFiles();
    p.git("reset", "-q");
    p.git("update-index", "--skip-worktree", "other.txt");
    await buildThat(() => p.put("other.txt", "the build's\n"));
    p.git("update-index", "--no-skip-worktree", "other.txt");
    p.git("rm", "-q", "-f", "other.txt");
    p.git("commit", "-qm", "gone", "--", "other.txt");

    expect(await unsaved("put-back")).toMatchObject({ putBack: ["other.txt"], newer: ["other.txt"], failed: [] });
    expect(p.read("other.txt")).toBe("the person's edit\n");
  });

  it("nothing is told when the project did not move on", async () => {
    p.leaveUnsavedFiles();
    await buildThat(() => p.put("other.txt", "the build's\n"));
    expect((await unsaved("put-back")).newer).toEqual([]);
  });
});

describe("a run says it kept a copy only when the copy is still what it was", () => {
  const spoil = (alsoDo: (copy: string) => void) => {
    p.leaveUnsavedFiles();
    p.cli.script(p.agent(() => {
      p.put("other.txt", "the build's\n");
      p.remove("notes.txt");
      alsoDo(join(p.copiesDir(), readdirSync(p.copiesDir())[0]!));
    }));
    return p.run({ keepUnsaved: true });
  };

  it("not when the build deleted it", async () => {
    const run = await spoil((copy) => rmSync(copy, { recursive: true }));

    expect(run.status).toBe("failed");
    expect(run.error).toContain("  other.txt");
    expect(run.error).not.toContain(COPY_KEPT);
    expect(run.error).toMatch(/it was changed or deleted while the build was running, so it can't give them back/);
  });

  it("not of a file whose staged version the build deleted from it", async () => {
    p.leaveUnsavedFiles();
    p.put("keep.txt", "edited after staging\n");
    p.cli.script(p.agent(() => {
      p.put("keep.txt", "the build's\n");
      rmSync(join(p.copiesDir(), readdirSync(p.copiesDir())[0]!, "index"), { recursive: true });
    }));

    const run = await p.run({ keepUnsaved: true });

    expect(run.error).toMatch(/it can't give them back/);
  });

  it("and names the ones the build changed in it", async () => {
    const run = await spoil((copy) => writeFileSync(join(copy, "files", "other.txt"), "tampered\n"));

    expect(run.error).toContain(`${COPY_KEPT}\nIts copy of these was changed or deleted while the build was running, ` +
      "so it can't give them back:\n  other.txt");
  });
});

it("list says how much was moved into the copy by putting back, which done deletes as well", async () => {
  p.leaveUnsavedFiles();
  await buildThat(() => { p.put("other.txt", "the build's\n"); });
  expect((await unsaved("list")).copies[0].replaced).toBe(0);
  p.put("other.txt", "words after the build\n");
  await unsaved("put-back");
  expect((await unsaved("list")).copies[0].replaced).toBe(1);
});

it("put-back keeps what the person wrote after the build, each time it is used", async () => {
  p.leaveUnsavedFiles();
  const id = await buildThat(() => { p.put("other.txt", "the build's\n"); });
  p.put("other.txt", "words after the build\n");
  await unsaved("put-back");
  mkdirSync(at("empty"), { recursive: true });
  p.put("other.txt", "later words\n");
  await unsaved("put-back");

  expect(p.read("other.txt")).toBe("the person's edit\n");
  const kept = [1, 2].map((n) => readFileSync(join(p.copiesDir(), id, "replaced", String(n), "files", "other.txt"), "utf-8"));
  expect(kept).toEqual(["words after the build\n", "later words\n"]);
  expect(existsSync(at("empty"))).toBe(true);
});
