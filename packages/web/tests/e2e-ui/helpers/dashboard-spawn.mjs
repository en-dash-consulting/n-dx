/**
 * How a test starts a `web serve` it owns: as a child that watches this
 * process, so a test worker killed before its teardown (SIGKILL, a runner
 * timeout, a killed agent run) does not leave the server listening forever.
 *
 * Plain JavaScript so a stand-in parent in
 * `tests/integration/serve-parent-watch.test.ts` starts the server exactly
 * this way; `fixture-project.ts` (`startDashboard`) is the other caller.
 *
 * - `NDX_PARENT_PID` names this process, and the server's `serve` command
 *   installs `watchParentProcess` from it.
 * - The IPC channel is the death signal a recycled pid cannot fake. It sits on
 *   fd 3, after the three piped streams, and is unref'd so it never holds this
 *   process open. Nothing is sent over it.
 * - `NDX_PARENT_CHANNEL`, this pid again, marks that channel as this process's
 *   own. The server then stops on its close even while the pid still answers: a
 *   starter that died during the server's startup and is not reaped yet, or a
 *   reused pid. An inherited copy cannot pass for it: the watch removes both
 *   variables on read, and only a spawner that gives a channel sets the mark.
 * - `process.execPath`, never a bare `node`: a version-manager shim between
 *   this process and the server would be the server's parent, and the watch
 *   would ignore the pid (see `spawnManaged` in llm-client's `exec.ts`).
 * - Windows: `parentWatchSpawnOptions()` spawns outside this process's job
 *   object, or the server dies with it before it can stop its own children.
 *
 * @see packages/llm-client/src/parent-watch.ts
 */

import { spawn } from "node:child_process";
import { PARENT_CHANNEL_ENV, PARENT_PID_ENV, parentWatchSpawnOptions } from "@n-dx/llm-client";

/**
 * @param {string} webCli  path to `packages/web/dist/cli/index.js`
 * @param {string} dir     project directory to serve
 * @param {number} port
 * @param {{ cwd?: string, env?: NodeJS.ProcessEnv }} [opts]
 * @returns {import("node:child_process").ChildProcess}
 */
export function spawnDashboardServer(webCli, dir, port, opts = {}) {
  const self = String(process.pid);
  const child = spawn(process.execPath, [webCli, "serve", `--port=${port}`, dir], {
    cwd: opts.cwd,
    env: { ...(opts.env ?? process.env), [PARENT_PID_ENV]: self, [PARENT_CHANNEL_ENV]: self },
    stdio: ["pipe", "pipe", "pipe", "ipc"],
    windowsHide: true,
    ...parentWatchSpawnOptions(),
  });
  child.channel?.unref();
  return child;
}
