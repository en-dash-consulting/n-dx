// @vitest-isolate: setupKeepUnsavedProject mocks child_process, which the scan of this file cannot see.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { appendFileSync, chmodSync, mkdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setupKeepUnsavedProject, type KeepUnsavedProject } from "../helpers/keep-unsaved-project.js";

/**
 * What files in a folder git ignores held when a `--keep-unsaved` run started
 * is in no commit under another name. Whole runs in a real repository.
 */

const posix = process.platform !== "win32";
const KEY = "a private key\n";
const PAGE = "<h1>the build's page</h1>\n";
/** A hook's line that ends it for every commit but the one of the build's work. */
const IN_WORK_COMMIT = "git diff --cached --quiet -- app.txt && exit 0";
/** More than is read of one file at the start. */
const LARGE = 17 * 1024 * 1024;

let p: KeepUnsavedProject;

beforeEach(async () => {
  p = await setupKeepUnsavedProject("hench-keep-folders-");
  p.put(".gitignore", `${p.read(".gitignore")}out/\ndist/\nnode_modules/\nsite-packages/\nsecret.env\n`);
  p.git("commit", "-qam", "ignore folders");
  p.put("out/deep/key.txt", KEY);
});
afterEach(async () => { await p.dispose(); });

const at = (path: string): string => join(p.projectDir, path);
const remove = (path: string): void => rmSync(at(path), { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
const idOf = (path: string): string => p.git("hash-object", "--", path).trim();
const blobsEverCommitted = (): string[] =>
  [...new Set(p.git("log", "-g", "--format=%H", "HEAD").split("\n").filter(Boolean))]
    .flatMap((commit) => p.git("ls-tree", "-r", commit).split("\n").filter(Boolean).map((line) => line.split(/\s/)[2]!));
const build = (extra: () => void, message?: string | null) => {
  p.cli.script(p.agent(extra, message));
  return p.run({ keepUnsaved: true });
};
const large = (path: string, last: string): void => {
  p.put(path, "");
  writeFileSync(at(path), Buffer.concat([Buffer.alloc(LARGE, 1), Buffer.from(last)]));
};

describe("what a file in an ignored folder held at the start", () => {
  it.each([
    ["as it still is", () => {}],
    ["that was moved", () => renameSync(at("out/deep/key.txt"), at("out/other.txt"))],
    ["that was deleted", () => remove("out")],
    ["that was overwritten", () => p.put("out/deep/key.txt", "new\n")],
  ])("is not committed under another name, %s: both files are named, and what to do", async (_how, then) => {
    const from = p.head();

    const run = await build(() => { p.put("copy.txt", KEY); then(); });

    expect([run.status, p.head()]).toEqual(["failed", from]);
    expect(run.error).toContain("  copy.txt (it holds the same as out/deep/key.txt)");
    expect(run.error).toMatch(/left over from an earlier build, delete it there/);
    expect(p.read("new.txt")).toBe("the run's new file\n");
  });

  it("is found in a file that was moved out of the folder", async () => {
    const run = await build(() => renameSync(at("out/deep/key.txt"), at("key.txt")));

    expect(run.error).toContain("  key.txt (it holds the same as out/deep/key.txt)");
  });

  it("is known with plain line ends too", async () => {
    p.put("out/deep/key.txt", "one\r\ntwo\r\n");

    const run = await build(() => p.put("copy.txt", "one\ntwo\n"));

    expect(run.error).toContain("  copy.txt (it holds the same as out/deep/key.txt)");
  });

  it("is named when the agent committed it itself, here or on another branch", async () => {
    const run = await build(() => {
      p.put("copy.txt", KEY);
      p.git("add", "copy.txt");
      p.git("commit", "-qm", "feat: the app", "--", "copy.txt");
      p.git("branch", "side");
      p.git("reset", "-q", "--soft", "HEAD~1");
      p.git("rm", "-q", "--cached", "copy.txt");
      remove("copy.txt");
      p.put("second.txt", KEY);
      p.git("add", "second.txt");
      p.git("commit", "-qm", "wip", "--", "second.txt");
    });

    expect(run.status).toBe("failed");
    expect(run.error).toMatch(/ {2}second\.txt in commit [0-9a-f]{8} \(it holds the same as out\/deep\/key\.txt\)/);
    expect(run.error).toMatch(/ {2}copy\.txt in commit [0-9a-f]{8} \(it holds the same as out\/deep\/key\.txt\)/);
  });

  it("is taken out again when a hook adds it, and named", async () => {
    p.hook("pre-commit", IN_WORK_COMMIT, "cp out/deep/key.txt copy.txt", "git add copy.txt");
    const from = p.head();

    const run = await build(() => {});

    expect([run.status, run.error]).toEqual(["completed", undefined]);
    expect(p.committedSince(from)).toEqual(["app.txt", "new.txt"]);
    expect(p.output()).toContain("took copy.txt (it holds the same as out/deep/key.txt) out of it");
    expect(blobsEverCommitted()).not.toContain(idOf("copy.txt"));
  });

  it.each([true, false])("does not count when git's history has it (in the last commit: %s), or it is a few common bytes", async (isLast) => {
    p.put("old.txt", KEY);
    p.git("add", "old.txt");
    p.git("commit", "-qm", "old");
    if (!isLast) {
      p.put("old.txt", "newer\n");
      p.git("commit", "-qam", "newer");
    }
    p.put("out/flag", "true\n");
    p.put("out/empty", "");

    const run = await build(() => { p.put("copy.txt", KEY); p.put("flag", "true\n"); p.put("empty", ""); });

    expect([run.status, run.error]).toEqual(["completed", undefined]);
    expect(p.git("show", "HEAD:copy.txt")).toBe(KEY);
  });

  it("is known in an ignored folder of a submodule", async () => {
    const origin = `${p.projectDir}-lib`;
    p.cleanup.push(origin);
    p.git("init", "-q", origin);
    writeFileSync(join(origin, ".gitignore"), "cache/\n");
    p.git("-C", origin, "add", ".gitignore");
    p.git("-C", origin, "-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qm", "lib");
    p.git("-c", "protocol.file.allow=always", "submodule", "--quiet", "add", origin, "lib");
    p.git("commit", "-qm", "a library");
    p.put("lib/cache/token.txt", "a token\n");

    const run = await build(() => p.put("copy.txt", "a token\n"));

    expect(run.error).toContain("  copy.txt (it holds the same as lib/cache/token.txt)");
  });

  it.skipIf(!posix)("is for a link its own text, and what it leads to is not read", async () => {
    mkdirSync(at(".git/elsewhere"));
    writeFileSync(at(".git/elsewhere/far.txt"), "far away\n");
    symlinkSync("../.git/elsewhere", at("out/link"));

    const run = await build(() => { p.put("far.txt", "far away\n"); symlinkSync("../.git/elsewhere", at("same-link")); });

    expect(run.error).toContain("  same-link (it holds the same as out/link)");
    expect(run.error).not.toContain("far.txt");
  });
});

it("node_modules, site-packages and repositories inside an ignored folder are not read", async () => {
  p.put("out/node_modules/a/index.js", "a package\n");
  p.put("out/lib/site-packages/b.py", "another package\n");
  p.put("out/clone/file.txt", "a repository's file\n");
  p.git("init", "-q", "out/clone");
  p.git("init", "-q", "--bare", "out/bare.git");
  const description = p.read("out/bare.git/description");

  const run = await build(() => {
    p.put("a.js", "a package\n");
    p.put("b.py", "another package\n");
    p.put("c.txt", "a repository's file\n");
    p.put("d.txt", description);
  });

  expect([run.status, run.error]).toEqual(["completed", undefined]);
  expect(run).not.toHaveProperty("ignoredUnchecked");
});

describe("a build that writes a page and copies it to an ignored folder passes", () => {
  it.each([
    ["the page first", ["page.html", "dist/page.html"]],
    ["the copy first", ["dist/page.html", "page.html"]],
  ])("%s", async (_order, paths) => {
    const from = p.head();

    const run = await build(() => { for (const path of paths) p.put(path, PAGE); });

    expect([run.status, run.error]).toEqual(["completed", undefined]);
    expect(p.committedSince(from)).toEqual(["app.txt", "new.txt", "page.html"]);
  });

  it("also when a commit hook copies it once more, and adds that", async () => {
    p.hook("pre-commit", IN_WORK_COMMIT, "cp page.html dist/again.html", "cp dist/page.html public.html", "git add public.html");
    const from = p.head();

    const run = await build(() => { p.put("page.html", PAGE); p.put("dist/page.html", PAGE); });

    expect([run.status, run.error]).toEqual(["completed", undefined]);
    expect(p.committedSince(from)).toEqual(["app.txt", "new.txt", "page.html", "public.html"]);
  });
});

describe("a file past what is read at the start", () => {
  it("is compared before the commit when something has its size", async () => {
    large("out/data.bin", "one");
    const from = p.head();

    const run = await build(() => { large("copy.bin", "one"); large("other.bin", "two"); });

    expect([run.status, p.head()]).toEqual(["failed", from]);
    expect(run.error).toContain("  copy.bin (it holds the same as out/data.bin)");
    expect(run.error).not.toContain("other.bin");
    expect(run).not.toHaveProperty("ignoredUnchecked");
  });

  it("is compared with what a hook adds", async () => {
    large("out/data.bin", "one");
    p.hook("pre-commit", IN_WORK_COMMIT, "cp out/data.bin copy.bin", "git add copy.bin");

    await build(() => {});

    expect(p.output()).toContain("took copy.bin (it holds the same as out/data.bin) out of it");
  });

  it("that is not as it was is named in the output and the record, and the build goes on", async () => {
    large("out/data.bin", "one");

    const run = await build(() => { large("copy.bin", "one"); appendFileSync(at("out/data.bin"), "more"); });

    expect([run.status, run.error]).toEqual(["completed", undefined]);
    expect(run.ignoredUnchecked).toEqual([{ path: "out/data.bin", why: "changed" }]);
    expect(p.output().match(/could not compare[^\n]*out\/data\.bin/g)).toHaveLength(1);
    const { loadRun } = await import("../../src/store/runs.js");
    expect((await loadRun(p.henchDir, run.id)).ignoredUnchecked).toEqual(run.ignoredUnchecked);
  });
});

describe("what could not be read", () => {
  it.skipIf(!posix || process.getuid?.() === 0)("is named in the output and the record, and the build goes on", async () => {
    p.put("out/closed/a.txt", "a file nobody can list\n");
    p.put("out/shut.txt", "a file nobody can read\n");
    chmodSync(at("out/closed"), 0);
    chmodSync(at("out/shut.txt"), 0);
    chmodSync(at("out/deep/key.txt"), 0o600);

    const run = await build(() => {}).finally(() => chmodSync(at("out/closed"), 0o755));

    expect([run.status, run.error]).toEqual(["completed", undefined]);
    expect(run.ignoredUnchecked).toEqual([{ path: "out/closed/", why: "unreadable" }, { path: "out/shut.txt", why: "unreadable" }]);
    expect(p.output()).toMatch(/could not read[^\n]*out\/closed\/, out\/shut\.txt/);
  });

  it("is a folder with more files than are listed, and only what fits into the bounds is known", async () => {
    const { readIgnored } = await import("../../src/process/unsaved-ignored.js");
    for (const name of ["a", "b", "c"]) p.put(`dist/${name}.txt`, `${name.repeat(20)}\n`);
    remove("out");

    const few = await readIgnored(p.projectDir, () => false, { files: 2, fileBytes: 100, bytes: 1_000 });
    expect([...few.unchecked]).toEqual([["dist/", "too-many"]]);
    expect(few.held.size).toBe(2);

    const small = await readIgnored(p.projectDir, () => false, { files: 9, fileBytes: 100, bytes: 50 });
    expect([small.held.size, small.past.size, small.unchecked.size]).toEqual([2, 1, 0]);
  });
});

describe("what an ignored file holds right before a commit hook runs", () => {
  const COPIES = (from: string): string[] => [IN_WORK_COMMIT, `cp ${from} copy.txt`, "git add copy.txt"];

  it.each(["out/deep/key.txt", "secret.env", "dist/fresh.txt"])("counts for that commit (%s)", async (path) => {
    p.put("secret.env", "PASSWORD=1\n");
    p.hook("pre-commit", ...COPIES(path));
    const from = p.head();

    const run = await build(() => p.put(path, "changed by the build\n"));

    expect([run.status, run.error]).toEqual(["completed", undefined]);
    expect(p.committedSince(from)).toEqual(["app.txt", "new.txt"]);
    expect(p.output()).toContain(`took copy.txt (it holds the same as ${path}) out of it`);
  });

  it("does not count when git's history has it", async () => {
    p.put("old.txt", "an old page\n");
    p.git("add", "old.txt");
    p.git("commit", "-qm", "old");
    p.git("rm", "-q", "old.txt");
    p.git("commit", "-qm", "gone");
    p.hook("pre-commit", ...COPIES("dist/old.txt"));

    await build(() => p.put("dist/old.txt", "an old page\n"));

    expect(p.git("show", "HEAD:copy.txt")).toBe("an old page\n");
  });

  it("is read again only where size or times changed, and not at all without such a hook", async () => {
    const { readIgnored, readIgnoredNow } = await import("../../src/process/unsaved-ignored.js");
    p.put("out/other.txt", "another file\n");
    const ignored = await readIgnored(p.projectDir, () => false);
    const before = ignored.seen.get("out/other.txt");
    p.put("out/deep/key.txt", "a newer key\n");

    const now = await readIgnoredNow(p.projectDir, ignored, new Set());

    expect(now.held.get(idOf("out/deep/key.txt"))).toBe("out/deep/key.txt");
    expect(ignored.seen.get("out/other.txt")).toBe(before);
    expect(ignored.held.has(idOf("out/deep/key.txt"))).toBe(false);

    const run = await build(() => p.put("dist/page.html", PAGE));
    expect(run.status).toBe("completed");
  });
});

vi.setConfig({ testTimeout: 60_000 });
