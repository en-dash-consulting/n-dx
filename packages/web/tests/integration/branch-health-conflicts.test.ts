/**
 * Conflict classes against real temporary repositories: the prediction is
 * classified, and running the offered fix on the real merge resolves it.
 *
 * git runs for real; gh never runs (GitHub reads are off). The rex steps run
 * the built rex CLI, so build rex before this file.
 *
 * @see packages/web/src/server/branch-health/conflicts.ts
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { exec as startCommand, type ExecOptions, type ExecResult } from "@n-dx/llm-client";
import { collectBranchHealth, WorktreeDiffCache, type PredictedConflict } from "../../src/server/branch-health/index.js";
import { RM_RETRY, removeTempDir } from "../../../../tests/temp-dir.mjs";
import { trackCommands } from "../helpers/command-tracker.js";

const REX_CLI = resolve(dirname(fileURLToPath(import.meta.url)), "../../../rex/dist/cli/index.js");
const V2_FIXTURE = resolve(dirname(fileURLToPath(import.meta.url)), "../../../rex/tests/fixtures/v2-tree");

/**
 * Per-test limit, scaled by the documented load allowance (TESTING.md, Flake
 * Resistance): 120s at the default multiplier. Each test runs many real git
 * and rex commands, a few seconds idle; the suite's 30s default ran out on
 * Windows CI (jobs 143672056910, 150237229619, 154640775977) when the runner
 * slowed about tenfold for a stretch (see branch-health-collect.test.ts).
 * Only these tests and their hooks, which run as much git and rex, get it;
 * the suite default stays.
 */
const BUDGET_MULTIPLIER = Number(process.env["NDX_TEST_TIME_MULTIPLIER"] ?? 20);
const TEST_TIMEOUT_MS = 6_000 * BUDGET_MULTIPLIER;

let root: string;
let repo: string;
let commands = trackCommands(startCommand);

/**
 * Every async command a test starts goes through here, so afterEach can wait
 * for it: a test that runs out of time is still running git when vitest moves
 * on to teardown.
 */
function exec(cmd: string, args: string[], opts: ExecOptions): Promise<ExecResult> {
  return commands.run(cmd, args, opts);
}

function git(...args: string[]): string {
  return execFileSync("git", args, { cwd: repo, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function rex(...args: string[]): string {
  return execFileSync(process.execPath, [REX_CLI, ...args], { cwd: repo, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] });
}

function write(file: string, content: string): void {
  mkdirSync(dirname(join(repo, file)), { recursive: true });
  writeFileSync(join(repo, file), content, "utf-8");
}

function commitAll(message: string): void {
  git("add", "-A");
  git("commit", "-q", "-m", message);
}

function initRepo(): void {
  root = realpathSync(mkdtempSync(join(tmpdir(), "branch-conflicts-")));
  repo = join(root, "repo");
  execFileSync("git", ["init", "-q", "--bare", join(root, "origin.git")]);
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "Test");
  git("config", "commit.gpgsign", "false");
  git("config", "core.autocrlf", "false");
  git("remote", "add", "origin", join(root, "origin.git"));
}

function publishMain(): void {
  git("push", "-q", "origin", "main");
  git("remote", "set-head", "origin", "main");
}

/** Run a fix's steps from the worktree root, `rex` as the built CLI. */
function runSteps(steps: string[][]): void {
  for (const [cmd, ...args] of steps) {
    const run = cmd === "rex"
      ? spawnSync(process.execPath, [REX_CLI, ...args], { cwd: repo, encoding: "utf-8" })
      : spawnSync(cmd, args, { cwd: repo, encoding: "utf-8" });
    expect(run.status, `${cmd} ${args.join(" ")}: ${run.stdout}${run.stderr}`).toBe(0);
  }
}

async function predict(): Promise<PredictedConflict[]> {
  const health = await collectBranchHealth(repo, { githubReads: false, exec });
  expect(health.conflictsUnavailable).toBeNull();
  return health.conflicts;
}

/** `git merge origin/main` on this branch, which must stop on conflicts. */
function mergeBase(): void {
  const merge = spawnSync("git", ["merge", "--no-edit", "origin/main"], { cwd: repo, encoding: "utf-8" });
  expect(merge.status).not.toBe(0);
}

beforeEach(() => {
  commands = trackCommands(startCommand);
  initRepo();
}, TEST_TIMEOUT_MS);

afterEach(async () => {
  await commands.settle();
  await removeTempDir(root);
}, TEST_TIMEOUT_MS);

describe("prd-children-table on a real v1 tree", { timeout: TEST_TIMEOUT_MS }, () => {
  it("is predicted for two branches each adding a child under one parent, and its steps resolve the merge", async () => {
    rex("init", ".");
    rmSync(join(repo, ".rex", "product"), { ...RM_RETRY, recursive: true, force: true });
    mkdirSync(join(repo, ".rex", "prd_tree"), { recursive: true });
    const epic = JSON.parse(rex("add", "epic", "--title=Parent epic", "--format=json", ".")) as { id: string };
    rex("add", "feature", "--title=First feature", `--parent=${epic.id}`, "--format=json", ".");
    commitAll("v1 tree with one child");
    publishMain();

    git("checkout", "-q", "-b", "feat");
    rex("add", "feature", "--title=Branch feature", `--parent=${epic.id}`, "--format=json", ".");
    commitAll("feat adds a child");
    git("checkout", "-q", "main");
    rex("add", "feature", "--title=Main feature", `--parent=${epic.id}`, "--format=json", ".");
    commitAll("main adds a child");
    publishMain();
    git("checkout", "-q", "feat");

    const conflicts = await predict();
    const index = conflicts.find((c) => c.path.endsWith("index.md"));
    expect(conflicts.map((c) => c.class)).toEqual(["prd-children-table"]);
    expect(index?.fix && "steps" in index.fix).toBe(true);

    mergeBase();
    runSteps((index!.fix as { steps: string[][] }).steps);

    const text = readFileSync(join(repo, index!.path), "utf-8");
    expect(text).not.toMatch(/^(<{7}|={7}|>{7})/m);
    expect(text).toContain("Branch feature");
    expect(text).toContain("Main feature");
    expect(text).toContain("First feature");
    expect(spawnSync(process.execPath, [REX_CLI, "validate", "."], { cwd: repo }).status).toBe(0);
  });
});

describe("duplicate-capture on a real v2 tree", { timeout: TEST_TIMEOUT_MS }, () => {
  /**
   * main and feat each `rex add task "Add a widget"` under one change: the
   * same file path, different ids. Main's id is kept; returns feat's (dropped)
   * id, the change folder, and feat's other task that is blocked by it.
   */
  async function captureTwice(): Promise<{ dropped: string; kept: string; folder: string; conflict: PredictedConflict }> {
    rex("init", ".");
    for (const tree of ["prd_tree", "product", "changes"]) rmSync(join(repo, ".rex", tree), { ...RM_RETRY, recursive: true, force: true });
    cpSync(V2_FIXTURE, join(repo, ".rex"), { recursive: true });
    // state.yaml rows merge by id through the driver ndx init registers.
    write(".gitattributes", ".rex/**/state.yaml merge=rex-state\n");
    git("config", "merge.rex-state.driver", `"${process.execPath}" "${REX_CLI}" merge-state %O %A %B %P`);
    const change = { id: "c0000000-0000-4000-8000-000000000001" };
    commitAll("v2 tree");
    publishMain();

    const addTask = (title: string, ...extra: string[]) =>
      (JSON.parse(rex("add", "task", `--title=${title}`, `--parent=${change.id}`, ...extra, "--format=json", ".")) as { id: string }).id;
    git("checkout", "-q", "-b", "feat");
    const dropped = addTask("Add a widget");
    addTask("Use the widget", `--blocked-by=${dropped}`);
    commitAll("feat captures the widget");
    git("checkout", "-q", "main");
    const kept = addTask("Add a widget");
    commitAll("main captures the widget");
    publishMain();
    git("checkout", "-q", "feat");

    const conflicts = await predict();
    expect(conflicts.map((c) => c.class)).toEqual(["duplicate-capture"]);
    const conflict = conflicts[0];
    return { dropped, kept, folder: dirname(join(repo, conflict.path)), conflict };
  }

  function namesAnywhere(folder: string, id: string): string[] {
    return readdirSync(folder).filter((f) => readFileSync(join(folder, f), "utf-8").includes(id));
  }

  it("leaves no state row or blockedBy naming the dropped id once its steps run", async () => {
    const { dropped, kept, folder, conflict } = await captureTwice();
    const steps = (conflict.fix as { steps: string[][] }).steps;
    expect(steps.some((s) => s[0] === "rex" && s.includes("--repair"))).toBe(true);
    expect(namesAnywhere(folder, dropped).sort()).toEqual(expect.arrayContaining(["state.yaml"]));

    mergeBase();
    runSteps(steps);

    expect(namesAnywhere(folder, dropped)).toEqual([]);
    expect(readFileSync(join(folder, "state.yaml"), "utf-8")).toContain(kept);
    // Everything the repair rewrote is staged: the merge can be committed.
    expect(git("diff", "--name-only")).toBe("");
    expect(git("diff", "--name-only", "--diff-filter=U")).toBe("");
  });

  // 174ed214: `git add -u -- .rex` staged any tracked edit under the rex directory into the merge.
  it("stages the PRD roots and leaves an unrelated edit to .rex/config.json unstaged", async () => {
    const { dropped, folder, conflict } = await captureTwice();
    const steps = (conflict.fix as { steps: string[][] }).steps;
    expect(steps).toContainEqual(["git", "add", "-u", "--", ".rex/product", ".rex/changes"]);
    const config = join(repo, ".rex", "config.json");
    writeFileSync(config, readFileSync(config, "utf-8").replace(/\n?$/, "\n") + " \n");

    mergeBase();
    runSteps(steps);

    expect(namesAnywhere(folder, dropped)).toEqual([]);
    expect(git("diff", "--name-only")).toBe(".rex/config.json");
    expect(git("diff", "--cached", "--name-only")).not.toContain(".rex/config.json");
  });

  it("names only the roots the merged tree holds, so a tree with no changes/ still stages its repair", async () => {
    rex("init", ".");
    for (const tree of ["prd_tree", "product", "changes"]) rmSync(join(repo, ".rex", tree), { ...RM_RETRY, recursive: true, force: true });
    cpSync(join(V2_FIXTURE, "product"), join(repo, ".rex", "product"), { recursive: true });
    write(".gitattributes", ".rex/**/state.yaml merge=rex-state\n");
    git("config", "merge.rex-state.driver", `"${process.execPath}" "${REX_CLI}" merge-state %O %A %B %P`);
    commitAll("v2 tree with no changes/");
    publishMain();

    // Both sides capture the same capability under one area: one file path, two ids.
    const area = join(repo, ".rex", "product", "checkout");
    const capture = (id: string) => {
      write(".rex/product/checkout/pay-by-wallet.md", `---\nid: "${id}"\ntype: "capability"\ntitle: "Pay by wallet"\nslug: "pay-by-wallet"\nstatement: "A shopper can pay with a wallet."\n---\n`);
      const state = join(area, "state.yaml");
      writeFileSync(state, `${readFileSync(state, "utf-8").replace(/\n?$/, "\n")}  "${id}":\n    status: "pending"\n`);
    };
    const dropped = "a0000000-0000-4000-8000-0000000000b1";
    git("checkout", "-q", "-b", "feat");
    capture(dropped);
    commitAll("feat captures the wallet");
    git("checkout", "-q", "main");
    capture("a0000000-0000-4000-8000-0000000000a1");
    commitAll("main captures the wallet");
    publishMain();
    git("checkout", "-q", "feat");

    const conflicts = await predict();
    expect(conflicts.map((c) => c.class)).toEqual(["duplicate-capture"]);
    const steps = (conflicts[0].fix as { steps: string[][] }).steps;
    expect(steps).toContainEqual(["git", "add", "-u", "--", ".rex/product"]);

    mergeBase();
    runSteps(steps);

    expect(namesAnywhere(area, dropped)).toEqual([]);
    expect(git("diff", "--name-only")).toBe("");
  });

  it("fails its validation step on a reference to the dropped id planted after the repair", async () => {
    const { dropped, folder, conflict } = await captureTwice();
    const steps = (conflict.fix as { steps: string[][] }).steps;
    mergeBase();
    runSteps(steps.slice(0, -1));

    const user = readdirSync(folder).find((f) => readFileSync(join(folder, f), "utf-8").includes("Use the widget"))!;
    const text = readFileSync(join(folder, user), "utf-8").replace(/^---\n/, `---\nblockedBy:\n  - "${dropped}"\n`);
    writeFileSync(join(folder, user), text);
    const [cmd, ...args] = steps[steps.length - 1];
    expect(cmd).toBe("rex");
    const run = spawnSync(process.execPath, [REX_CLI, ...args], { cwd: repo, encoding: "utf-8" });
    expect(run.status).toBe(1);
    expect(run.stdout).toContain(dropped);
  });
});

describe("allowlist-union on a real merge", { timeout: TEST_TIMEOUT_MS }, () => {
  // The shape of route-feature-gates.test.ts: both sides add one row after the same line.
  const gates = (...rows: string[]) => [
    "const GATED: ReadonlyArray<[path: string, feature: string]> = [",
    '  ["/api/rex/capture-ask", "sourcevision.ask"],',
    ...rows,
    "];",
    "",
  ].join("\n");
  const FEAT_ROW = '  ["/api/branch-health", "git.branchHealth"],';
  const MAIN_ROW = '  ["/api/hench/plan-queue", "hench.readyNext"],';

  /** Commit `start` on main, `feat` on a feat branch, `main` on main, and leave feat checked out. */
  function diverge(file: string, start: string, feat: string, main: string): void {
    write(file, start);
    commitAll("base");
    publishMain();
    git("checkout", "-q", "-b", "feat");
    write(file, feat);
    commitAll("feat adds");
    git("checkout", "-q", "main");
    write(file, main);
    commitAll("main adds");
    publishMain();
    git("checkout", "-q", "feat");
  }

  it("applies to this branch's copy and keeps both rows, ours first, writing nothing itself", async () => {
    diverge("gates.test.ts", gates(), gates(FEAT_ROW), gates(MAIN_ROW));

    const status = git("status", "--porcelain");
    const gitCalls: string[][] = [];
    const health = await collectBranchHealth(repo, {
      githubReads: false,
      exec: async (cmd: string, args: string[], opts: ExecOptions) => {
        if (cmd === "git") gitCalls.push(args);
        return exec(cmd, args, opts);
      },
    });
    const [conflict] = health.conflicts;
    expect(git("status", "--porcelain")).toBe(status);
    expect(conflict.class).toBe("allowlist-union");
    // No source conflict, so other worktrees are never listed or diffed.
    expect(gitCalls.some((args) => args.includes("worktree"))).toBe(false);

    mergeBase();
    runSteps([["git", "checkout", "--ours", "--", "gates.test.ts"]]);
    const patch = join(root, "fix.diff");
    writeFileSync(patch, (conflict.fix as { diff: string }).diff);
    runSteps([["git", "apply", patch]]);
    expect(readFileSync(join(repo, "gates.test.ts"), "utf-8")).toBe(gates(FEAT_ROW, MAIN_ROW));
  });

  it("lists an entry both sides added once, keeping ours then theirs (Hal's #930 F4 fixture)", async () => {
    const list = (...entries: string[]) => ["[", ...entries.map((e) => `  "${e}",`), '  "z"', "]", ""].join("\n");
    diverge("allow.json", list("a", "b"), list("a", "b", "shared", "mine"), list("a", "b", "shared", "theirs"));

    const [conflict] = await predict();
    expect(conflict.class).toBe("allowlist-union");

    mergeBase();
    runSteps([["git", "checkout", "--ours", "--", "allow.json"]]);
    const patch = join(root, "fix.diff");
    writeFileSync(patch, (conflict.fix as { diff: string }).diff);
    runSteps([["git", "apply", patch]]);
    expect(readFileSync(join(repo, "allow.json"), "utf-8")).toBe(list("a", "b", "shared", "mine", "theirs"));
  });

  it("is source when both sides add a code block", async () => {
    const fn = (name: string) => [`export function ${name}() {`, "  return 1;", "}"].join("\n");
    diverge("code.ts", "// start\n// end\n", `// start\n${fn("feat")}\n// end\n`, `// start\n${fn("main")}\n// end\n`);
    const [conflict] = await predict();
    expect(conflict).toMatchObject({ path: "code.ts", class: "source", fix: null });
  });

  it("is source when a side changes a base line", async () => {
    write("allow.txt", "alpha\nomega\n");
    commitAll("base");
    publishMain();
    git("checkout", "-q", "-b", "feat");
    write("allow.txt", "ALPHA-feat\nomega\n");
    commitAll("feat changes");
    git("checkout", "-q", "main");
    write("allow.txt", "ALPHA-main\nomega\n");
    commitAll("main changes");
    publishMain();
    git("checkout", "-q", "feat");

    const [conflict] = await predict();
    expect(conflict).toMatchObject({ class: "source", fix: null });
  });
});

describe("source conflicts and other worktrees", { timeout: TEST_TIMEOUT_MS }, () => {
  it("names the other local worktree whose branch changed the path, and not one that did not", async () => {
    write("src.ts", "one\ntwo\n");
    write("other.ts", "x\n");
    commitAll("base");
    publishMain();

    git("branch", "side");
    git("branch", "quiet");
    git("worktree", "add", "-q", join(root, "side"), "side");
    git("worktree", "add", "-q", join(root, "quiet"), "quiet");
    writeFileSync(join(root, "side", "src.ts"), "one\nTWO-side\n");
    execFileSync("git", ["commit", "-q", "-am", "side edits"], { cwd: join(root, "side"), stdio: "ignore" });
    writeFileSync(join(root, "quiet", "other.ts"), "y\n");
    execFileSync("git", ["commit", "-q", "-am", "quiet edits"], { cwd: join(root, "quiet"), stdio: "ignore" });

    git("checkout", "-q", "-b", "feat");
    write("src.ts", "one\nTWO-feat\n");
    commitAll("feat edits");
    git("checkout", "-q", "main");
    write("src.ts", "one\nTWO-main\n");
    commitAll("main edits");
    publishMain();
    git("checkout", "-q", "feat");

    const [conflict] = await predict();
    expect(conflict.class).toBe("source");
    expect(conflict.fix).toBeNull();
    // The path as git reports it: on Windows that is C:/… with long names, not tmpdir()'s RUNNER~1 form.
    const sidePath = execFileSync("git", ["rev-parse", "--show-toplevel"], { cwd: join(root, "side"), encoding: "utf-8" }).trim();
    expect(conflict.otherWorktrees).toEqual([{ path: sidePath, branch: "side" }]);
  });

  /** Real git, counting the per-worktree diffs (`git diff --name-only`). */
  function countingExec(): { run: (cmd: string, args: string[], opts: ExecOptions) => ReturnType<typeof exec>; diffs: () => number } {
    let diffs = 0;
    return {
      run: (cmd, args, opts) => {
        if (cmd === "git" && args.includes("diff") && args.includes("--name-only")) diffs++;
        return exec(cmd, args, opts);
      },
      diffs: () => diffs,
    };
  }

  /** feat and main conflict on src.ts; worktrees `side` (edits src.ts) and `quiet` (does not). */
  function twoWorktreesAndAConflict(): void {
    write("src.ts", "one\ntwo\n");
    write("other.ts", "x\n");
    commitAll("base");
    publishMain();
    for (const [branch, file, text] of [["side", "src.ts", "one\nTWO-side\n"], ["quiet", "other.ts", "y\n"]]) {
      git("branch", branch);
      git("worktree", "add", "-q", join(root, branch), branch);
      writeFileSync(join(root, branch, file), text);
      execFileSync("git", ["commit", "-q", "-am", `${branch} edits`], { cwd: join(root, branch), stdio: "ignore" });
    }
    git("checkout", "-q", "-b", "feat");
    write("src.ts", "one\nTWO-feat\n");
    commitAll("feat edits");
    git("checkout", "-q", "main");
    write("src.ts", "one\nTWO-main\n");
    commitAll("main edits");
    publishMain();
    git("checkout", "-q", "feat");
  }

  it("runs each worktree's diff once across requests, concurrent or not", async () => {
    twoWorktreesAndAConflict();
    const cache = new WorktreeDiffCache();
    const { run, diffs } = countingExec();
    const read = () => collectBranchHealth(repo, { githubReads: false, worktreeDiffs: cache, exec: run });

    const [first, second] = await Promise.all([read(), read()]);
    const third = await read();

    expect(diffs()).toBe(2);
    for (const health of [first, second, third]) {
      expect(health.conflicts[0].otherWorktrees.map((w) => w.branch)).toEqual(["side"]);
    }
  });

  it("diffs again when a worktree's branch tip moves, and never serves the old answer", async () => {
    twoWorktreesAndAConflict();
    const cache = new WorktreeDiffCache();
    const { run, diffs } = countingExec();
    const read = () => collectBranchHealth(repo, { githubReads: false, worktreeDiffs: cache, exec: run });
    await read();
    expect(diffs()).toBe(2);

    // quiet now edits src.ts too.
    writeFileSync(join(root, "quiet", "src.ts"), "one\nTWO-quiet\n");
    execFileSync("git", ["commit", "-q", "-am", "quiet edits src"], { cwd: join(root, "quiet"), stdio: "ignore" });

    const after = await read();
    expect(diffs()).toBe(3);
    expect(after.conflicts[0].otherWorktrees.map((w) => w.branch).sort()).toEqual(["quiet", "side"]);
  });

  it("diffs every worktree again when the base moves", async () => {
    twoWorktreesAndAConflict();
    const cache = new WorktreeDiffCache();
    const { run, diffs } = countingExec();
    const read = () => collectBranchHealth(repo, { githubReads: false, worktreeDiffs: cache, exec: run });
    await read();

    // main moves on (still conflicting with feat); the base commit is new.
    git("checkout", "-q", "main");
    write("other.ts", "z\n");
    commitAll("main moves");
    publishMain();
    git("checkout", "-q", "feat");

    const after = await read();
    expect(diffs()).toBe(4);
    expect(after.conflicts[0].otherWorktrees.map((w) => w.branch)).toEqual(["side"]);
  });
});

describe("prd-state on a real merge", { timeout: TEST_TIMEOUT_MS }, () => {
  it("stops at the check step, before git add, when the redone merge leaves conflict markers", async () => {
    write(".rex/changes/c/state.yaml", "items:\n  a: pending\n");
    commitAll("base");
    publishMain();
    git("checkout", "-q", "-b", "feat");
    write(".rex/changes/c/state.yaml", "items:\n  a: in_progress\n");
    commitAll("feat");
    git("checkout", "-q", "main");
    write(".rex/changes/c/state.yaml", "items:\n  a: completed\n");
    commitAll("main");
    publishMain();
    git("checkout", "-q", "feat");

    const [conflict] = await predict();
    expect(conflict.class).toBe("prd-state");
    const steps = (conflict.fix as { steps: string[][] }).steps;

    mergeBase();
    // No driver attribute here, so `checkout --merge` recreates the text
    // conflict, as an unresolvable rex-state row would: markers, exit 0.
    const checkAt = steps.findIndex((s) => s.includes("--check"));
    for (const [cmd, ...args] of steps.slice(0, checkAt)) {
      expect(spawnSync(cmd, args, { cwd: repo }).status).toBe(0);
    }
    const [cmd, ...args] = steps[checkAt];
    expect(spawnSync(cmd, args, { cwd: repo }).status).not.toBe(0);
    expect(checkAt).toBeLessThan(steps.findIndex((s) => s[1] === "add"));
    expect(git("diff", "--name-only", "--diff-filter=U")).toBe(".rex/changes/c/state.yaml");
  });
});

describe("generated on a real merge", { timeout: TEST_TIMEOUT_MS }, () => {
  it("is classed from web.generatedFiles and ordered after the other conflicts", async () => {
    write("gen/out.txt", "v1\n");
    write("a.txt", "a\n");
    commitAll("base");
    publishMain();
    git("checkout", "-q", "-b", "feat");
    write("gen/out.txt", "v-feat\n");
    write("a.txt", "a-feat\n");
    commitAll("feat");
    git("checkout", "-q", "main");
    write("gen/out.txt", "v-main\n");
    write("a.txt", "a-main\n");
    commitAll("main");
    publishMain();
    git("checkout", "-q", "feat");

    const health = await collectBranchHealth(repo, {
      githubReads: false,
      generatedFiles: [{ paths: ["gen/**"], command: ["node", "gen.mjs"] }],
      exec,
    });
    expect(health.conflicts.map((c) => [c.path, c.class])).toEqual([["a.txt", "source"], ["gen/out.txt", "generated"]]);
    expect(readdirSync(repo).sort()).toEqual([".git", "a.txt", "gen"]);
  });
});
