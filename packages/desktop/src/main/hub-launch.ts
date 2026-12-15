/**
 * Start a hub through the supported path, `ndx start <dir>`, when none runs.
 *
 * The only module in the desktop that touches `node:child_process`
 * (packages/core/child-process-allowlist.json). The child is detached into its
 * own process group with no stdio and unref'd, so neither quitting the app nor
 * a signal to its group reaches it: `ndx start` brings the hub up, registers
 * the project and exits, and the hub it leaves behind belongs to the user, not
 * to the app.
 *
 * Called only after `hub.pid` was found naming no live hub — `ndx start` may
 * replace a hub it judges stale, and the desktop must never be the reason a
 * live one is replaced.
 */

import { spawn } from "node:child_process";

export interface StartHubRequest {
  ndxBin: string;
  projectDir: string;
  /** Passed as `--port=<n>` when the launch asked for a specific hub port. */
  port: number | null;
}

export function startHubArgs({ projectDir, port }: StartHubRequest): string[] {
  return ["start", ...(port === null ? [] : [`--port=${port}`]), projectDir];
}

/** Resolves once the process has started; rejects when it cannot (no such binary). */
export function startHubDetached(request: StartHubRequest): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(request.ndxBin, startHubArgs(request), {
      cwd: request.projectDir,
      detached: true,
      stdio: "ignore",
      windowsHide: true,
    });
    child.once("error", reject);
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
  });
}
