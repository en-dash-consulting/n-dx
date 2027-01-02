import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { saveFiles, type FileToSave } from "../../src/process/save-files.js";
import { listSavable } from "../../src/process/savable-files.js";
import { copyRequestRepo, type RequestRepo } from "../helpers/request-repo.js";

/**
 * `hench unsaved save` from the moment git made the commit: it is saved then,
 * the person's index has it at once, and what they do meanwhile stays.
 */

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

const hook = (name: string, ...body: string[]): void => {
  const hooks = join(r.commonDir(), "hooks");
  r.git("config", "core.hooksPath", hooks);
  mkdirSync(hooks, { recursive: true });
  writeFileSync(join(hooks, name), ["#!/bin/sh", ...body, ""].join("\n"));
  chmodSync(join(hooks, name), 0o755);
};
/** What the person does in a terminal of their own while a hook runs. */
const person = (line: string): string => `(unset GIT_INDEX_FILE GIT_DIR GIT_PREFIX GIT_EXEC_PATH; ${line})`;
const shown = async (...only: string[]): Promise<FileToSave[]> => (await listSavable(r.dir, { only })).files;
const committed = (path: string, at = "HEAD"): string => r.git("show", `${at}:${path}`);
const inIndex = (path: string): string => r.git("show", `:${path}`);
const message = (): string => r.git("log", "-1", "--format=%B").trim();
const firstParent = (): string => r.git("rev-parse", "HEAD~1").trim();

/** Their next commit, which an index that is behind would make undo the file. */
function nextCommitKeeps(path: string, text: string): void {
  r.git("config", "--unset", "core.hooksPath");
  r.git("commit", "-q", "--allow-empty", "-m", "theirs");
  expect(committed(path)).toBe(text);
}

describe("once the commit is there", () => {
  it("has the file in the person's index before the project's own post-commit hook runs", async () => {
    r.put("logo.png", "the picture\n");
    hook("post-commit", person("git ls-files -- logo.png > seen; git status --porcelain -- logo.png >> seen"));
    const { commit } = await saveFiles(r.dir, await shown("logo.png"));
    expect([commit, r.read("seen")]).toEqual([r.head(), "logo.png\n"]);
  });

  it("is saved when post-commit prints without end, fails, or leaves a program in the background", async () => {
    r.put("logo.png", "the picture\n");
    // The program goes on until the test removes its file, so an answer that waits for it comes too late. The count is for a test run that was killed.
    const program = "(n=0; while [ -e running ] && [ $n -lt 3000 ]; do n=$((n + 1)); sleep 0.1; done; touch ended) &";
    hook("post-commit", "head -c 3000000 /dev/zero", "touch running", program, "exit 1");
    const head = r.head();
    expect(await saveFiles(r.dir, await shown("logo.png"))).toEqual({ commit: r.head(), files: ["logo.png"] });
    expect([r.has("running"), r.has("ended")]).toEqual([true, false]);
    expect(firstParent()).toBe(head);
    nextCommitKeeps("logo.png", "the picture\n");
  });

  it.skipIf(isWindows)("is saved when git is ended after it made the commit", async () => {
    r.put("app.txt", "changed\n");
    // Without a sandbox between them the hook's parent is the git that made the commit.
    vi.stubEnv("NDX_SANDBOX", "off");
    hook("post-commit", "kill -9 $PPID");
    expect(await saveFiles(r.dir, await shown("app.txt"))).toEqual({ commit: r.head(), files: ["app.txt"] });
    nextCommitKeeps("app.txt", "changed\n");
  });

  it("does not take much output of a check before the commit for a refusal", async () => {
    r.put("logo.png", "the picture\n");
    hook("pre-commit", "head -c 3000000 /dev/zero | tr '\\0' x");
    expect(await saveFiles(r.dir, await shown("logo.png"))).toMatchObject({ commit: r.head() });
  });

  it("leaves what the person staged meanwhile, and another file they staged", async () => {
    r.put("logo.png", "the picture\n");
    r.put("app.txt", "mine\n");
    hook("commit-msg", person("echo staged > app.txt; git add app.txt; echo mine > app.txt; echo more > other.txt; git add other.txt"));
    await saveFiles(r.dir, await shown("logo.png", "app.txt"));
    expect([committed("app.txt"), inIndex("app.txt"), inIndex("other.txt"), inIndex("logo.png")])
      .toEqual(["mine\n", "staged\n", "more\n", "the picture\n"]);
  });

  it("leaves a file they took out of git again after it was saved", async () => {
    r.put("logo.png", "the picture\n");
    hook("post-commit", person("git rm -q --cached logo.png"));
    await saveFiles(r.dir, await shown("logo.png"));
    expect(r.git("ls-files", "--", "logo.png")).toBe("");
  });

  it("answers its own commit when the person committed on top of it, whose version stays", async () => {
    r.put("app.txt", "mine\n");
    hook("post-commit", "[ -e again ] && exit 0", "touch again", person("echo newer > app.txt; git commit -q --no-verify -m theirs app.txt"));
    const { commit } = await saveFiles(r.dir, await shown("app.txt"));
    expect([commit, committed("app.txt", commit!), committed("app.txt"), inIndex("app.txt")]).toEqual([firstParent(), "mine\n", "newer\n", "newer\n"]);
  });
});

it("says that something else was saved when the person commits while the words are checked", async () => {
  r.put("logo.png", "the picture\n");
  hook("commit-msg", "[ -e again ] && exit 0", "touch again", person("echo theirs > app.txt; git commit -q --no-verify -m theirs app.txt"));
  const files = await shown("logo.png");
  await expect(saveFiles(r.dir, files)).rejects.toMatchObject({ code: "changed-meanwhile" });
  expect([message(), r.git("ls-files", "--", "logo.png")]).toEqual(["theirs", ""]);
  await saveFiles(r.dir, files);
  expect([committed("logo.png"), committed("app.txt")]).toEqual(["the picture\n", "theirs\n"]);
});

describe("a file the newest commit has, which the index is behind", () => {
  /** As it stands when n-dx ended between the two. */
  const behind = (path: string, text: string): void => {
    r.put(path, text);
    r.git("add", path);
    r.git("commit", "-qm", "saved");
    r.git("reset", "-q", "HEAD~1", "--", path);
  };

  it("is set right without asking when the index has what the commit before had", async () => {
    behind("app.txt", "saved\n");
    const head = r.head();
    expect(await saveFiles(r.dir, await shown("app.txt"))).toEqual({ commit: null, files: ["app.txt"] });
    expect([r.head(), r.git("status", "--porcelain").trim()]).toEqual([head, ""]);
  });

  it("is asked about when the index has another version, or none", async () => {
    behind("app.txt", "saved\n");
    r.put("app.txt", "staged\n");
    r.git("add", "app.txt");
    r.put("app.txt", "saved\n");
    await expect(saveFiles(r.dir, await shown("app.txt"))).rejects.toMatchObject({ code: "staged-other" });
    behind("added.txt", "saved\n");
    await expect(saveFiles(r.dir, await shown("added.txt"))).rejects.toMatchObject({ code: "taken-out" });
  });
});

describe("what the commit says", () => {
  const LONG = `${"folder/".repeat(20)}logo.png`;

  it("passes a check for the common form, with a first line of 72 characters at most and no other over 100", async () => {
    hook(
      "commit-msg", "head -n 1 \"$1\" | grep -Eq '^(feat|fix|chore): .{1,65}$' || exit 1",
      "awk 'length($0) > 300 { exit 1 }' \"$1\"",
    );
    for (const [path, first] of [[`${"a".repeat(56)}.txt`, `chore: save ${"a".repeat(56)}.txt`], [`${"b".repeat(57)}.txt`, "chore: save 1 file"]] as const) {
      r.put(path, "any\n");
      await saveFiles(r.dir, await shown(path));
      expect(message().split("\n")[0]).toBe(first);
    }
    r.put("logo.png", "one\n");
    await saveFiles(r.dir, await shown("logo.png"));
    expect(message()).toBe("chore: save logo.png");

    r.put(LONG, "two\n");
    await saveFiles(r.dir, await shown(LONG));
    const [first, blank, line] = message().split("\n");
    expect([first, blank, line!.length]).toEqual(["chore: save 1 file", "", 100]);
    expect(line).toMatch(/^- ….*folder\/logo\.png$/);

    r.put("a.txt", "a\n");
    r.put("b.txt", "b\n");
    await saveFiles(r.dir, await shown("a.txt", "b.txt"));
    expect(message()).toBe("chore: save 2 files\n\n- a.txt\n- b.txt");
  });
});

describe.skipIf(isWindows)("names git takes for patterns", () => {
  it.each([":(top)a.txt", ":!b.txt", ":/c.txt"])("%s is saved, and refused when it is ignored", async (path) => {
    r.put(path, "odd\n");
    const files = await shown(path);
    await saveFiles(r.dir, files);
    expect(r.git("ls-files", "-z").split("\0")).toContain(path);
    const ignored = `${path}.log`;
    r.put(".gitignore", "*.log\n");
    r.put(ignored, "odd\n");
    await expect(saveFiles(r.dir, [{ path: ignored, fingerprint: "any" }])).rejects.toMatchObject({ code: "ignored", files: [ignored] });
  });
});
