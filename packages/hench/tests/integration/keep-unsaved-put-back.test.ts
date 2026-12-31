// @vitest-isolate: setupKeepUnsavedProject mocks child_process, which the scan of this file cannot see.
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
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
