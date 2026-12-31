import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { getWorktreeRoot, getGitCommonDir, listWorktrees, getCurrentHead, getCurrentBranch, gitTracksPath, gitlinkAt } from "../../src/exec.js";
import { disableCwdCommandSearch } from "../../src/command-path.js";
import { removeTempDirSync } from "../../../../tests/temp-dir.mjs";

/**
 * getWorktreeRoot / getGitCommonDir against real repositories.
 *
 * These use real git rather than an injected seam because the distinction they
 * exist for is entirely git's: in a linked worktree `--show-toplevel` reports
 * that worktree's own root while `--git-common-dir` still reports the shared
 * `.git` of the main checkout. No mock can establish that relationship, and
 * getting it wrong is exactly the bug the callers guard against — a run that
 * commits into whichever worktree it happens to find.
 *
 * Argv shape and the null paths are covered by mocked cases in
 * tests/unit/exec.test.ts.
 */

/** git with an identity, so `commit` works on a machine with no global config. */
function git(cwd: string, ...args: string[]): string {
  return execFileSync(
    "git",
    [
      "-c",
      "user.email=test@example.com",
      "-c",
      "user.name=Test",
      "-c",
      "commit.gpgsign=false",
      ...args,
    ],
    { cwd, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] },
  );
}

/**
 * Realpath'd throughout: on macOS `os.tmpdir()` is `/var/folders/...`, itself
 * reached through the `/var` → `/private/var` symlink. The helpers resolve
 * symlinks, so the expected values must be resolved too or every assertion
 * fails on a difference that is not the one under test.
 */
let tmpRoot: string;
/** Main checkout. */
let repo: string;
/** Linked worktree of `repo`, created with `git worktree add`. */
let linked: string;
/** Linked worktree of `repo` with a detached HEAD. */
let detached: string;
/** Plain directory, never a repository. */
let outside: string;

beforeAll(() => {
  // `.native`: on Windows os.tmpdir() hands back an 8.3 short name and only
  // the OS realpath expands it, which is the form the helpers return.
  tmpRoot = realpathSync.native(mkdtempSync(join(tmpdir(), "ndx-worktree-helpers-")));

  repo = join(tmpRoot, "main");
  mkdirSync(repo);
  git(repo, "init", "--quiet", "--initial-branch=main");
  git(repo, "commit", "--allow-empty", "--quiet", "-m", "root");

  linked = join(tmpRoot, "linked");
  git(repo, "worktree", "add", "--quiet", "-b", "side", linked);

  detached = join(tmpRoot, "detached");
  git(repo, "worktree", "add", "--quiet", "--detach", detached);

  outside = join(tmpRoot, "outside");
  mkdirSync(outside);
});

afterAll(() => {
  if (tmpRoot) removeTempDirSync(tmpRoot);
});

describe("getWorktreeRoot against real repositories", () => {
  it("returns the checkout root from the checkout root", () => {
    expect(getWorktreeRoot(repo)).toBe(repo);
  });

  it("returns the checkout root from a subdirectory", () => {
    const nested = join(repo, "a", "b");
    mkdirSync(nested, { recursive: true });

    expect(getWorktreeRoot(nested)).toBe(repo);
  });

  it("returns the linked worktree's own root, not the main checkout's", () => {
    expect(getWorktreeRoot(linked)).toBe(linked);
    expect(getWorktreeRoot(linked)).not.toBe(repo);
  });

  it("returns null outside a repository", () => {
    expect(getWorktreeRoot(outside)).toBeNull();
  });
});

describe("listWorktrees against real repositories", () => {
  // Only the main checkout's position is git's contract; the linked ones
  // follow in whatever order git chooses (by path in current versions).
  it("lists the main checkout first, then every linked worktree", async () => {
    const list = await listWorktrees(repo);

    expect(list[0]).toMatchObject({ path: repo, isMain: true });
    expect(list.slice(1).map((w) => w.path).sort()).toEqual([linked, detached].sort());
    expect(list.slice(1).every((w) => !w.isMain)).toBe(true);
  });

  it("reports each worktree's branch and HEAD", async () => {
    const list = await listWorktrees(repo);
    const head = git(repo, "rev-parse", "HEAD").trim();

    expect(list.find((w) => w.path === repo)).toMatchObject({ branch: "main", head, detached: false, bare: false });
    expect(list.find((w) => w.path === linked)).toMatchObject({ branch: "side", head, detached: false, bare: false });
  });

  it("a detached worktree has no branch", async () => {
    const wt = (await listWorktrees(repo)).find((w) => w.path === detached);

    expect(wt).toMatchObject({ branch: null, detached: true, isMain: false });
    expect(wt?.head).toBe(git(detached, "rev-parse", "HEAD").trim());
  });

  // The list describes the repository, not the caller's position in it.
  it("is the same from a linked worktree and from a subdirectory", async () => {
    const fromMain = await listWorktrees(repo);
    const nested = join(repo, "a", "b");
    mkdirSync(nested, { recursive: true });

    expect(await listWorktrees(linked)).toEqual(fromMain);
    expect(await listWorktrees(nested)).toEqual(fromMain);
  });

  it("paths compare equal to getWorktreeRoot for the same directory", async () => {
    const list = await listWorktrees(linked);

    expect(list.find((w) => w.path === getWorktreeRoot(linked))).toBeDefined();
  });

  it("a repository with no linked worktrees lists only itself", async () => {
    const solo = join(tmpRoot, "solo");
    mkdirSync(solo);
    git(solo, "init", "--quiet", "--initial-branch=main");
    git(solo, "commit", "--allow-empty", "--quiet", "-m", "root");

    expect(await listWorktrees(solo)).toEqual([
      {
        path: solo,
        branch: "main",
        head: git(solo, "rev-parse", "HEAD").trim(),
        isMain: true,
        detached: false,
        bare: false,
      },
    ]);
  });

  it("a bare repository is a single bare entry", async () => {
    const bare = join(tmpRoot, "bare.git");
    mkdirSync(bare);
    git(bare, "init", "--quiet", "--bare");

    expect(await listWorktrees(bare)).toEqual([
      { path: bare, branch: null, head: null, isMain: true, detached: false, bare: true },
    ]);
  });

  // The helper honours the host's git policy rather than overriding it. The
  // Claude desktop Terminal panel exports this variable; tests/hermetic-harness.mjs
  // drops it so the test above sees git's default policy.
  it("a bare repository lists nothing when the host sets safe.bareRepository=explicit", async () => {
    const bare = join(tmpRoot, "bare-explicit.git");
    mkdirSync(bare);
    git(bare, "init", "--quiet", "--bare");

    const prev = process.env.GIT_CONFIG_PARAMETERS;
    process.env.GIT_CONFIG_PARAMETERS = "'safe.bareRepository=explicit'";
    try {
      expect(await listWorktrees(bare)).toEqual([]);
    } finally {
      if (prev === undefined) delete process.env.GIT_CONFIG_PARAMETERS;
      else process.env.GIT_CONFIG_PARAMETERS = prev;
    }
  });

  it("returns [] outside a repository", async () => {
    expect(await listWorktrees(outside)).toEqual([]);
  });
});

describe("getGitCommonDir against real repositories", () => {
  it("returns an absolute path from the main checkout", () => {
    expect(getGitCommonDir(repo)).toBe(join(repo, ".git"));
  });

  // The point of --git-common-dir over --git-dir: it is the identity of the
  // repository, shared by every worktree, so two worktrees of one repo can be
  // distinguished from two unrelated clones.
  it("is the same for the main checkout and a linked worktree", () => {
    expect(getGitCommonDir(linked)).toBe(getGitCommonDir(repo));
  });

  it("returns null outside a repository", () => {
    expect(getGitCommonDir(outside)).toBeNull();
  });
});

// A process started from a git hook (a hench run, a test run in pre-commit)
// inherits git's repository-location variables. These helpers take cwd, so
// they must answer for cwd, not for the repository the variables name.
describe("inherited repository-location variables", () => {
  const vars = ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR"] as const;
  let other: string;
  const saved: Record<string, string | undefined> = {};

  beforeAll(() => {
    other = join(tmpRoot, "other");
    mkdirSync(other);
    git(other, "init", "--quiet", "--initial-branch=other");
    git(other, "commit", "--allow-empty", "--quiet", "-m", "other root");
  });

  function pointAtOther(): void {
    for (const name of [...vars, "GIT_CONFIG_PARAMETERS"]) saved[name] = process.env[name];
    process.env.GIT_DIR = join(other, ".git");
    process.env.GIT_WORK_TREE = other;
    process.env.GIT_INDEX_FILE = join(other, ".git", "index");
    process.env.GIT_COMMON_DIR = join(other, ".git");
  }

  afterEach(() => {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  it("listWorktrees, getWorktreeRoot and getGitCommonDir answer for cwd", async () => {
    const head = git(repo, "rev-parse", "HEAD").trim();
    pointAtOther();
    // Sanity: git itself, given this environment, answers for the other repository.
    expect(realpathSync.native(execFileSync("git", ["rev-parse", "--show-toplevel"], { cwd: repo, encoding: "utf-8" }).trim())).toBe(other);

    expect(getWorktreeRoot(linked)).toBe(linked);
    expect(getGitCommonDir(linked)).toBe(join(repo, ".git"));
    expect((await listWorktrees(repo)).map((w) => w.path).sort()).toEqual([repo, linked, detached].sort());
    expect(getCurrentHead(repo)).toBe(head);
  });

  it("getCurrentBranch and gitTracksPath answer for cwd", () => {
    const tracked = join(tmpRoot, "tracked");
    mkdirSync(tracked);
    git(tracked, "init", "--quiet", "--initial-branch=trunk");
    writeFileSync(join(tracked, "kept.txt"), "x");
    git(tracked, "add", "kept.txt");
    git(tracked, "commit", "--quiet", "-m", "kept");
    pointAtOther();

    expect(getCurrentBranch(linked)).toBe("side");
    expect(gitTracksPath(tracked, "kept.txt")).toEqual({ state: "tracked", paths: ["kept.txt"] });
  });

  it("GIT_CONFIG_PARAMETERS still reaches git: safe.bareRepository=explicit refuses a bare repository", async () => {
    const bare = join(tmpRoot, "bare-located.git");
    mkdirSync(bare);
    git(bare, "init", "--quiet", "--bare");
    pointAtOther();
    process.env.GIT_CONFIG_PARAMETERS = "'safe.bareRepository=explicit'";

    expect(await listWorktrees(bare)).toEqual([]);
    expect(getGitCommonDir(bare)).toBeNull();
  });
});

/**
 * A `git.exe` committed at the root of the repository a helper asks about.
 * Node's spawn of a bare `git` looks in the child's cwd before PATH on Windows
 * unless this process has NoDefaultCurrentDirectoryInExePath, so without the
 * PATH lookup the planted binary (a copy of hostname.exe, which prints the
 * machine name) would answer, or fail, in place of git. The switch is removed
 * from this process for each case: some hosts, Claude Code among them, set it.
 */
describe.runIf(process.platform === "win32")("a git.exe committed in the repository (Windows)", () => {
  const NO_CWD = "NODEFAULTCURRENTDIRECTORYINEXEPATH";
  let planted: string;
  /** HEAD of `planted`, read before git.exe is planted there. */
  let head: string;
  let ownKey: string | undefined;
  let own: string | undefined;

  beforeAll(() => {
    planted = join(tmpRoot, "planted");
    mkdirSync(planted);
    git(planted, "init", "--quiet", "--initial-branch=planted");
    writeFileSync(join(planted, "kept.txt"), "x");
    git(planted, "add", "kept.txt");
    git(planted, "commit", "--quiet", "-m", "kept");
    head = git(planted, "rev-parse", "HEAD").trim();
    const system32 = join(process.env.SystemRoot ?? "C:\\Windows", "System32");
    copyFileSync(join(system32, "hostname.exe"), join(planted, "git.exe"));
  });

  function dropOwnSwitch(): void {
    ownKey = Object.keys(process.env).find((k) => k.toUpperCase() === NO_CWD);
    own = ownKey === undefined ? undefined : process.env[ownKey];
    if (ownKey !== undefined) delete process.env[ownKey];
  }

  afterEach(() => {
    for (const key of Object.keys(process.env)) if (key.toUpperCase() === NO_CWD) delete process.env[key];
    if (ownKey !== undefined) process.env[ownKey] = own;
    ownKey = undefined;
  });

  it("a bare `git` spawned from the repository runs the planted copy (the failure being guarded)", () => {
    dropOwnSwitch();
    expect(() => execFileSync("git", ["rev-parse", "HEAD"], { cwd: planted, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] })).toThrow();
  });

  it("the cwd-taking helpers run git from PATH and answer for the repository", async () => {
    dropOwnSwitch();
    expect(getCurrentHead(planted)).toBe(head);
    expect(getCurrentBranch(planted)).toBe("planted");
    expect(getWorktreeRoot(planted)).toBe(planted);
    expect(getGitCommonDir(planted)).toBe(join(planted, ".git"));
    expect((await listWorktrees(planted)).map((w) => w.path)).toEqual([planted]);
    expect(gitTracksPath(planted, "kept.txt")).toEqual({ state: "tracked", paths: ["kept.txt"] });
    expect(gitlinkAt(planted, "kept.txt")).toEqual({ state: "answered", gitlink: false });
  });

  // What each n-dx entry point does first: with the switch on this process,
  // every other bare `git` / `gh` spawn (hench, web, core) skips cwd too.
  it("disableCwdCommandSearch makes this process's own bare `git` spawn skip the repository", () => {
    dropOwnSwitch();
    disableCwdCommandSearch();
    const out = execFileSync("git", ["rev-parse", "HEAD"], { cwd: planted, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] });
    expect(out.trim()).toBe(head);
  });
});
