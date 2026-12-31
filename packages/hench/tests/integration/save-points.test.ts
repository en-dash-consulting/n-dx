import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cmdSavePoints } from "../../src/cli/commands/save-points.js";
import { cmdUnsaved } from "../../src/cli/commands/unsaved.js";
import { copyRequestRepo, leaveUnsavedWork, lines, ODD_NAMES, RequestRepo, REQUEST } from "../helpers/request-repo.js";
import { symlinksSupported } from "../helpers/symlinks.js";

/** `hench save-points save`, `list` and `delete` in a real repository. The numbers are the task's. */

const posix = process.platform !== "win32";
const readsAll = !posix || process.getuid?.() === 0;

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
  for (const dir of cleanup) rmSync(dir, { recursive: true, force: true });
});

async function points(args: string[], flags: Record<string, string> = {}, dir = r.dir): Promise<any> {
  printed = [];
  await cmdSavePoints([...args, dir], { format: "json", ...flags });
  return JSON.parse(printed.join("\n"));
}
const save = (dir = r.dir, request = REQUEST) => points(["save"], { for: request }, dir);
const held = (id: string, path: string): string => r.saved(id, "files", path).toString("utf-8");
const listed = (id: string, path: string): any => JSON.parse(r.saved(id, "list.json").toString("utf-8")).files.find((f: any) => f.path === path);
const tempDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "save-points-"));
  cleanup.push(dir);
  return dir;
};

describe("a save point", () => {
  it("1. of a clean folder holds no files and what HEAD was", async () => {
    const before = r.snapshot();

    const answer = await save();

    expect(answer).toMatchObject({ ok: true, request: REQUEST, head: r.head(), files: [], notHeld: [] });
    expect(r.savedIds()).toEqual([answer.id]);
    expect(r.snapshot()).toEqual(before);
  });

  it("2. holds every unsaved file byte for byte, both halves of a half staged one", async () => {
    leaveUnsavedWork(r);
    r.put("app.txt", "staged\n");
    r.git("add", "app.txt");
    r.put("app.txt", "staged, and edited again\n");
    r.remove("new.txt");
    r.put("tool.sh", "a tool\n");
    if (posix) chmodSync(r.at("tool.sh"), 0o755);
    if (symlinksSupported()) symlinkSync("nowhere", r.at("link"));
    for (const name of ODD_NAMES) r.put(name, `in ${name}\n`);
    const before = r.snapshot();

    const { id, files } = await save();

    expect(r.snapshot()).toEqual(before);
    expect([...files].sort()).toEqual([
      "app.txt", "keep.txt", "new.txt", "notes.txt", "other.txt", "tool.sh", ...(symlinksSupported() ? ["link"] : []), ...ODD_NAMES,
    ].sort());
    for (const path of ["app.txt", "keep.txt", "notes.txt", "other.txt", "tool.sh", ...ODD_NAMES]) expect(held(id, path)).toBe(r.read(path));
    expect(r.saved(id, "index", listed(id, "app.txt").objects[0]).toString()).toBe("staged\n");
    expect(listed(id, "new.txt").kind).toBe("missing");
    expect(listed(id, "tool.sh").mode).toBe(statSync(r.at("tool.sh")).mode & 0o7777);
    if (symlinksSupported()) expect(listed(id, "link").kind).toBe("link");
  });

  it("2. holds mixed line endings, a filtered file and files git was told not to look at", async () => {
    r.put(".gitattributes", "crlf.txt text eol=crlf\nfiltered.txt filter=up\n");
    r.git("config", "filter.up.clean", "tr a-z A-Z");
    r.put("crlf.txt", "one\n");
    r.put("filtered.txt", "one\n");
    r.commit("attributes");
    r.put("crlf.txt", "one\r\ntwo\nthree\r\n");
    r.put("filtered.txt", "lower and UPPER\n");
    r.put("app.txt", "hidden by skip-worktree\n");
    r.put("other.txt", "hidden by assume-unchanged\n");
    r.git("update-index", "--skip-worktree", "app.txt");
    r.git("update-index", "--assume-unchanged", "other.txt");
    const before = r.snapshot();

    const { id } = await save();

    expect(r.snapshot()).toEqual(before);
    for (const path of ["crlf.txt", "filtered.txt", "app.txt", "other.txt"]) expect(held(id, path)).toBe(r.read(path));
  });

  it("3. does not hold what git ignores", async () => {
    leaveUnsavedWork(r);

    const { id, files } = await save();

    expect(files).not.toContain("secret.env");
    expect(existsSync(join(r.savePointsDir(), id, "files", "secret.env"))).toBe(false);
    expect(r.saved(id, "list.json").toString()).not.toContain("a password");
  });

  it("4. names the repositories inside the project it does not hold", async () => {
    r.nested("nested");
    r.nested("empty", false);
    const source = new RequestRepo(tempDir()).nested("lib");
    r.git("-c", "protocol.file.allow=always", "submodule", "add", "-q", source.dir, "lib");
    r.git("commit", "-qm", "lib");
    r.put("lib/inside.txt", "unsaved inside\n");
    r.put("notes.txt", "notes\n");
    const before = r.snapshot();

    const answer = await save();

    expect(answer).toMatchObject({ ok: true, files: ["notes.txt"] });
    expect([...answer.notHeld].sort()).toEqual(["empty", "lib", "nested"]);
    expect(readdirSync(join(r.savePointsDir(), answer.id, "files"))).toEqual(["notes.txt"]);
    expect(r.snapshot()).toEqual(before);
  });

  it("5. is made before the first commit, and says there was none", async () => {
    const dir = tempDir();
    r = new RequestRepo(dir);
    r.git("init", "-qb", "main");
    r.put("a.txt", "a\n");
    r.git("add", "a.txt");
    r.put("a.txt", "a, and more\n");

    const answer = await save();

    expect(answer).toMatchObject({ ok: true, head: null, files: ["a.txt"] });
    expect(held(answer.id, "a.txt")).toBe("a, and more\n");
  });

  it("6. goes when 20 newer ones are there, those of a stopped step, the one from before it and the copies of a run left alone", async () => {
    const copies = join(r.commonDir(), "ndx", "unsaved", "a-run");
    mkdirSync(copies, { recursive: true });
    writeFileSync(join(copies, "list.json"), JSON.stringify({ version: 1, run: "a-run", createdAt: "2026", worktree: "", files: [] }));
    const first = await save();
    r.put("app.txt", "the step's\n");
    const { aside } = await points(["set-aside", first.id]);
    const second = await save();
    const worktree = join(tempDir(), "linked");
    r.git("worktree", "add", "-q", "-b", "side", worktree);

    const ids: string[] = [];
    for (let i = 0; i < 19; i++) ids.push((await save(i % 2 ? worktree : r.dir, `request-${i}`)).id);
    expect(r.savedIds()).toEqual([first.id, aside, second.id, ...ids].sort());
    ids.push((await save()).id);

    // The one from before the step that was set aside stays as long as that does.
    expect(r.savedIds()).toEqual([first.id, aside, ...ids].sort());
    expect(existsSync(copies)).toBe(true);
    printed = [];
    await cmdUnsaved(["list", r.dir], { format: "json" });
    expect(JSON.parse(printed.join("\n")).copies.map((copy: any) => copy.run)).toEqual(["a-run"]);
    expect((await points(["list"], { for: "request-3" })).savePoints).toMatchObject([{ id: ids[3], kind: "before", here: false }]);
  });

  it("6. two folders saving at the same moment get one each", async () => {
    const worktree = join(tempDir(), "linked");
    r.git("worktree", "add", "-q", "-b", "side", worktree);
    r.put("notes.txt", "here\n");
    writeFileSync(join(worktree, "notes.txt"), "there\n");
    const { makeSavePoint } = await import("../../src/process/save-points.js");

    const [here, there] = await Promise.all([makeSavePoint(r.dir, "a"), makeSavePoint(worktree, "b")]);

    expect(r.savedIds()).toEqual([here.id, there.id].sort());
    expect([held(here.id, "notes.txt"), held(there.id, "notes.txt")]).toEqual(["here\n", "there\n"]);
  });

  it("7. never leaves this computer, and git does not clean it away", async () => {
    r.put("app.txt", "words nobody else may see\n");
    r.put("notes.txt", "private notes\n");
    const { id } = await save();
    const mirror = tempDir();
    const plain = tempDir();
    for (const dir of [mirror, plain]) r.git("init", "-q", "--bare", dir);
    r.git("remote", "add", "--mirror=push", "mirror", mirror);
    r.git("push", "-q", "mirror");
    r.git("push", "-q", "--all", plain);
    r.git("push", "-q", "--tags", plain);
    const bundle = join(plain, "all.bundle");
    r.git("bundle", "create", "-q", bundle, "--all");
    const unbundled = join(tempDir(), "unbundled");
    r.git("clone", "-q", "--bare", bundle, unbundled);
    const cloned = join(tempDir(), "cloned");
    r.git("clone", "-q", "--mirror", r.dir, cloned);

    for (const dir of [mirror, plain, unbundled, cloned]) {
      const objects = execFileSync("git", ["cat-file", "--batch-all-objects", "--batch"], { cwd: dir, encoding: "utf-8" });
      expect(objects).toContain("app 1\n");
      expect(objects).not.toMatch(/nobody else may see|private notes/);
      expect(existsSync(join(dir, "ndx"))).toBe(false);
    }
    r.git("gc", "-q", "--prune=now");
    r.git("clean", "-fdxq");
    expect(held(id, "app.txt")).toBe("words nobody else may see\n");
    if (posix) {
      expect([r.savePointsDir(), join(r.savePointsDir(), id)].map((dir) => statSync(dir).mode & 0o777)).toEqual([0o700, 0o700]);
    }
  });

  it("8. needs no name in git, no key and no hook", async () => {
    leaveUnsavedWork(r);
    r.git("config", "user.useConfigOnly", "true");
    r.git("config", "user.name", "");
    r.git("config", "commit.gpgSign", "true");
    r.git("config", "user.signingKey", "none");
    const hooks = join(r.commonDir(), "hooks");
    mkdirSync(hooks, { recursive: true });
    for (const name of ["pre-commit", "post-index-change", "reference-transaction"]) {
      writeFileSync(join(hooks, name), `#!/bin/sh\necho ran >> "${join(r.root, "hook-ran")}"\nexit 1\n`);
      chmodSync(join(hooks, name), 0o755);
    }
    r.git("config", "core.hooksPath", hooks);
    const before = r.snapshot();

    expect(await save()).toMatchObject({ ok: true });

    expect(r.snapshot()).toEqual(before);
  });

  it.skipIf(readsAll)("9. is refused when it cannot be written or a file cannot be read, and leaves nothing", async () => {
    leaveUnsavedWork(r);
    const before = r.snapshot();
    const ndx = join(r.commonDir(), "ndx");
    mkdirSync(ndx);
    chmodSync(ndx, 0o500);
    const unwritable = await save();
    chmodSync(ndx, 0o700);
    expect(unwritable).toMatchObject({ ok: false, code: "not-saved", files: [] });
    expect(r.snapshot()).toEqual(before);

    chmodSync(r.at("notes.txt"), 0o000);
    const unreadable = await save();
    chmodSync(r.at("notes.txt"), 0o644);

    expect(unreadable).toMatchObject({ ok: false, code: "unreadable", files: ["notes.txt"] });
    expect(process.exitCode).toBe(1);
    expect(r.savedIds()).toEqual([]);
    expect(r.snapshot()).toEqual(before);
  });

  it.skipIf(!posix)("9. is refused when a file changes while it is copied", async () => {
    // Git runs the filter each time it looks at the folder, so notes.txt grows after it was read.
    r.put(".gitattributes", "app.txt filter=grow\n");
    r.commit("attributes");
    // As long as before: git has to look into it.
    r.put("app.txt", r.read("app.txt").replaceAll("app", "APP"));
    r.put("notes.txt", "notes\n");
    r.git("config", "filter.grow.clean", "echo more >> notes.txt; cat");

    expect(await save()).toMatchObject({ ok: false, code: "not-saved", files: ["notes.txt"] });
    expect(r.savedIds()).toEqual([]);
    expect(readdirSync(r.savePointsDir())).toEqual([]);
  });

  it("is refused while a build runs in the folder, and outside a repository", async () => {
    const locks = r.at(".hench/locks");
    mkdirSync(locks);
    writeFileSync(join(locks, `${process.pid}.lock`), JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }));
    expect(await save()).toMatchObject({ ok: false, code: "build-running" });
    expect(await points(["list"])).toEqual({ ok: true, savePoints: [] });

    expect(await save(tempDir())).toMatchObject({ ok: false, code: "no-repository" });
  });

  it("says what is wrong with a command as an answer", async () => {
    expect(await points(["save"])).toMatchObject({ ok: false, code: "usage" });
    expect(await points(["frob"])).toMatchObject({ ok: false, code: "usage" });
    expect(await points(["set-aside", "nothing-like-it"])).toMatchObject({ ok: false, code: "not-found" });
    expect(await points(["bring-back", "../unsaved"])).toMatchObject({ ok: false, code: "not-found" });
  });

  it("is deleted only when told so", async () => {
    const { id } = await save();
    expect(await points(["delete", id])).toMatchObject({ ok: false, code: "needs-yes" });
    expect(await points(["delete", id], { yes: "true" })).toEqual({ ok: true, id });
    expect(r.savedIds()).toEqual([]);
  });

  it("26. holds only the project's folder when that is one inside the repository", async () => {
    r.put("project/a.txt", "a\n");
    mkdirSync(r.at("project/.hench"));
    r.commit("project");
    r.put("project/a.txt", "changed\n");
    r.put("app.txt", lines("changed outside"));

    expect((await save(r.at("project"))).files).toEqual(["project/a.txt"]);
  });
});
