import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { spawnSync } from "node:child_process";
import { chmodSync, lstatSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { hermeticEnv } from "../../../../tests/hermetic-harness.mjs";
import { ProcessLimiter } from "../../src/process/limiter.js";
import { asRefusal, FilesNotSaved } from "../../src/process/save-point-refusal.js";
import { putMineBack } from "../../src/process/save-files-back.js";
import { saveFiles, type FileToSave } from "../../src/process/save-files.js";
import { listSavable } from "../../src/process/savable-files.js";
import { copyRequestRepo, leaveUnsavedWork, lines, ODD_NAMES, type RequestRepo } from "../helpers/request-repo.js";

/** `hench unsaved save`: one commit with the files the page showed, as it showed them, and nothing else. */

const CLI = join(import.meta.dirname, "../../dist/cli/index.js");
const isWindows = process.platform === "win32";

let r: RequestRepo;

beforeEach(() => {
  r = copyRequestRepo();
  r.git("config", "user.name", "Pat Person");
  r.git("config", "user.email", "pat@example.com");
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(r.root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

/** The tests' own git settings name an empty hooks folder; this repository has one of its own. */
const hook = (name: string, ...body: string[]): void => {
  r.git("config", "core.hooksPath", join(r.commonDir(), "hooks"));
  mkdirSync(join(r.commonDir(), "hooks"), { recursive: true });
  writeFileSync(join(r.commonDir(), "hooks", name), ["#!/bin/sh", ...body, ""].join("\n"));
  chmodSync(join(r.commonDir(), "hooks", name), 0o755);
};
/** As the page shows them now. */
async function shown(...paths: string[]): Promise<FileToSave[]> {
  const { files } = await listSavable(r.dir, { only: paths });
  expect(files.map(({ path }) => path).sort()).toEqual([...paths].sort());
  return files;
}
const inCommit = (): string[] => r.git("show", "--name-only", "--format=", "-z", "--no-renames", "HEAD").split("\0").filter(Boolean);
const committed = (path: string): string => r.git("show", `HEAD:${path}`);
const inIndex = (path: string): string => r.git("ls-files", "-s", "--", path).trim();

/** Nothing is saved, and the folder and the index are as they were but for what `but` names. */
async function refused(act: () => Promise<unknown>, but: readonly string[] = []): Promise<FilesNotSaved> {
  const before = r.snapshot();
  const refusal = await act().then(() => { throw new Error("It was not refused."); }, (err: unknown) => err);
  expect(refusal).toBeInstanceOf(FilesNotSaved);
  const after = r.snapshot();
  expect(after.refs).toBe(before.refs);
  expect(after.index).toBe(before.index);
  const others = ({ files }: typeof after) => Object.entries(files).filter(([path]) => !but.includes(path));
  expect(others(after)).toEqual(others(before));
  return refusal as FilesNotSaved;
}

describe("saving files somebody added", () => {
  it("makes one commit of that file alone in their own name, and leaves everything else as it was", async () => {
    leaveUnsavedWork(r);
    r.put("logo.png", "\x00the picture\r\n");
    const before = r.snapshot(), head = r.head();
    const { commit, files } = await saveFiles(r.dir, await shown("logo.png"));

    expect([commit, files]).toEqual([r.head(), ["logo.png"]]);
    expect(r.git("rev-parse", "HEAD~1").trim()).toBe(head);
    expect(inCommit()).toEqual(["logo.png"]);
    expect(committed("logo.png")).toBe("\x00the picture\r\n");
    expect(r.git("log", "-1", "--format=%an <%ae>%n%B").trim()).toBe("Pat Person <pat@example.com>\nchore: save logo.png");
    const after = r.snapshot();
    expect(after.files).toEqual(before.files);
    expect(after.index.split("\0").filter((line) => !line.endsWith("\tlogo.png"))).toEqual(before.index.split("\0"));
    expect(after.status).toBe(before.status.replace("? logo.png\0", ""));
  });

  it("saves several, names each in its message, and takes odd names as they are", async () => {
    for (const name of ODD_NAMES) r.put(name, `${name}\n`);
    r.put("app.txt", "changed\n");
    await saveFiles(r.dir, await shown(...ODD_NAMES, "app.txt"));
    expect(inCommit().sort()).toEqual([...ODD_NAMES, "app.txt"].sort());
    expect(r.git("status", "--porcelain").trim()).toBe("");
    const message = r.git("log", "-1", "--format=%B");
    expect(message).toContain(`chore: save ${ODD_NAMES.length + 1} files`);
    for (const name of [...ODD_NAMES, "app.txt"]) expect(message).toContain(name.replace("\n", " "));
  });

  it.skipIf(isWindows)("saves a link and a program as what they are", async () => {
    symlinkSync("app.txt", r.at("link"));
    r.put("tool.sh", "#!/bin/sh\n");
    chmodSync(r.at("tool.sh"), 0o755);
    await saveFiles(r.dir, await shown("link", "tool.sh"));
    expect([inIndex("link").slice(0, 6), inIndex("tool.sh").slice(0, 6)]).toEqual(["120000", "100755"]);
    expect(r.git("status", "--porcelain").trim()).toBe("");
  });

  it("keeps the mode of a program where git is set not to look at it", async () => {
    r.put("tool.sh", "#!/bin/sh\n");
    r.git("add", "tool.sh");
    r.git("update-index", "--chmod=+x", "tool.sh");
    r.git("commit", "-qm", "a program");
    r.git("config", "core.fileMode", "false");
    r.put("tool.sh", "#!/bin/sh\necho changed\n");
    await saveFiles(r.dir, await shown("tool.sh"));
    expect(committed("tool.sh")).toContain("changed");
    expect([r.git("ls-tree", "HEAD", "tool.sh").slice(0, 6), inIndex("tool.sh").slice(0, 6)]).toEqual(["100755", "100755"]);
  });

  it.each(["--assume-unchanged", "--skip-worktree"])("does not list one that git was told not to look at, and saves it when it is named (%s)", async (mark) => {
    r.git("update-index", mark, "keep.txt");
    r.put("keep.txt", "mine\n");
    expect((await listSavable(r.dir)).files).toEqual([]);
    const { versions } = await refused(() => saveFiles(r.dir, [{ path: "keep.txt", fingerprint: "not known" }]));
    await saveFiles(r.dir, versions);
    expect([inCommit(), committed("keep.txt")]).toEqual([["keep.txt"], "mine\n"]);
  });

  it("is finished by a second try when git's list could not be written after the commit", async () => {
    r.put("logo.png", "the picture\n");
    const lock = join(r.commonDir(), "index.lock");
    // After the last look before the commit, and before the list is written.
    hook("commit-msg", `touch '${lock}'`);
    const refusal: unknown = await saveFiles(r.dir, await shown("logo.png")).catch((err: unknown) => err);
    expect(refusal).toMatchObject({ code: "not-noted", files: ["logo.png"] });
    const head = r.head();
    expect(inCommit()).toEqual(["logo.png"]);
    await rm(lock);
    expect(await saveFiles(r.dir, (refusal as FilesNotSaved).versions)).toEqual({ commit: null, files: ["logo.png"] });
    expect([r.head(), r.git("status", "--porcelain").trim()]).toEqual([head, ""]);
  });

  it("has nothing left to do for one that was saved meanwhile", async () => {
    r.put("logo.png", "the picture\n");
    const files = await shown("logo.png");
    const first = await saveFiles(r.dir, files), again = await saveFiles(r.dir, files);
    expect([first.commit, again.commit, r.git("rev-list", "--count", "HEAD").trim()]).toEqual([r.head(), null, "4"]);
  });

  it("makes the very first commit of a project", async () => {
    r.git("update-ref", "-d", "HEAD");
    r.git("rm", "-rq", "--cached", ".");
    await saveFiles(r.dir, await shown("app.txt"));
    expect(r.git("ls-tree", "-r", "--name-only", "HEAD").trim()).toBe("app.txt");
  });
});

describe("the project's own hooks", () => {
  it("run, and what one adds beside the file stays out of the commit and is not staged", async () => {
    leaveUnsavedWork(r);
    r.put("logo.png", "the picture\n");
    hook("pre-commit", "echo made > made.txt", "git add made.txt other.txt notes.txt", "git rm -q --cached app.txt", "touch ran");
    const before = r.snapshot();
    await saveFiles(r.dir, await shown("logo.png"));
    expect(r.has("ran")).toBe(true);
    expect(inCommit()).toEqual(["logo.png"]);
    const after = r.snapshot();
    expect(after.index.split("\0").filter((line) => !line.endsWith("\tlogo.png"))).toEqual(before.index.split("\0"));
    expect(after.files).toMatchObject(before.files);
  });

  it.each([
    ["pre-commit", "hook-refused"], ["prepare-commit-msg", "hook-words"], ["commit-msg", "hook-words"],
  ])("when %s refuses, nothing is saved (%s)", async (name, code) => {
    leaveUnsavedWork(r);
    r.put("logo.png", "the picture\n");
    hook(name, "echo 'no pictures' >&2", "exit 1");
    const files = await shown("logo.png");
    expect(await refused(() => saveFiles(r.dir, files))).toMatchObject({ code });
  });

  it("is not blamed for what git itself or another hook refuses after it let the file through", async () => {
    r.put("logo.png", "the picture\n");
    for (const name of ["pre-commit", "prepare-commit-msg", "commit-msg"]) hook(name, "exit 0");
    const files = await shown("logo.png"), failed = { code: "failed", files: ["logo.png"] };
    r.git("config", "commit.gpgsign", "true");
    r.git("config", "gpg.program", join(r.root, "no-such-program"));
    expect(await refused(() => saveFiles(r.dir, files))).toMatchObject(failed);
    r.git("config", "commit.gpgsign", "false");
    hook("reference-transaction", "exit 1");
    expect(await refused(() => saveFiles(r.dir, files))).toMatchObject(failed);
  });

  it.each([["agrees", "exit 0"], ["refuses", "exit 1"]])(
    "when one changes the file and %s, nothing is saved, and either version can be had", async (_, end) => {
      r.put("notes.txt", "the password is 1234\n");
      chmodSync(r.at("notes.txt"), 0o640);
      hook("pre-commit", "grep -q 1234 notes.txt || exit 0", "echo 'the password is gone' > notes.txt", "git add notes.txt", end);
      const files = await shown("notes.txt");
      const { code, files: changed, versions } = await refused(() => saveFiles(r.dir, files), ["notes.txt"]);
      expect([code, changed]).toEqual(["hook-changed", ["notes.txt"]]);
      expect(r.read("notes.txt")).toBe("the password is gone\n");

      const { path, fingerprint, mine } = versions[0]!;
      expect(versions).toEqual([...await shown("notes.txt")].map((file) => ({ ...file, mine })));
      const head = r.head();
      await putMineBack(r.dir, [{ path, fingerprint, mine: mine! }]);
      expect([r.read("notes.txt"), r.head()]).toEqual(["the password is 1234\n", head]);
      if (!isWindows) expect(lstatSync(r.at("notes.txt")).mode & 0o777).toBe(0o640);

      r.put("notes.txt", "the password is gone\n");
      await saveFiles(r.dir, [{ path, fingerprint }]);
      expect(committed("notes.txt")).toBe("the password is gone\n");
    },
  );

  it("keeps their own version for going back to, however often a hook changes the file", async () => {
    r.put("a.txt", "mine\n");
    r.put("b.txt", "mine\n");
    hook("pre-commit", "f=$(cat .git/next 2>/dev/null || echo a.txt)", "echo more >> $f", "echo b.txt > .git/next", "exit 1");
    const first = await refused(async () => saveFiles(r.dir, await shown("a.txt", "b.txt")), ["a.txt"]);
    // The second time it changes the other file, and what it did to the first one is not theirs either.
    const { files, versions } = await refused(() => saveFiles(r.dir, first.versions), ["b.txt"]);
    expect([files, versions.map(({ mine }) => typeof mine)]).toEqual([["b.txt"], ["string", "string"]]);
    await putMineBack(r.dir, versions.map((file) => ({ ...file, mine: file.mine! })));
    expect([r.read("a.txt"), r.read("b.txt")]).toEqual(["mine\n", "mine\n"]);

    // What they typed since is theirs now.
    const again = await refused(async () => saveFiles(r.dir, await shown("b.txt")), ["b.txt"]);
    r.put("b.txt", "typed since\n");
    const { code, versions: [typed] } = await refused(() => saveFiles(r.dir, again.versions));
    expect([code, typed]).toEqual(["changed-since", (await shown("b.txt"))[0]]);
  });

  it("does not put a version back over one that was edited since", async () => {
    r.put("notes.txt", "mine\n");
    hook("pre-commit", "echo theirs > notes.txt");
    const files = await shown("notes.txt");
    const { versions: [version] } = await refused(() => saveFiles(r.dir, files), ["notes.txt"]);
    r.put("notes.txt", "edited since\n");
    const back = [{ path: "notes.txt", fingerprint: version!.fingerprint, mine: version!.mine! }];
    expect(await refused(() => putMineBack(r.dir, back))).toMatchObject({ code: "changed-since" });
    expect(await refused(() => putMineBack(r.dir, [{ ...back[0]!, mine: "644:--batch" }]))).toMatchObject({ code: "usage" });
  });

  it("puts a file back that one deleted", async () => {
    r.put("notes.txt", "mine\n");
    hook("pre-commit", "rm notes.txt");
    const files = await shown("notes.txt");
    const { code, versions: [version] } = await refused(() => saveFiles(r.dir, files), ["notes.txt"]);
    expect(code).toBe("hook-changed");
    await putMineBack(r.dir, [{ path: "notes.txt", fingerprint: version!.fingerprint, mine: version!.mine! }]);
    expect(r.read("notes.txt")).toBe("mine\n");
  });

  it.each([
    ["changes only what is staged of the file", "notes.txt"], ["stages something of its own that is in no file", "other.txt"],
  ])("when one %s, nothing is saved", async (_, path) => {
    leaveUnsavedWork(r);
    r.put("logo.png", "the picture\n");
    hook("pre-commit", `git update-index --add --cacheinfo "100644,$(echo nowhere | git hash-object -w --stdin),${path}"`);
    const files = await shown("logo.png", "notes.txt");
    expect(await refused(() => saveFiles(r.dir, files))).toMatchObject({ code: "hook-in-the-way", files: [path] });
  });

  it("commits nothing when somebody committed or staged the file while it ran", async () => {
    r.put("logo.png", "the picture\n");
    const person = (line: string): string => `(unset GIT_INDEX_FILE GIT_DIR GIT_PREFIX GIT_EXEC_PATH; ${line})`;
    hook("pre-commit", person("git commit -q --no-verify --allow-empty -m theirs"));
    const head = r.head();
    await expect(saveFiles(r.dir, await shown("logo.png"))).rejects.toMatchObject({ code: "changed-meanwhile" });
    expect([r.git("log", "-1", "--format=%s").trim(), r.git("rev-parse", "HEAD~1").trim()]).toEqual(["theirs", head]);
    hook("pre-commit", person("git add logo.png"));
    await expect(saveFiles(r.dir, await shown("logo.png"))).rejects.toMatchObject({ code: "changed-meanwhile" });
    expect(r.git("log", "-1", "--format=%s").trim()).toBe("theirs");
  });
});

describe("what it refuses, with nothing changed", () => {
  const given = (path: string): FileToSave[] => [{ path, fingerprint: "0".repeat(64) }];

  it("a file that changed since the page showed it, with the version that is there now", async () => {
    r.put("logo.png", "the picture\n");
    const files = await shown("logo.png");
    r.put("logo.png", "another picture\n");
    const refusal = await refused(() => saveFiles(r.dir, files));
    expect(refusal).toMatchObject({ code: "changed-since", files: ["logo.png"], versions: await shown("logo.png") });
    await saveFiles(r.dir, refusal.versions);
    expect(committed("logo.png")).toBe("another picture\n");
  });

  it("one git ignores, one that is not there, a repository inside the project, and a name that leads out of it", async () => {
    r.nested("vendor/lib");
    r.put("taken/inside.txt", "inside\n");
    for (const [path, code] of [
      ["secret.env", "ignored"], ["gone.png", "deleted"], ["taken", "deleted"], ["vendor/lib", "inner-repository"],
      ["vendor/lib/inside.txt", "inner-repository"], ["../outside.txt", "usage"], [".git/config", "usage"], ["/etc/hosts", "usage"],
    ] as const) {
      expect(await refused(() => saveFiles(r.dir, given(path)))).toMatchObject({ code, files: [path] });
    }
    expect(await refused(() => saveFiles(r.dir, []))).toMatchObject({ code: "usage" });
  });

  it("one whose place in the project holds a folder", async () => {
    r.put("docs/a.txt", "a\n");
    r.commit("docs", "docs");
    r.remove("docs");
    r.put("docs", "a file now\n");
    const files = await shown("docs");
    expect(await refused(() => saveFiles(r.dir, files))).toMatchObject({ code: "in-the-way" });
  });

  it("everything while a build runs, in the middle of a merge, and without a name in git's settings", async () => {
    r.put("logo.png", "the picture\n");
    const files = await shown("logo.png");
    const build = new ProcessLimiter(r.at(".hench"), 3);
    await build.acquire();
    try {
      await expect(saveFiles(r.dir, files)).rejects.toMatchObject({ code: "build-running" });
    } finally {
      await build.release();
    }
    writeFileSync(join(r.commonDir(), "MERGE_HEAD"), `${r.head()}\n`);
    expect(await refused(() => saveFiles(r.dir, files))).toMatchObject({ code: "git-busy" });
    await rm(join(r.commonDir(), "MERGE_HEAD"));

    r.git("config", "--unset", "user.name");
    r.git("config", "--unset", "user.email");
    vi.stubEnv("GIT_CONFIG_GLOBAL", join(r.commonDir(), "no-settings"));
    vi.stubEnv("GIT_AUTHOR_NAME", "Somebody else");
    expect(await refused(() => saveFiles(r.dir, files))).toMatchObject({ code: "no-name" });
  });

  it("another version that is staged, until it is named, and again when either changed since", async () => {
    r.put("keep.txt", lines("keep", { 1: "staged" }));
    r.git("add", "keep.txt");
    r.put("keep.txt", lines("keep", { 1: "in the folder" }));
    const files = await shown("keep.txt");
    const first = await refused(() => saveFiles(r.dir, files));
    expect(first).toMatchObject({ code: "staged-other", files: ["keep.txt"] });
    expect(first.versions).toEqual([{ ...files[0], staged: inIndex("keep.txt").split(" ").slice(0, 2).join(" ") }]);

    r.put("keep.txt", lines("keep", { 1: "edited since" }));
    const second = await refused(() => saveFiles(r.dir, first.versions));
    expect(second).toMatchObject({ code: "staged-other", versions: [{ ...(await shown("keep.txt"))[0], staged: first.versions[0]!.staged }] });
    r.git("update-index", "--cacheinfo", `100644,${r.git("rev-parse", "HEAD:app.txt").trim()},keep.txt`);
    const third = await refused(() => saveFiles(r.dir, second.versions));
    expect(third).toMatchObject({ code: "staged-other" });

    await saveFiles(r.dir, third.versions);
    expect(committed("keep.txt")).toBe(lines("keep", { 1: "edited since" }));
    expect(r.git("status", "--porcelain").trim()).toBe("");
  });

  it("one that changed since, without letting another staged version be replaced by the answer to that", async () => {
    r.put("keep.txt", lines("keep", { 1: "staged" }));
    r.git("add", "keep.txt");
    r.put("keep.txt", lines("keep", { 1: "in the folder" }));
    r.put("logo.png", "the picture\n");
    const files = await shown("keep.txt", "logo.png");
    for (const path of ["keep.txt", "logo.png"]) {
      r.put(path, `${path}, edited since\n`);
      const { code, versions } = await refused(() => saveFiles(r.dir, files));
      expect([code, versions.map(({ staged }) => staged)]).toEqual(["changed-since", [undefined, undefined]]);
      expect(await refused(() => saveFiles(r.dir, versions))).toMatchObject({ code: "staged-other", files: ["keep.txt"] });
    }
  });

  it("one that was taken out of the project with git rm --cached, until that is named, also beside one with another version staged", async () => {
    r.put("app.txt", "staged\n");
    r.git("add", "app.txt");
    r.put("app.txt", "in the folder\n");
    r.git("rm", "-q", "--cached", "keep.txt");
    const first = await refused(async () => saveFiles(r.dir, await shown("app.txt", "keep.txt")));
    expect(first).toMatchObject({ code: "taken-out", files: ["keep.txt"], message: expect.stringContaining("marked in git to be taken out") });
    expect(Object.fromEntries(first.versions.map(({ path, staged }) => [path, staged]))).toEqual({ "app.txt": undefined, "keep.txt": "deleted" });
    const second = await refused(() => saveFiles(r.dir, first.versions));
    expect(second).toMatchObject({ code: "staged-other", files: ["app.txt"] });
    await saveFiles(r.dir, second.versions);
    expect([inIndex("keep.txt"), committed("app.txt")]).toEqual([expect.stringContaining("keep.txt"), "in the folder\n"]);
  });

  it("while another program has git's list, and when a hook leaves its lock", async () => {
    r.put("logo.png", "the picture\n");
    const files = await shown("logo.png"), lock = join(r.commonDir(), "index.lock");
    writeFileSync(lock, "");
    const locked = { code: "git-locked", files: [".git/index.lock"] };
    expect(await refused(() => saveFiles(r.dir, files))).toMatchObject(locked);
    await rm(lock);
    hook("pre-commit", `touch '${lock}'`);
    expect(await refused(() => saveFiles(r.dir, files))).toMatchObject(locked);
  });

  it.skipIf(isWindows || process.getuid?.() === 0)("one that can't be read, named by its path in the project", async () => {
    r.put("art/logo.png", "the picture\n");
    chmodSync(r.at("art/logo.png"), 0);
    const refusal = await saveFiles(r.dir, given("art/logo.png")).then(() => undefined, asRefusal);
    chmodSync(r.at("art/logo.png"), 0o644);
    expect(refusal).toMatchObject({ code: "unreadable", files: ["art/logo.png"] });
  });
});

describe("the files that can be saved", () => {
  it("are those that are there, without repositories inside the project and n-dx's own, and no more than asked", async () => {
    leaveUnsavedWork(r);
    r.remove("app.txt");
    r.nested("vendor/lib");
    r.put(".rex/extra.md", "the plan's\n");
    expect((await listSavable(r.dir)).files.map(({ path }) => path).sort()).toEqual(["keep.txt", "notes.txt", "other.txt"]);
    expect(await listSavable(r.dir, { most: 1 })).toMatchObject({ files: [{}], more: 2 });
  });
});

describe("the command", () => {
  const ask = (args: string[], input: unknown): any => {
    const { stdout, status } = spawnSync(process.execPath, [CLI, "unsaved", ...args, "--format=json", r.dir], {
      cwd: r.dir, encoding: "utf-8", env: hermeticEnv(), input: JSON.stringify(input),
    });
    return { ...JSON.parse(stdout), status };
  };

  it("lists, saves and refuses in JSON", () => {
    r.put("logo.png", "the picture\n");
    const { files } = ask(["files"], undefined);
    expect(files).toMatchObject([{ path: "logo.png" }]);
    expect(ask(["files", "--only"], { files: [{ path: "app.txt" }] })).toMatchObject({ files: [], more: 0 });
    r.put("logo.png", "another\n");
    const refusal = ask(["save"], { files });
    expect(refusal).toMatchObject({ ok: false, code: "changed-since", files: ["logo.png"], versions: [{ path: "logo.png" }], status: 1 });
    expect(ask(["save"], { files: refusal.versions })).toMatchObject({ ok: true, commit: r.head(), files: ["logo.png"], status: 0 });
    expect(ask(["save"], "nonsense")).toMatchObject({ ok: false, code: "usage", status: 1 });
    hook("pre-commit", "echo changed > notes.txt");
    r.put("notes.txt", "mine\n");
    const { versions } = ask(["save"], ask(["files"], undefined));
    expect(ask(["put-mine-back"], { files: versions })).toMatchObject({ ok: true, files: ["notes.txt"], status: 0 });
    expect(r.read("notes.txt")).toBe("mine\n");
  }, 600_000);
});
