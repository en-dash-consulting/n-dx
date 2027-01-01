/**
 * Centralized process execution abstraction.
 *
 * All child-process spawning within hench routes through this module.
 * The actual implementation lives in @n-dx/llm-client (foundation layer);
 * this file re-exports those helpers so existing hench consumers continue
 * to import from their familiar `../process/exec.js` path. Two of them do not
 * say that a signal ended git, so a `--keep-unsaved` run asks those again.
 *
 * @module hench/process/exec
 */

import { execStdout as readStdout, getCurrentHead as readHead } from "../prd/llm-gateway.js";
import type { ExecOptions } from "../prd/llm-gateway.js";
import { askAgain, carefulStop } from "./careful-stop.js";

/** Only for commands that can run twice. */
export function execStdout(cmd: string, args: string[], opts: ExecOptions): Promise<string> {
  return askAgain(() => readStdout(cmd, args, opts));
}

export function getCurrentHead(cwd: string): string | undefined {
  return readHead(cwd) ?? (carefulStop() ? readHead(cwd) : undefined);
}

export {
  exec,
  execShellCmd,
  getCurrentBranch,
  getWorktreeRoot,
  listWorktrees,
  isExecutableOnPath,
  spawnTool,
  spawnManaged,
  ProcessPool,
  ProcessLimitError,
} from "../prd/llm-gateway.js";

export type {
  GitWorktree,
  ExecResult,
  ExecOptions,
  SpawnToolOptions,
  SpawnToolResult,
  ManagedChild,
} from "../prd/llm-gateway.js";
