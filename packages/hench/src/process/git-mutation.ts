/** Checked Git mutations for lifecycle operations that must preserve failures. */

import { devNull } from "node:os";
import { exec } from "./exec.js";
import type { ExecResult } from "./exec.js";
import { CommitNotLookedAtError, prepareConfinedHooks, type AfterCommit, type BeforeCommit, type HookRefused } from "../guard/git-hooks.js";
import { carefulStop, type GitCall, type GitKind } from "./careful-stop.js";

/**
 * Turn a failed structured Git result into the original command failure.
 *
 * `exec` synthesizes its message from stderr alone, but a pre-commit hook
 * runner or a signing helper usually prints its refusal on stdout — so an
 * stderr-silent failure reached the operator as "Command failed: git commit"
 * with no cause. When stdout carried the only reason, it is appended and the
 * original kept as `cause`.
 */
function gitMutationError(result: ExecResult): Error {
  const reported = result.stderr.trim() || result.stdout.trim();
  if (!result.error) return new Error(reported || "Git command failed");
  if (!reported || result.error.message.includes(reported)) return result.error;

  const separator = result.error.message.endsWith("\n") ? "" : "\n";
  const wrapped = new Error(`${result.error.message}${separator}${reported}`, {
    cause: result.error,
  });
  // Callers that branch on the exit code, or the signal, must still see it after the wrap.
  const { code, signal } = result.error as { code?: unknown; signal?: unknown };
  if (code !== undefined) Object.assign(wrapped, { code });
  if (signal) Object.assign(wrapped, { signal });
  return wrapped;
}

/**
 * `hooksPath` for a command that only reads, and so runs no hook. Confining
 * hooks for it would try the sandbox, which is logged in the project's folder.
 */
export const NO_HOOKS = devNull;

/**
 * Hooks can also be set in git's configuration, where `core.hooksPath` has no
 * say. These are the ones the commands here can start; a git without such hooks
 * ignores the settings.
 */
const NO_CONFIGURED_HOOKS = [
  "pre-commit", "prepare-commit-msg", "commit-msg", "post-commit", "post-rewrite", "pre-auto-gc",
  "post-index-change", "reference-transaction", "post-checkout",
].flatMap((event) => ["-c", `hook.${event}.enabled=false`]);

export interface CheckedGitOptions {
  /** An empty hooks directory: git runs no hook then, also none set in its configuration. */
  hooksPath?: string;
  /**
   * For a commit: looks at what it would hold, as the last thing before git
   * makes it. When it throws, there is no commit.
   */
  beforeCommit?: BeforeCommit;
  /**
   * For a commit: runs as soon as it is there, before the project's own
   * `post-commit` hook, whose output goes nowhere then. What it throws is
   * thrown after git ended, and the commit is there.
   */
  afterCommit?: AfterCommit;
  /** For a commit with one of the two above. */
  hookRefused?: HookRefused;
  /** Output limit in bytes, for a list that can pass exec's default. */
  maxBuffer?: number;
  /** Text for the command's stdin. */
  input?: string;
}

/**
 * Execute Git and reject when the command did not complete successfully.
 *
 * Repository hooks run, as they would for a human commit. When the run has
 * an OS sandbox, each hook git starts is re-executed inside it (see
 * `guard/git-hooks.ts`): `commit` and `merge` run the commit hooks, and any
 * index or ref write can run `post-index-change` or `reference-transaction`,
 * so every command here goes through the same path. With the sandbox off or
 * unavailable the hooks run unconfined, which the run's posture line reports.
 *
 * With `--keep-unsaved` a signal stops a commit that runs hooks and lets no
 * other one start, and another command it ended runs again (`careful-stop.ts`).
 */
export async function execCheckedGit(
  projectDir: string,
  args: string[],
  timeout: number,
  env?: NodeJS.ProcessEnv,
  opts: CheckedGitOptions = {},
): Promise<ExecResult> {
  const run = (call?: GitCall): Promise<ExecResult> => runCheckedGit(projectDir, args, timeout, env, opts, call);
  const kind: GitKind = args[0] === "commit" ? (opts.hooksPath === undefined ? "hooks" : "once")
    : args[0] === "stash" ? "once" : "repeatable";
  return carefulStop()?.git(kind, run) ?? run();
}

/**
 * `env` so that neither git nor a git command in its hooks starts the automatic
 * clean-up when git has an index of its own. The clean-up would take that one
 * for the real index, and delete what is only staged there. One that a hook
 * starts itself deletes nothing for its age. In the environment, because the
 * hook wrappers put the caller's settings back, `-c` ones left out.
 */
function withoutCleanUp(env: NodeJS.ProcessEnv | undefined): NodeJS.ProcessEnv | undefined {
  if (!env?.GIT_INDEX_FILE) return env;
  const settings = [env.GIT_CONFIG_PARAMETERS, "'maintenance.auto=false'", "'gc.auto=0'", "'gc.pruneExpire=never'"];
  return { ...env, GIT_CONFIG_PARAMETERS: settings.filter(Boolean).join(" ") };
}

async function runCheckedGit(
  projectDir: string,
  args: string[],
  timeout: number,
  callerEnv: NodeJS.ProcessEnv | undefined,
  opts: CheckedGitOptions,
  call: GitCall | undefined,
): Promise<ExecResult> {
  const env = withoutCleanUp(callerEnv);
  const hooks = opts.hooksPath === undefined
    ? await prepareConfinedHooks(projectDir, {
      ...(env?.GIT_INDEX_FILE ? { env } : {}), beforeCommit: opts.beforeCommit, afterCommit: opts.afterCommit, hookRefused: opts.hookRefused,
    })
      .catch((err: unknown) => { throw opts.beforeCommit ? new CommitNotLookedAtError(err) : err; })
    : undefined;
  const hooksPath = opts.hooksPath ?? hooks?.hooksPath;
  try {
    const argv = hooksPath === undefined ? args : [
      "-c", `core.hooksPath=${hooksPath}`, ...(opts.hooksPath === undefined ? [] : NO_CONFIGURED_HOOKS), ...args,
    ];
    const run = (): Promise<ExecResult> => exec("git", argv, {
      cwd: projectDir, timeout, env,
      ...(opts.maxBuffer === undefined ? {} : { maxBuffer: opts.maxBuffer }),
      ...(opts.input === undefined ? {} : { input: opts.input }),
      ...call,
    });
    const result = await (hooks?.answering?.(run) ?? run());
    if (!result.launched || result.exitCode !== 0) {
      throw gitMutationError(result);
    }
    return result;
  } finally {
    hooks?.dispose();
  }
}

/** Execute a Git mutation and reject when Git did not complete it. */
export async function execGitMutation(
  projectDir: string,
  args: string[],
  timeout: number,
  env?: NodeJS.ProcessEnv,
  opts?: CheckedGitOptions,
): Promise<void> {
  await execCheckedGit(projectDir, args, timeout, env, opts);
}
