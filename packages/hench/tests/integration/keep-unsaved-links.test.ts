// @vitest-isolate: setupKeepUnsavedProject mocks child_process, which the scan of this file cannot see.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setupKeepUnsavedProject, type KeepUnsavedProject } from "../helpers/keep-unsaved-project.js";

/**
 * A link git ignores counts by what the file it leads to holds, as that file
 * would in its place. Whole `--keep-unsaved` runs in a real repository.
 */

const KEY = "a private key\n";
/** A hook's line that ends it for every commit but the one of the build's work. */
const IN_WORK_COMMIT = "git diff --cached --quiet -- app.txt && exit 0";

let p: KeepUnsavedProject;
/** A folder outside the project. */
let far: string;

beforeEach(async () => {
  p = await setupKeepUnsavedProject("hench-keep-links-");
  far = mkdtempSync(join(realpathSync(tmpdir()), "hench-keep-far-"));
  p.cleanup.push(far);
  p.put(".gitignore", `${p.read(".gitignore")}out/\nsecret.env\n`);
  p.git("commit", "-qam", "ignore some");
});
afterEach(async () => { await p.dispose(); });

const farFile = (name: string, content: string): string => {
  writeFileSync(join(far, name), content);
  return join(far, name);
};
const link = (path: string, to: string): void => {
  mkdirSync(join(p.projectDir, path, ".."), { recursive: true });
  symlinkSync(to, join(p.projectDir, path));
};
const build = (extra: () => void = () => {}) => {
  p.cli.script(p.agent(extra));
  return p.run({ keepUnsaved: true });
};

describe.skipIf(process.platform === "win32")("a link git ignores", () => {
  const PLACES = ["secret.env", "out/link"];

  it.each(PLACES)("counts by what the file outside the project holds, and by its own text (%s)", async (path) => {
    const to = farFile("key.txt", KEY);
    link(path, to);
    const from = p.head();

    const run = await build(() => { p.put("copy.txt", KEY); link("same-link", to); });

    expect([run.status, p.head()]).toEqual(["failed", from]);
    expect(run.error).toContain(`  copy.txt (it holds the same as ${path})`);
    expect(run.error).toContain(`  same-link (it holds the same as ${path})`);
  });

  it.each(PLACES)("is known with plain line ends, and when it leads to another link (%s)", async (path) => {
    farFile("key.txt", "one\r\ntwo\r\n");
    symlinkSync("key.txt", join(far, "next"));
    link(path, join(far, "next"));

    const run = await build(() => p.put("copy.txt", "one\ntwo\n"));

    expect(run.error).toContain(`  copy.txt (it holds the same as ${path})`);
  });

  it.each(PLACES.flatMap((path) => [
    { path, what: "the file", change: () => { farFile("key.txt", "a newer key\n"); } },
    { path, what: "the link", change: () => {
      p.remove(path);
      link(path, farFile("other.txt", "a newer key\n"));
    } },
  ]))("is read again before a commit hook when $what changed ($path)", async ({ path, change }) => {
    link(path, farFile("key.txt", KEY));
    p.hook("pre-commit", IN_WORK_COMMIT, `cp ${path} copy.txt`, "git add copy.txt");
    const from = p.head();

    const run = await build(change);

    expect([run.status, run.error]).toEqual(["completed", undefined]);
    expect(p.committedSince(from)).toEqual(["app.txt", "new.txt"]);
    expect(p.output()).toContain(`took copy.txt (it holds the same as ${path}) out of it`);
  });

  it.each(PLACES)("does not hold any more what was in a file that is gone, so there is no commit without it (%s)", async (path) => {
    link(path, farFile("key.txt", KEY));
    const from = p.head();
    p.hook("pre-commit", IN_WORK_COMMIT, `cp ${path} copy.txt`, "git add copy.txt", `rm copy.txt '${join(far, "key.txt")}'`);

    const run = await build();

    expect([run.status, p.head()]).toEqual(["failed", from]);
    expect(run.error).toContain(`copy.txt (it holds the same as ${path})`);
  });

  it("to a folder, a pipe or nothing is not read", async () => {
    farFile("key.txt", KEY);
    execFileSync("mkfifo", [join(far, "pipe")]);
    link("secret.env", join(far, "pipe"));
    link("out/folder", far);
    link("out/nowhere", join(far, "nowhere"));
    link("out/itself", "itself");

    const run = await build(() => p.put("copy.txt", KEY));

    expect([run.status, run.error]).toEqual(["completed", undefined]);
    expect(run).not.toHaveProperty("ignoredUnchecked");
  });

  it("to a file git does not ignore does not count: that file has its own rules", async () => {
    p.leaveUnsavedFiles();
    link("out/notes", "../notes.txt");
    link("secret.env", "notes.txt");

    const run = await build(() => p.put("copy.txt", p.read("notes.txt")));

    expect(run.error).toContain("  copy.txt (it holds the same as notes.txt)");
    expect(run.error).not.toMatch(/secret\.env|out\/notes/);
    expect(run.unsavedRefusal?.code).toBe("unsaved-draft-copied");
  });

  it("to one in an ignored folder or git's own counts", async () => {
    p.put("out/key.txt", KEY);
    p.put(".git/token", "a token\n");
    link("secret.env", "out/key.txt");
    link("out/token", "../.git/token");

    const run = await build(() => { p.put("copy.txt", KEY); p.put("token.txt", "a token\n"); });

    expect(run.error).toContain("  copy.txt (it holds the same as secret.env)");
    expect(run.error).toContain("  token.txt (it holds the same as out/token)");
  });

  it.each(PLACES)("does not count when the last commit holds what it leads to, but its text does (%s)", async (path) => {
    const to = farFile("sample.txt", p.read("other.txt"));
    link(path, to);

    const run = await build(() => { p.put("copy.txt", p.read("other.txt")); link("same-link", to); });

    expect(run.error).toContain(`  same-link (it holds the same as ${path})`);
    expect(run.error).not.toContain("copy.txt");
  });

  it("in a folder is held to the same limits as a file there", async () => {
    const { readIgnored, readPast } = await import("../../src/process/unsaved-ignored.js");
    link("out/link", farFile("large.txt", "x".repeat(200)));
    p.put("copy.txt", "x".repeat(200));
    const copy = p.git("hash-object", "copy.txt").trim();

    const ignored = await readIgnored(p.projectDir, () => false, { files: 9, fileBytes: 100, bytes: 1_000 });
    expect([[...ignored.past.keys()], ignored.held.has(copy)]).toEqual([["out/link"], false]);

    await readPast(p.projectDir, ignored, ignored, [], [200]);
    expect(ignored.held.get(copy)).toBe("out/link");
  });
});

vi.setConfig({ testTimeout: 60_000 });
