// @vitest-isolate: setupKeepUnsavedProject mocks child_process, which the scan of this file cannot see.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { chmodSync, statSync } from "node:fs";
import { join } from "node:path";
import { setupKeepUnsavedProject, type KeepUnsavedProject } from "../helpers/keep-unsaved-project.js";

/**
 * A `--keep-unsaved` run knows the person's files by what is in them and by
 * their permissions, not only by name. Whole runs in a real repository.
 */

const posix = process.platform !== "win32";
const SECRET = "PASSWORD=1\n";
const DRAFT = "the person's notes\n";
/** A hook's `if` for the commit of the build's work only. */
const IN_WORK_COMMIT = "if ! git diff --cached --quiet -- app.txt; then";

let p: KeepUnsavedProject;

beforeEach(async () => { p = await setupKeepUnsavedProject("hench-keep-content-"); });
afterEach(async () => { await p.dispose(); });

const blobsOfHistory = (): string[] => p.git("log", "--all", "-m", "--raw", "--no-abbrev", "--format=").split("\n")
  .filter(Boolean).map((line) => line.split(" ")[3]!);
const idOf = (path: string): string => p.git("hash-object", "--", path).trim();
const attributes = (text: string): void => {
  p.put(".gitattributes", text);
  p.git("add", ".gitattributes");
  p.git("commit", "-qm", "attributes");
};
const mode = (path: string): number => statSync(join(p.projectDir, path)).mode & 0o7777;
const chmod = (path: string, to: number): void => chmodSync(join(p.projectDir, path), to);

describe("a commit hook and a file git ignores", () => {
  beforeEach(() => {
    p.put(".gitignore", `${p.read(".gitignore")}secret.env\n`);
    p.git("commit", "-qam", "ignore one");
    p.put("secret.env", SECRET);
    p.put(".rex/pending-proposals.json", "[]\n");
  });

  it.each([true, false])("adds it: no commit holds it (other files unsaved: %s)", async (withUnsaved) => {
    if (withUnsaved) p.leaveUnsavedFiles();
    p.hook("pre-commit", "git add -f secret.env");
    p.cli.script(p.agent());

    const run = await p.run({ keepUnsaved: true });

    expect([run.status, run.error]).toEqual(["completed", undefined]);
    expect(blobsOfHistory()).not.toContain(idOf("secret.env"));
    // The planning commit and the work commit.
    expect(p.output().match(/1 file\(s\) that git ignored before the build/g)).toHaveLength(2);
    expect(p.git("ls-files", "secret.env")).toBe("");
  });

  it.each([true, false])("copies it to another name: no commit holds it, and it is said (other files unsaved: %s)", async (withUnsaved) => {
    if (withUnsaved) p.leaveUnsavedFiles();
    p.hook("pre-commit", "cp secret.env copied.env", "git add copied.env");
    p.cli.script(p.agent());

    const run = await p.run({ keepUnsaved: true });

    expect(blobsOfHistory()).not.toContain(idOf("secret.env"));
    expect(p.output()).toMatch(/took copied\.env \(it holds the same as secret\.env\) out of it/);
    // The copy is in the folder when the build ends, and a commit would take it.
    expect(run.status).toBe("failed");
    expect(run.error).toContain("  copied.env (it holds the same as secret.env)");
    expect(p.staged().filter((path) => path !== "keep.txt")).toEqual([]);
  });

  it.each([
    ["with bytes that are no text", `${"\0"}${"x\r\n".repeat(500_000)}`, "cp"],
    // The first line ends right where one piece that is read stops and the next begins.
    ["with other line ends", `${"x".repeat(4 * 1024 * 1024 - 1)}\r\nend\r\n`, "tr -d '\\r' <"],
  ])("copies a large one, %s: no commit holds it", async (_what, content, copy) => {
    p.put("secret.env", content);
    p.hook("pre-commit", copy === "cp" ? "cp secret.env copied.env" : `${copy} secret.env > copied.env`, "git add copied.env");
    p.cli.script(p.agent());

    await p.run({ keepUnsaved: true });

    expect(p.output()).toMatch(/took copied\.env \(it holds the same as secret\.env\) out of it/);
    expect(blobsOfHistory()).not.toContain(p.git("hash-object", "--no-filters", "copied.env").trim());
  });

  it("copies a large one a filter changes: no commit holds the filtered form", async () => {
    attributes("*.env filter=upper\n");
    p.git("config", "filter.upper.clean", "tr a-z A-Z");
    p.put("secret.env", "password\n".repeat(200_000));
    p.hook("pre-commit", "cp secret.env copied.env", "git add copied.env");
    p.cli.script(p.agent());

    await p.run({ keepUnsaved: true });

    expect(p.output()).toMatch(/took copied\.env \(it holds the same as secret\.env\) out of it/);
    expect(blobsOfHistory()).not.toContain(idOf("secret.env"));
  });

  it("copies it during the work commit only: the commit goes through without it", async () => {
    p.hook("pre-commit", IN_WORK_COMMIT, "cp secret.env copied.env; git add copied.env; fi");
    const from = p.head();
    p.cli.script(p.agent());

    const run = await p.run({ keepUnsaved: true });

    expect([run.status, run.error]).toEqual(["completed", undefined]);
    expect(p.committedSince(from)).toEqual(["app.txt", "new.txt"]);
    expect(p.output()).toMatch(/took copied\.env \(it holds the same as secret\.env\) out of it/);
    expect(blobsOfHistory()).not.toContain(idOf("secret.env"));
  });

  describe.each([
    ["core.autocrlf=input", () => { p.git("config", "core.autocrlf", "input"); }],
    ["text=auto", () => attributes("* text=auto\n")],
    // Only the copy's name has it: git says nothing of it for the file it was made from.
    ["text=auto for the copy alone", () => attributes("copied.env text=auto\n")],
  ])("whose line ends git changes, by %s", (_how, setUp) => {
    it.each([
      ["a small one", "USER=me\r\nPASSWORD=1\r\n"],
      ["a large one", "PASSWORD=1\r\n".repeat(200_000)],
    ])("copies %s: no commit holds it either way", async (_size, content) => {
      setUp();
      p.put("secret.env", content);
      const from = p.head();
      p.hook("pre-commit", IN_WORK_COMMIT, "cp secret.env copied.env; git add copied.env; fi");
      p.cli.script(p.agent());

      const run = await p.run({ keepUnsaved: true });

      const asCommitted = idOf("copied.env");
      const asItIs = p.git("hash-object", "--no-filters", "copied.env").trim();
      expect(asCommitted).not.toBe(asItIs);
      expect([run.status, run.error]).toEqual(["completed", undefined]);
      expect(p.committedSince(from)).toEqual(["app.txt", "new.txt"]);
      expect(p.output()).toMatch(/took copied\.env \(it holds the same as secret\.env\) out of it/);
      expect(blobsOfHistory()).not.toContain(asCommitted);
      expect(blobsOfHistory()).not.toContain(asItIs);
    });
  });

  it.each([
    ["only an earlier commit held: no new commit holds it", false],
    ["the last commit holds in another file: that is no copy", true],
  ])("copies one whose content %s", async (_what, stillThere) => {
    p.put("sample.env", SECRET);
    p.git("add", "sample.env");
    p.git("commit", "-qm", "sample");
    if (!stillThere) p.git("rm", "-q", "sample.env");
    if (!stillThere) p.git("commit", "-qm", "no sample");
    const from = p.head();
    p.hook("pre-commit", IN_WORK_COMMIT, "cp secret.env copied.env; git add copied.env; fi");
    p.cli.script(p.agent());

    const run = await p.run({ keepUnsaved: true });

    expect([run.status, run.error]).toEqual(["completed", undefined]);
    expect(p.committedSince(from)).toEqual(["app.txt", ...(stillThere ? ["copied.env"] : []), "new.txt"]);
    expect(p.output().includes("took copied.env (it holds the same as secret.env) out of it")).toBe(!stillThere);
  });
});

describe("what the agent staged of a file git ignores, when the folder has something else", () => {
  beforeEach(() => {
    p.put(".gitignore", `${p.read(".gitignore")}secret.env\n`);
    p.git("commit", "-qam", "ignore one");
    p.put("secret.env", SECRET);
  });

  it.each([
    ["a copy it deleted again", "copied.env", () => p.remove("copied.env")],
    ["a copy it wrote over", "copied.env", () => p.put("copied.env", "NAME=\n")],
    ["a file git tracks it changed back", "other.txt", () => p.put("other.txt", "other line one\nline two\n")],
  ])("is refused: %s", async (_what, path, then) => {
    const from = p.head();
    p.cli.script(p.agent(() => {
      p.put(path, SECRET);
      p.git("add", path);
      then();
    }));

    const run = await p.run({ keepUnsaved: true });

    expect([run.status, p.head()]).toEqual(["failed", from]);
    expect(run.error).toContain(`  ${path} (it holds the same as secret.env)`);
  });

  it("is refused also when the folder has the content and git's index does not", async () => {
    p.cli.script(p.agent(() => {
      p.put("copied.env", "NAME=\n");
      p.git("add", "copied.env");
      p.put("copied.env", SECRET);
    }));

    const run = await p.run({ keepUnsaved: true });

    expect(run.status).toBe("failed");
    expect(run.error).toContain("  copied.env (it holds the same as secret.env)");
  });
});

describe("a copy of an unsaved draft", () => {
  const copies = (): void => p.put("docs/copy.txt", DRAFT);
  const WHAT_TO_DO = /Save the originals in git first: notes\.txt\.\nThen commit the build's work as well, or set it aside and build again\./;

  it.each([
    ["in the folder", "docs/copy.txt", copies],
    ["staged and then deleted", "docs/copy.txt", () => { copies(); p.git("add", "docs/copy.txt"); p.remove("docs/copy.txt"); }],
    ["in a file git tracks", "app.txt", () => p.put("app.txt", DRAFT)],
  ])("stops the build before its commit, and both files are named: %s", async (_where, path, extra) => {
    p.leaveUnsavedFiles();
    const from = p.head();
    p.cli.script(p.agent(extra));

    const run = await p.run({ keepUnsaved: true });

    expect([run.status, p.head()]).toEqual(["failed", from]);
    expect(run.error).toContain(`  ${path} (it holds the same as notes.txt)`);
    expect(run.error).toMatch(WHAT_TO_DO);
    expect(p.output().split("(it holds the same as notes.txt)")).toHaveLength(2);
    expect(run.unsavedRefusal).toEqual({ code: "unsaved-draft-copied", files: [{ path, copyOf: "notes.txt" }] });
    expect(run).not.toHaveProperty("unsavedTouched");
    expect([p.read("new.txt"), p.read("notes.txt")]).toEqual(["the run's new file\n", DRAFT]);
    expect(p.copies()).toEqual([]);
    // It is on the saved record, where the app reads it.
    const { loadRun } = await import("../../src/store/runs.js");
    expect((await loadRun(p.henchDir, run.id)).unsavedRefusal).toEqual(run.unsavedRefusal);
  });

  it("that the agent committed itself fails the build, which names the commit and leaves it", async () => {
    p.leaveUnsavedFiles();
    let commit = "";
    p.cli.script(p.agent(() => {
      copies();
      p.git("add", "new.txt", "docs/copy.txt");
      p.git("commit", "-qm", "feat: the app", "--", "app.txt", "new.txt", "docs/copy.txt");
      commit = p.head();
    }, null));

    const run = await p.run({ keepUnsaved: true });

    expect([run.status, p.head()]).toEqual(["failed", commit]);
    expect(run.error!.split(`docs/copy.txt in commit ${commit.slice(0, 8)} (it holds the same as notes.txt)`)).toHaveLength(2);
    expect(run.unsavedRefusal).toEqual({
      code: "unsaved-draft-copied", files: [{ path: "docs/copy.txt", copyOf: "notes.txt", commit }],
    });
  });

  it.each([
    ["committed", () => { p.git("add", "app.txt", "new.txt", "docs/copy.txt"); p.git("commit", "-qm", "the build's work"); }],
    ["set aside", () => p.git("stash", "push", "-q", "-u", "--", "app.txt", "new.txt", "docs/copy.txt")],
  ])("is none once the draft is saved and the build's work is %s: the same build passes", async (how, settle) => {
    p.put("notes.txt", DRAFT);
    p.cli.script(p.agent(copies), p.agent(() => { copies(); p.put("app.txt", `${how}\n`); p.git("add", "app.txt"); }));
    expect((await p.run({ keepUnsaved: true })).status).toBe("failed");
    p.git("add", "notes.txt");
    p.git("commit", "-qm", "my notes", "--", "notes.txt");
    settle();

    const run = await p.run({ keepUnsaved: true });

    expect([run.status, run.error]).toEqual(["completed", undefined]);
    expect(run).not.toHaveProperty("unsavedRefusal");
    expect(p.git("show", "HEAD:app.txt")).toBe(`${how}\n`);
    expect(p.git("show", "HEAD:docs/copy.txt")).toBe(DRAFT);
  });

  it("that a hook adds is taken out of n-dx's commit, and named", async () => {
    p.leaveUnsavedFiles();
    const from = p.head();
    p.hook("pre-commit", IN_WORK_COMMIT, "cp notes.txt copy.txt; git add copy.txt; fi");
    p.cli.script(p.agent());

    const run = await p.run({ keepUnsaved: true });

    expect([run.status, run.error]).toEqual(["completed", undefined]);
    expect(p.committedSince(from)).toEqual(["app.txt", "new.txt"]);
    expect(p.output()).toMatch(/took copy\.txt \(it holds the same as notes\.txt\) out of it/);
  });

  it("is not one when git had the content before the build, in an older commit too, or it is empty", async () => {
    p.put("old.txt", "an older version of a text\n");
    p.git("add", "old.txt");
    p.git("commit", "-qm", "old");
    p.put("old.txt", "a newer version of a text\n");
    p.git("commit", "-qam", "newer");
    p.put("old.txt", "an older version of a text\n");
    p.put("same.txt", p.read("keep.txt"));
    p.put("empty.txt", "");
    p.cli.script(p.agent(() => {
      p.put("a.txt", p.read("old.txt"));
      p.put("b.txt", p.read("same.txt"));
      p.put("c.txt", "");
    }));

    const run = await p.run({ keepUnsaved: true });

    expect([run.status, run.error]).toEqual(["completed", undefined]);
    expect(run).not.toHaveProperty("unsavedTouched");
    expect(p.output()).not.toContain("holds the same as");
  });
});

describe.skipIf(!posix)("a file whose permissions alone changed", () => {
  const SAID = /permissions of these files changed[^\n]*set them back: notes\.txt/;

  it.each([
    ["to be read by others", 0o600, 0o644],
    ["to be run", 0o644, 0o755],
    ["to be read by nobody", 0o600, 0o000],
  ])("%s has its old ones after the run, which stays completed", async (_, was, became) => {
    p.leaveUnsavedFiles();
    chmod("notes.txt", was);
    p.cli.script(p.agent(() => chmod("notes.txt", became)));

    const run = await p.run({ keepUnsaved: true });

    expect([run.status, run.error]).toEqual(["completed", undefined]);
    expect(run.unsavedBefore!.find((file) => file.path === "notes.txt")!.mode).toBe(was);
    expect(mode("notes.txt")).toBe(was);
    expect(p.output()).toMatch(SAID);
    expect(run).not.toHaveProperty("unsavedTouched");
    expect(p.copies()).toEqual([]);
  });

  it("by a hook, of the planning commit and of the last one, has its old ones too", async () => {
    p.leaveUnsavedFiles();
    chmod("notes.txt", 0o600);
    p.put(".rex/pending-proposals.json", "[]\n");
    p.hook("pre-commit", "chmod 644 notes.txt");
    p.cli.script(p.agent());

    const run = await p.run({ keepUnsaved: true });

    expect([run.status, run.error]).toEqual(["completed", undefined]);
    expect(mode("notes.txt")).toBe(0o600);
    expect(p.output()).toMatch(SAID);
    expect(p.copies()).toEqual([]);
  });

  it("is a changed file when what it holds changed as well", async () => {
    p.leaveUnsavedFiles();
    chmod("notes.txt", 0o600);
    p.cli.script(p.agent(() => { p.put("notes.txt", "the build's\n"); chmod("notes.txt", 0o644); }));

    const run = await p.run({ keepUnsaved: true });

    expect(run.status).toBe("failed");
    expect(run.unsavedTouched).toEqual(["notes.txt"]);
    expect(mode("notes.txt")).toBe(0o644);
    expect(p.output()).not.toMatch(SAID);
  });
});

it.each(["--assume-unchanged", "--skip-worktree"])("quick review defers its fixes while a file marked %s is unsaved", async (mark) => {
  p.git("update-index", mark, "other.txt");
  p.put("other.txt", "the person's hidden edit\n");
  const findings = JSON.stringify({
    findings: [{ title: "a finding", location: "app.txt", severity: "medium", verdict: "should-fix", scenario: "a -> b", expected: "c" }],
    summary: "looked",
  });
  p.cli.script(p.agent(), () => ({ lines: [{ type: "result", result: findings, usage: { input_tokens: 5, output_tokens: 5 } }] }));

  const run = await p.run({ keepUnsaved: true, quickReview: { reviews: 1 } });

  expect(p.cli.invocations).toHaveLength(2);
  expect(run.quickReview!.fix!.notStarted).toMatch(/held changes from before the run/);
  expect(run.quickReview!.findings[0]).toMatchObject({ outcome: "deferred" });
  expect(p.read("other.txt")).toBe("the person's hidden edit\n");
});

vi.setConfig({ testTimeout: 60_000 });
