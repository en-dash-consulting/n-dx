import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import {
  deletedAmong, findUncommittedWork, formatAppliedCompletionKept, formatLoopRefusal,
  formatRecordCommitPending, formatResetDeferredCommitSkipped,
  formatReviewRepairsUncommittedRefusal, formatUncommittedWorkRefusal,
  PRD_COMMIT_PATHS, prepareRecoveryPathspecs,
} from "../../src/agent/lifecycle/uncommitted-work-gate.js";
import { initConfig } from "../../src/store/config.js";
import type { RunRecord } from "../../src/schema/index.js";

// Real disposable Git and copied shell commands, scripted fixtures only.
// No live human CLI/browser or claim about other Git versions/operating systems.
const fixture = vi.hoisted(() => ({ root: "" }));
vi.mock("../../src/process/exec.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/process/exec.js")>();
  return { ...actual, execStdout: async (...args: Parameters<typeof actual.execStdout>) => {
    assertFixture(args[2]?.cwd as string);
    return actual.execStdout(...args);
  } };
});
function rawGit(args: string[]): string {
  return execFileSync("git", args, { cwd: fixture.root, encoding: "utf8" });
}
function assertFixture(cwd: string): void {
  // Resolve both sides natively: Windows temp paths may use 8.3 aliases while
  // Git reports their long spelling. Lexical normalization cannot equate them.
  const root = realpathSync.native(fixture.root);
  expect(realpathSync.native(cwd)).toBe(root);
  expect(realpathSync.native(rawGit(["rev-parse", "--show-toplevel"]).trim())).toBe(root);
  expect(realpathSync.native(rawGit(["rev-parse", "--absolute-git-dir"]).trim()))
    .toBe(realpathSync.native(join(fixture.root, ".git")));
}
function git(...args: string[]): string { assertFixture(fixture.root); return rawGit(args); }
function put(path: string, bytes: string): void {
  assertFixture(fixture.root);
  const target = resolve(fixture.root, path);
  expect(target.startsWith(fixture.root + sep)).toBe(true);
  mkdirSync(dirname(target), { recursive: true }); writeFileSync(target, bytes);
}
function commands(message: string): string[] {
  return message.split("\n").map((s) => s.trim()).filter((s) => s.startsWith("git "));
}
function snapshot(): string[] {
  return [git("rev-parse", "HEAD"), git("diff", "--cached", "--binary"), git("diff", "--binary"),
    git("status", "--porcelain", "--untracked-files=all"), git("stash", "list")];
}
beforeEach(() => {
  for (const key of Object.keys(process.env)) if (key.startsWith("GIT_")) vi.stubEnv(key, undefined);
  fixture.root = realpathSync.native(mkdtempSync(join(tmpdir(), "hench-recovery-renames-")));
  const config = join(fixture.root, "isolated-gitconfig"); writeFileSync(config, "");
  vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1"); vi.stubEnv("GIT_CONFIG_GLOBAL", config);
  rawGit(["init", "--quiet", "--template="]);
  git("config", "user.name", "Recovery Fixture"); git("config", "user.email", "recovery@example.invalid");
  git("config", "core.hooksPath", join(fixture.root, "no-hooks")); git("config", "commit.gpgsign", "false");
  git("config", "core.autocrlf", "false");
  put(".gitignore", ".hench/\n.ndx/hench/\n.run-logs/\nisolated-gitconfig\n");
});
afterEach(() => {
  assertFixture(fixture.root); rmSync(fixture.root, { recursive: true, force: true, maxRetries: 3 });
  vi.restoreAllMocks(); process.exitCode = undefined;
  vi.unstubAllEnvs();
});
// Portable directory-alias regressions using real Git. Junctions avoid Windows
// symlink privileges; these do not substitute for native Windows 8.3-path CI.
it("fixture guard accepts equivalent cwd and root directory aliases", () => {
  const root = fixture.root;
  const alias = join(root, "root-alias");
  symlinkSync(root, alias, "junction");
  expect(() => assertFixture(alias)).not.toThrow();
  fixture.root = alias;
  try {
    expect(() => assertFixture(root)).not.toThrow();
  } finally {
    fixture.root = root;
  }
});

it("fixture guard accepts an equivalent Git directory alias", () => {
  const gitDir = join(fixture.root, ".git");
  const actualGitDir = join(fixture.root, "actual-git");
  renameSync(gitDir, actualGitDir);
  symlinkSync(actualGitDir, gitDir, "junction");
  expect(() => assertFixture(fixture.root)).not.toThrow();
});

it("fixture guard rejects a different cwd", () => {
  const other = join(fixture.root, "other-worktree");
  rawGit(["init", "--quiet", "--template=", other]);
  expect(() => assertFixture(other)).toThrow();
});

it("fixture guard rejects a different Git worktree root", () => {
  const other = join(fixture.root, "other-worktree");
  rawGit(["init", "--quiet", "--template=", other]);
  vi.stubEnv("GIT_WORK_TREE", other);
  try {
    expect(realpathSync.native(rawGit(["rev-parse", "--show-toplevel"]).trim())).toBe(realpathSync.native(other));
    expect(() => assertFixture(fixture.root)).toThrow();
  } finally {
    vi.stubEnv("GIT_WORK_TREE", undefined);
  }
});

it("fixture guard rejects a different Git directory with the same worktree root", () => {
  const other = join(fixture.root, "other-worktree");
  rawGit(["init", "--quiet", "--template=", other]);
  vi.stubEnv("GIT_DIR", join(other, ".git"));
  vi.stubEnv("GIT_WORK_TREE", fixture.root);
  try {
    expect(realpathSync.native(rawGit(["rev-parse", "--show-toplevel"]).trim())).toBe(realpathSync.native(fixture.root));
    expect(realpathSync.native(rawGit(["rev-parse", "--absolute-git-dir"]).trim())).toBe(realpathSync.native(join(other, ".git")));
    expect(() => assertFixture(fixture.root)).toThrow();
  } finally {
    vi.stubEnv("GIT_DIR", undefined);
    vi.stubEnv("GIT_WORK_TREE", undefined);
  }
});

const names = process.platform === "win32" ? ["app.ts", "two spaces.ts"]
  : ["app.ts", 'literal "quote".ts', "source -> arrow.ts"];

/** A printed git command as argv, for running it without a shell: splits on spaces outside double or single quotes. */
function argv(command: string): string[] {
  const args: string[] = [];
  for (const match of command.matchAll(/"([^"]*)"|'((?:[^']|'\\'')*)'|(\S+)/g)) {
    args.push(match[1] ?? (match[2] !== undefined ? match[2].replace(/'\\''/g, "'") : match[3]!));
  }
  expect(args[0]).toBe("git");
  return args.slice(1);
}
/** The paths a printed command names, inline or through its pathspec file. */
function namedPaths(command: string): string[] {
  const args = argv(command);
  const file = args.find((a) => a.startsWith("--pathspec-from-file="));
  if (file) return readFileSync(join(fixture.root, file.slice("--pathspec-from-file=".length)), "utf8").split("\n").filter(Boolean);
  return args.slice(args.indexOf("--") + 1);
}
/** The one commit in `message` that names `source` and `target`. */
function pairCommit(message: string, source: string, target: string): string {
  const pairs = commands(message).filter((c) => c.startsWith("git commit") && namedPaths(c).includes(source));
  expect(pairs).toHaveLength(1);
  expect(namedPaths(pairs[0]!).sort()).toEqual([source, target].sort());
  return pairs[0]!;
}

for (const layout of [".rex", ".ndx/rex"]) for (const state of ["R", "RM"]) for (const name of names) {
  it(`prints a paired commit for ${state} into ${layout}, beside an unrelated MM path: ${name}`, async () => {
    const source = `src/${name}`, target = `${layout}/changes/ch/${name}`;
    const moved = "original\n".repeat(20) + (state === "RM" ? "unstaged post-move bytes\n" : "");
    put(source, "original\n".repeat(20)); put(`${layout}/changes/ch/state.yaml`, "pending\n");
    put("unrelated.ts", "original unrelated\n");
    git("add", "--", "."); git("commit", "-qm", "baseline");
    put("baseline-untracked.ts", "user scratch\n");
    git("mv", "--", source, target);
    if (state === "RM") put(target, moved);
    put("unrelated.ts", "staged unrelated\n"); git("add", "--", "unrelated.ts");
    put("unrelated.ts", "unstaged unrelated\n");
    expect(git("status", "--porcelain")).toMatch(state === "RM" ? /^RM /m : /^R  /m);
    expect(git("status", "--porcelain")).toMatch(/^MM unrelated\.ts$/m);
    const before = snapshot();
    const found = await findUncommittedWork({ projectDir: fixture.root, discountPaths: PRD_COMMIT_PATHS });
    expect(found.paths).toEqual(expect.arrayContaining([source, "unrelated.ts"]));
    expect(found.renames).toEqual([{ source, target }]);
    // The path-only callers (record/reset and baseline-filtered completion)
    // must also discover the pair even if only one endpoint was handed on.
    for (const paths of [[source], [target], found.paths]) {
      const deleted = await deletedAmong(fixture.root, paths);
      const files = await prepareRecoveryPathspecs(fixture.root, paths, deleted);
      const messages = [
        formatUncommittedWorkRefusal(paths, deleted, files), formatLoopRefusal(paths, deleted, files),
        formatRecordCommitPending(paths, "task", "failure", files),
        formatResetDeferredCommitSkipped(paths, deleted, files),
        formatReviewRepairsUncommittedRefusal(paths, "failure", "task", deleted, files),
        formatAppliedCompletionKept({ cause: "failure", changeId: "change", taskId: "task", paths, deleted, files }),
      ];
      for (const message of messages) {
        expect(message).not.toContain("Automatic recovery commands are unavailable");
        const pair = pairCommit(message, source, target);
        // Only the other leaked paths keep the ordinary commands (add,
        // commit, stash); no command but the paired commit names an endpoint.
        const rest = paths.filter((p) => p !== source && p !== target);
        const others = commands(message).filter((c) => c !== pair);
        for (const command of others) expect(rest).toEqual(expect.arrayContaining(namedPaths(command)));
        if (rest.length > 0) {
          expect(others.some((c) => c.startsWith("git add"))).toBe(true);
          expect(others.some((c) => c.startsWith("git commit"))).toBe(true);
        } else {
          expect(others).toEqual([]);
        }
      }
      expect(snapshot()).toEqual(before);
    }

    // The paired commit lands the rename, with an RM rename's later edit,
    // and leaves the unrelated path's staged and unstaged bytes alone.
    const files = await prepareRecoveryPathspecs(fixture.root, found.paths, await deletedAmong(fixture.root, found.paths));
    const message = formatAppliedCompletionKept({ cause: "failure", changeId: "change", taskId: "task", paths: found.paths, files });
    git(...argv(pairCommit(message, source, target)));
    expect(git("show", `HEAD:${target}`)).toBe(moved);
    expect(git("ls-tree", "--name-only", "HEAD", "--", source)).toBe("");
    expect(git("show", "HEAD:unrelated.ts")).toBe("original unrelated\n");
    expect(git("show", ":unrelated.ts")).toBe("staged unrelated\n");
    expect(readFileSync(join(fixture.root, "unrelated.ts"), "utf8")).toBe("unstaged unrelated\n");
    expect(readFileSync(join(fixture.root, "baseline-untracked.ts"), "utf8")).toBe("user scratch\n");
    expect(git("status", "--porcelain", "--untracked-files=all").split("\n").filter(Boolean).sort())
      .toEqual(["?? baseline-untracked.ts", "MM unrelated.ts"]);
  });
}

it("withholds commands when a listed directory holds a rename's endpoint", async () => {
  const source = "src/app.ts", target = ".rex/changes/ch/app.ts";
  put(source, "original\n"); put(".rex/changes/ch/state.yaml", "pending\n");
  git("add", "--", "."); git("commit", "-qm", "baseline");
  git("mv", "--", source, target);
  const files = await prepareRecoveryPathspecs(fixture.root, ["src/"]);
  const message = formatLoopRefusal(["src/"], new Set(), files);
  expect(message).toContain("Automatic recovery commands are unavailable");
  expect(commands(message)).toEqual([]);
});

for (const state of ["R", "RM"]) {
  it(`fail-forward commits an ${state} rename pair and leaves an unrelated MM path alone`, async () => {
    const source = "src/app.ts", target = ".rex/changes/ch/app.ts";
    const moved = "original\n".repeat(20) + (state === "RM" ? "unstaged\n" : "");
    await initConfig(join(fixture.root, ".hench"));
    put(source, "original\n".repeat(20)); put(".rex/changes/ch/state.yaml", "pending\n");
    put("unrelated.ts", "original unrelated\n");
    put(".n-dx.json", JSON.stringify({ features: { git: { failForward: true } } }));
    git("add", "--", "."); git("commit", "-qm", "baseline");
    git("mv", "--", source, target);
    if (state === "RM") put(target, moved);
    put("unrelated.ts", "staged unrelated\n"); git("add", "--", "unrelated.ts");
    put("unrelated.ts", "unstaged unrelated\n");
    vi.spyOn(console, "log").mockImplementation(() => {});
    const { shouldStopForUncommittedWork } = await import("../../src/cli/commands/run.js");
    // The MM path is the operator's staged work: fail-forward skips it and
    // commits the pair, and the loop carries on.
    expect(await shouldStopForUncommittedWork(fixture.root, true)).toBe(false);
    expect(git("log", "-1", "--format=%s")).toContain("fail-forward");
    expect(git("show", `HEAD:${target}`)).toBe(moved);
    expect(git("ls-tree", "--name-only", "HEAD", "--", source)).toBe("");
    expect(git("show", "HEAD:unrelated.ts")).toBe("original unrelated\n");
    expect(git("show", ":unrelated.ts")).toBe("staged unrelated\n");
    expect(readFileSync(join(fixture.root, "unrelated.ts"), "utf8")).toBe("unstaged unrelated\n");
    expect(git("status", "--porcelain", "--untracked-files=all").split("\n").filter(Boolean)).toEqual(["MM unrelated.ts"]);
  });

  it(`prints the paired commit for an ${state} rename when completion is refused`, async () => {
    const source = "src/app.ts", target = ".rex/changes/ch/app.ts";
    const henchDir = join(fixture.root, ".hench");
    await initConfig(henchDir);
    put(source, "original\n".repeat(20)); put(".rex/changes/ch/state.yaml", "pending\n");
    git("add", "--", "."); git("commit", "-qm", "baseline");
    git("mv", "--", source, target);
    if (state === "RM") put(target, "original\n".repeat(20) + "unstaged\n");
    const before = snapshot();
    const { finalizeRun } = await import("../../src/agent/lifecycle/shared.js");
    const run: RunRecord = {
      id: "recovery-fixture", taskId: "task", taskTitle: "Recovery fixture", status: "completed",
      startedAt: new Date().toISOString(), turns: 1, tokenUsage: { input: 1, output: 1 },
      turnTokenUsage: [], toolCalls: [], model: "fixture",
    };
    // Scripted lifecycle fixture; no model, reviewer or test-gate invocation.
    await finalizeRun({ projectDir: fixture.root, henchDir, run, autoCommit: true, autonomous: true, skipFullTestGate: true });
    expect(run.status).toBe("failed");
    pairCommit(run.error!, source, target);
    expect(commands(run.error!).filter((c) => c.startsWith("git stash"))).toEqual([]);
    expect(snapshot()).toEqual(before);
  });
}

for (const layout of [".rex", ".ndx/rex"]) for (const state of ["R", "RM"]) {
  it(`prints a paired commit for the discounted source of an outgoing ${state} rename from ${layout}`, async () => {
    const source = `${layout}/changes/ch/old.ts`, target = "src/new.ts";
    put(source, "original\n".repeat(20)); put("src/kept.ts", "unrelated\n");
    git("add", "--", "."); git("commit", "-qm", "baseline");
    git("mv", "--", source, target);
    if (state === "RM") put(target, "original\n".repeat(20) + "unstaged\n");
    const before = snapshot();
    const found = await findUncommittedWork({ projectDir: fixture.root, discountPaths: PRD_COMMIT_PATHS });
    expect(found.paths).toEqual([target]); expect(found.renames).toEqual([{ source, target }]);
    const files = await prepareRecoveryPathspecs(fixture.root, found.paths, new Set(), found.renames);
    const message = formatLoopRefusal(found.paths, new Set(), files);
    expect(commands(message)).toEqual([pairCommit(message, source, target)]);
    expect(snapshot()).toEqual(before);
  });
}

it.skipIf(process.platform === "win32")("executes ordinary quoted recovery without including unrelated staged, dirty or untracked work", async () => {
  const path = "src/it's ordinary.ts";
  put(path, "before\n"); put("unrelated.ts", "before\n");
  git("add", "--", "."); git("commit", "-qm", "baseline");
  put(path, "task work\n"); put("unrelated.ts", "staged user work\n"); git("add", "--", "unrelated.ts");
  put("unrelated.ts", "unstaged user work\n"); put("baseline-untracked.ts", "user scratch\n");
  const unrelatedIndex = git("show", ":unrelated.ts");
  const files = await prepareRecoveryPathspecs(fixture.root, [path]);
  const message = formatAppliedCompletionKept({ cause: "failure", changeId: "change", taskId: "task", paths: [path], files });
  function run(command: string): void {
    assertFixture(fixture.root);
    execFileSync("sh", ["-eu", "-c", command], { cwd: fixture.root });
  }
  for (const command of commands(message)) run(command);
  expect(git("show", `HEAD:${path}`)).toBe("task work\n");
  expect(git("show", "HEAD:unrelated.ts")).toBe("before\n");
  put(path, "more task work\n");
  const stash = commands(formatUncommittedWorkRefusal([path], new Set(), files)).find((s) => s.startsWith("git stash"));
  expect(stash).toBeDefined(); run(stash!);
  expect(readFileSync(join(fixture.root, path), "utf8")).toBe("task work\n");
  expect(git("show", `stash@{0}:${path}`)).toBe("more task work\n");
  expect(git("show", ":unrelated.ts")).toBe(unrelatedIndex);
  expect(readFileSync(join(fixture.root, "unrelated.ts"), "utf8")).toBe("unstaged user work\n");
  expect(readFileSync(join(fixture.root, "baseline-untracked.ts"), "utf8")).toBe("user scratch\n");
});
