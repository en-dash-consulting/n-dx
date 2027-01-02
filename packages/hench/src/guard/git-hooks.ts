/**
 * OS confinement for the repository hooks that hench's own git commands run.
 *
 * Hench's lifecycle commits, staging and stashes run in the hench process,
 * outside the tool sandbox, and they run the repository's hooks as a human
 * commit would. Those hook scripts live in the checkout (`.husky/`, a
 * configured `core.hooksPath`), which the agent can edit, so hench confines
 * them rather than skipping them: git itself runs as before (it can sign, and
 * it writes `.git`), while every hook it would start is reached through a
 * generated wrapper that re-executes the real hook inside the OS sandbox.
 *
 * The hook's policy (`git-hook` kind): read-write to the project, the git
 * common directory of a linked worktree and a private scratch directory;
 * read-only to the toolchain and to hench's own state and the operator's local
 * config; no credential directories; the tool network setting (`loopback`
 * unless the operator set `sandbox.network` to `none`, or to `allow`, which a
 * hook that fetches needs). On Linux `loopback` is a private per-run loopback
 * that reaches no host listener; on macOS it reaches every listener on the
 * host's loopback, the accepted trade-off. The PRD stays writable because the commit stages PRD files hench
 * wrote and a formatter hook may rewrite staged files.
 *
 * When the operator turned the sandbox off, or the host has no backend, no
 * wrapper is made and hooks run unconfined; the run's posture line says so.
 *
 * A caller can also look at a commit before git makes it ({@link BeforeCommit}).
 * Git builds the commit from the index right after `pre-commit`, and runs the
 * script in the hooks folder after the hooks its configuration names. So the
 * look is the last thing in the `pre-commit` wrapper, and then there are
 * wrappers without a sandbox too. The wrapper asks this process, which has what
 * the look needs, through files in its own folder, and waits for the answer.
 *
 * It can also do something as soon as the commit is there ({@link AfterCommit}),
 * before the project's `post-commit` hook runs. That wrapper asks the same way,
 * but never stops anything, and what the hook prints goes nowhere: a program it
 * leaves in the background would hold git's output open.
 *
 * @module
 */

import {
  accessSync, constants, existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { exec, getGitCommonDir, nodeToolchainRoots, wrapInSandbox } from "../prd/llm-gateway.js";
import type { SandboxPolicy } from "../prd/llm-gateway.js";
import { gitConfigReadRoots } from "./git-config-roots.js";
import { resolveSandboxPosture } from "./sandbox.js";
import type { CreateToolSandboxOptions } from "./sandbox.js";

/**
 * Looks at the index, by path, a commit is about to be made from, and may
 * change it. Throws to keep git from making the commit.
 */
export type BeforeCommit = (indexFile: string) => Promise<void>;

/**
 * Runs once git made the commit, before the project's `post-commit` hook. What
 * it throws is thrown after git ended: the commit is there all the same.
 */
export type AfterCommit = () => Promise<void>;

/**
 * Told which hook of the project's hooks folder refused the commit, which git
 * does not say. One set in git's configuration runs past the wrappers.
 */
export type HookRefused = (name: string) => void;

/** What a caller does around a commit. */
export interface CommitSteps {
  beforeCommit?: BeforeCommit | undefined;
  afterCommit?: AfterCommit | undefined;
  hookRefused?: HookRefused | undefined;
}

/** The look at a commit could not be set up or answered, so git made none. What a look itself throws is not this. */
export class CommitNotLookedAtError extends Error {
  override readonly name = "CommitNotLookedAtError";

  constructor(cause: unknown) {
    super(`the commit could not be looked at: ${(cause as Error).message}`, { cause });
  }
}

/** What the wrapper says when it gives up by itself. */
const GAVE_UP = "n-dx could not check what this commit would hold";

/** How often this process looks for the wrapper's question. */
const ASKED_EVERY_MS = 20;
/** How often the wrapper looks for the answer, ten times a second, before it gives up. */
const ANSWER_TRIES = 2_400;
/** The same for the wrapper of `post-commit`, which goes on then. */
const AFTER_TRIES = 100;

/** Hooks for one git command, each re-executed inside the sandbox when there is one. */
export interface ConfinedHooks {
  /** Directory to pass as `-c core.hooksPath=<dir>` before the subcommand. */
  readonly hooksPath: string;
  /** Names of the hooks that were wrapped. */
  readonly hooks: readonly string[];
  /**
   * Runs git and answers its wrappers meanwhile. Throws what the look or the
   * step after the commit threw, or a {@link CommitNotLookedAtError} when the
   * `pre-commit` wrapper got no answer. Absent when nobody asked for either.
   */
  answering?<T extends { exitCode: number | null; stderr: string }>(git: () => Promise<T>): Promise<T>;
  /** Remove the wrapper and scratch directories. Safe to call more than once. */
  dispose(): void;
}

function realOr(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

function isOutside(parent: string, child: string): boolean {
  const rel = relative(parent, child);
  return rel.startsWith("..") || resolve(parent, rel) !== child;
}

/** Single-quote a word for POSIX `sh`. */
function shQuote(word: string): string {
  return `'${word.replace(/'/g, `'\\''`)}'`;
}

/** The hooks directory git would use here, honouring `core.hooksPath`. */
async function resolveHooksDir(projectDir: string): Promise<string | null> {
  const result = await exec("git", ["rev-parse", "--git-path", "hooks"], { cwd: projectDir, timeout: 10_000 });
  const out = result.stdout.trim();
  if (!result.launched || result.exitCode !== 0 || !out) return null;
  return realOr(resolve(projectDir, out));
}

/** Executable hook files in a hooks directory, as git would run them. */
function executableHooks(hooksDir: string): string[] {
  let names: string[];
  try {
    names = readdirSync(hooksDir);
  } catch {
    return [];
  }
  return names.filter((name) => {
    if (name.endsWith(".sample")) return false;
    const path = join(hooksDir, name);
    try {
      if (!statSync(path).isFile()) return false;
      accessSync(path, constants.X_OK);
      return true;
    } catch {
      return false;
    }
  });
}

/**
 * Whether git would run a `pre-commit` hook here, from the hooks folder or from
 * its own configuration. When git cannot say, it counts as one.
 */
export async function hasPreCommitHook(projectDir: string): Promise<boolean> {
  const hooksDir = await resolveHooksDir(projectDir);
  if (!hooksDir || executableHooks(hooksDir).includes("pre-commit")) return true;
  const named = await exec("git", ["config", "-z", "--get-regexp", "^hook\\..*\\.event$"], { cwd: projectDir, timeout: 10_000 });
  // Git answers 1 when nothing matches.
  if (!named.launched || (named.exitCode !== 0 && named.exitCode !== 1)) return true;
  return named.stdout.split("\0").some((entry) => entry.slice(entry.indexOf("\n") + 1) === "pre-commit");
}

/** A path as `sh` takes it, on Windows too. */
const shPath = (path: string): string => process.platform === "win32" ? path.replaceAll("\\", "/") : path;

/** What the wrappers' questions are called, by what they ask for. */
const LOOK = "look-", MADE = "made-";
/** What a wrapper leaves when its hook refused, before the hook's name. */
const REFUSED = "refused-";
/** The hooks that can refuse a commit. */
const REFUSING = ["pre-commit", "prepare-commit-msg", "commit-msg"];

/** `ask` of a wrapper: asks the process that started git, and waits for its answer. It fails when there is none. */
function askScript(wrapperDir: string, kind: string, tries: number): string[] {
  const dir = shQuote(shPath(wrapperDir));
  return [
    `question=${dir}/${kind}$$`,
    "ask() {",
    `  printf '%s' "$GIT_INDEX_FILE" > "$question.part" && mv "$question.part" "$question.ask" || return 1`,
    "  tries=0",
    `  while [ ! -e "$question.answer" ]; do`,
    "    tries=$((tries + 1))",
    `    [ -d ${dir} ] && [ "$tries" -le ${tries} ] || return 1`,
    "    sleep 0.1 2>/dev/null || { sleep 1; tries=$((tries + 9)); }",
    "  done",
    `  answer=$(cat "$question.answer")`,
    "}",
  ];
}

/** The end of the `pre-commit` wrapper: no commit without a yes. */
const lookScript = (wrapperDir: string): string[] => [
  ...askScript(wrapperDir, LOOK, ANSWER_TRIES),
  `ask || { echo '${GAVE_UP}' >&2; exit 1; }`,
  `[ "$answer" = yes ] || exit 1`,
];

/** The start of the `post-commit` wrapper: it goes on whatever the answer is, and without one. */
const madeScript = (wrapperDir: string): string[] => [
  "exec >/dev/null 2>&1", ...askScript(wrapperDir, MADE, AFTER_TRIES), "ask",
];

/** Answer every question of the wrappers in `dir` for as long as `git` runs. */
async function answerWhile<T extends { exitCode: number | null; stderr: string }>(
  dir: string, { beforeCommit: look, afterCommit, hookRefused }: CommitSteps, git: () => Promise<T>,
): Promise<T> {
  let isOver = false;
  let failure: { cause: unknown } | undefined, failureAfter: { cause: unknown } | undefined;
  const reply = (asked: string, word: string): void => {
    writeFileSync(`${asked}.part`, word);
    renameSync(`${asked}.part`, asked.replace(/\.ask$/, ".answer"));
  };
  const goOn = async (name: string): Promise<void> => {
    const asked = join(dir, name);
    rmSync(asked);
    try {
      await afterCommit?.();
    } catch (cause) {
      failureAfter ??= { cause };
    }
    // The project's own hook does not wait for what failed here.
    reply(asked, "yes");
  };
  const answer = async (name: string): Promise<void> => {
    const asked = join(dir, name);
    let word = "yes";
    let isLooking = false;
    try {
      const indexFile = readFileSync(asked, "utf-8");
      rmSync(asked);
      isLooking = true;
      await look?.(indexFile);
    } catch (cause) {
      failure ??= { cause: isLooking ? cause : new CommitNotLookedAtError(cause) };
      word = "no";
    }
    if (isOver) throw new Error("git ended before the check was done");
    reply(asked, word);
  };
  const answers = (async () => {
    while (!isOver) {
      for (const name of readdirSync(dir)) if (name.endsWith(".ask")) await (name.startsWith(MADE) ? goOn(name) : answer(name));
      await delay(ASKED_EVERY_MS);
    }
  })().catch((cause: unknown) => {
    // The wrapper gets no answer then, and refuses.
    failure ??= { cause: new CommitNotLookedAtError(cause) };
  });
  let result: T;
  try {
    result = await git();
  } finally {
    isOver = true;
    await answers;
  }
  if (failure && result.exitCode !== 0) throw failure.cause;
  if (result.exitCode !== 0 && result.stderr.includes(GAVE_UP)) {
    throw new CommitNotLookedAtError(new Error("the commit hook could not ask n-dx, or got no answer"));
  }
  if (failureAfter) throw failureAfter.cause;
  // Not when git was ended by a signal, which ends the hook as well.
  if (result.exitCode) for (const name of REFUSING) if (existsSync(join(dir, `${REFUSED}${name}`))) hookRefused?.(name);
  return result;
}

/**
 * Prepare confined hooks for one git command run in `projectDir`, or return
 * null when there is nothing to confine: the sandbox is off or unavailable,
 * the hooks directory cannot be resolved, or it holds no executable hook.
 * With `beforeCommit` there is always a wrapper for `pre-commit`, with
 * `afterCommit` one for `post-commit`, and without a sandbox the wrappers run
 * the hooks as git would.
 *
 * The wrappers live in their own directory, outside the sandbox's writable
 * roots, so a confined hook cannot rewrite the wrapper git starts next.
 * Each wrapper restores the caller's `GIT_CONFIG_PARAMETERS` before it runs
 * the hook, so git commands inside the hook see the repository's own hooks
 * path and run any nested hook directly — still inside the same sandbox.
 */
export async function prepareConfinedHooks(
  projectDir: string,
  options: CreateToolSandboxOptions & CommitSteps = {},
): Promise<ConfinedHooks | null> {
  const { beforeCommit, afterCommit, hookRefused } = options;
  const asks = beforeCommit !== undefined || afterCommit !== undefined;
  const { posture, setting, backend } = resolveSandboxPosture(projectDir, options);
  const isConfined = posture.state === "confined";
  if (!isConfined && !asks) return null;

  const hooksDir = await resolveHooksDir(projectDir);
  if (!hooksDir) {
    if (asks) throw new Error("git could not say where its hooks are");
    return null;
  }
  const hooks = executableHooks(hooksDir);
  if (hooks.length === 0 && !asks) return null;

  const env = options.env ?? process.env;
  const home = realOr(homedir());
  const realProject = realOr(projectDir);
  const readOnlyRoots = [
    ...nodeToolchainRoots(env).map(realOr),
    ...gitConfigReadRoots(home),
  ];
  if (isOutside(realProject, hooksDir)) readOnlyRoots.push(hooksDir);
  const readWriteRoots: string[] = [];
  const common = getGitCommonDir(realProject);
  if (common) {
    const realCommon = realOr(common);
    if (isOutside(realProject, realCommon)) readWriteRoots.push(realCommon);
  }

  const wrapperDir = realOr(mkdtempSync(join(tmpdir(), "hench-hooks-")));
  let tmpDir: string;
  try {
    tmpDir = realOr(mkdtempSync(join(tmpdir(), "hench-hook-sbx-")));
  } catch (err) {
    rmSync(wrapperDir, { recursive: true, force: true });
    throw err;
  }

  let disposed = false;
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    rmSync(wrapperDir, { recursive: true, force: true });
    rmSync(tmpDir, { recursive: true, force: true });
  };

  try {
    const policy: SandboxPolicy = {
      kind: "git-hook",
      projectDir: realProject,
      tmpDir,
      network: setting.toolNetwork,
      homeDir: home,
      readOnlyRoots,
      readWriteRoots,
    };
    const callerConfig = env.GIT_CONFIG_PARAMETERS;
    const restoreConfig = callerConfig === undefined
      ? "unset GIT_CONFIG_PARAMETERS"
      : `GIT_CONFIG_PARAMETERS=${shQuote(callerConfig)}; export GIT_CONFIG_PARAMETERS`;
    /** The lines that run a hook of the project's in place of the shell they are in. */
    const runHook = (name: string): string[] => {
      const path = join(hooksDir, name);
      if (!isConfined) return [restoreConfig, `exec ${shQuote(shPath(path))} "$@"`];
      const inv = wrapInSandbox(path, [], policy, backend);
      // npm's cache and logs default to the home directory, which the hook
      // cannot write; give it the scratch directory instead.
      const hookEnv: Record<string, string> = { ...inv.env, npm_config_cache: join(tmpDir, "npm-cache") };
      const exports = Object.entries(hookEnv).map(([k, v]) => `${k}=${shQuote(v)}; export ${k}`);
      return [restoreConfig, ...exports, `exec ${[inv.file, ...inv.args].map(shQuote).join(" ")} "$@"`];
    };
    /** The same in a shell of its own, which ends the wrapper when the hook fails. */
    const runOrStop = (name: string): string[] => {
      const note = hookRefused ? `: > ${shQuote(shPath(join(wrapperDir, `${REFUSED}${name}`)))}; ` : "";
      return ["(", ...runHook(name), `) || { code=$?; ${note}exit "$code"; }`];
    };
    const write = (name: string, lines: readonly string[]): void => {
      const path = join(wrapperDir, name);
      writeFileSync(path, ["#!/bin/sh", ...lines, ""].join("\n"), { mode: 0o700 });
      // Git passes over a hook it may not run, as in a temp folder that allows no programs.
      if (asks) accessSync(path, constants.X_OK);
    };
    for (const name of hooks) write(name, hookRefused && REFUSING.includes(name) ? runOrStop(name) : runHook(name));
    if (beforeCommit) {
      write("pre-commit", [...(hooks.includes("pre-commit") ? runOrStop("pre-commit") : []), ...lookScript(wrapperDir)]);
    }
    if (afterCommit) {
      write("post-commit", [...madeScript(wrapperDir), ...(hooks.includes("post-commit") ? runHook("post-commit") : ["exit 0"])]);
    }
  } catch (err) {
    dispose();
    throw err;
  }

  return {
    hooksPath: wrapperDir,
    hooks,
    ...(asks ? { answering: (git) => answerWhile(wrapperDir, options, git) } : {}),
    dispose,
  };
}
