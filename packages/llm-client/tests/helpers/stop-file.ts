/**
 * Stopping a test's helper programs without signalling a recorded PID.
 *
 * Process-tree tests record a helper's PID, expect the code under test to kill
 * it, and used to SIGKILL that PID in cleanup in case it had not. By then the
 * PID may name another process: Windows reuses freed PIDs within seconds, and a
 * parallel test spawning short processes gets them. One such kill hit a
 * credential-store writer (CI jobs 145477423673, 150315381843, 152339813352).
 *
 * Instead each helper checks for a stop file in its own directory on every
 * tick and exits when it appears. Cleanup writes the file and waits for the
 * helper's progress to stop changing; no process outside the test is reachable.
 *
 * Twin of tests/helpers/stop-file.js, which serves the root suite.
 */

import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";

const STOP = "stop";
const STOPPED = "stopped";

/**
 * Source line for the start of a helper's tick: exits, after leaving a
 * `stopped` marker, once the test has written the stop file beside it.
 */
export function exitOnStopFile(): string {
  return (
    "if (require('fs').existsSync(require('path').join(__dirname, " + JSON.stringify(STOP) + "))) {" +
    " require('fs').writeFileSync(require('path').join(__dirname, " + JSON.stringify(STOPPED) + "), String(process.pid)); process.exit(0); }"
  );
}

/**
 * Writes the stop file into `dir`, then waits until a helper there has
 * stopped: it left the `stopped` marker, or `progress()` has not changed for
 * `quietMs` (a helper that was already dead). Throws when the helper still
 * makes progress at `deadlineMs`, so a leak is reported rather than hidden.
 */
export async function stopHelpers(
  dir: string,
  progress: () => unknown | Promise<unknown>,
  { quietMs, deadlineMs = 5000 }: { quietMs: number; deadlineMs?: number },
): Promise<void> {
  await writeFile(join(dir, STOP), "");
  const deadline = Date.now() + deadlineMs;
  let last = await progress();
  let quietSince = Date.now();
  while (Date.now() < deadline) {
    if (existsSync(join(dir, STOPPED))) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
    const now = await progress();
    if (now !== last) {
      last = now;
      quietSince = Date.now();
    } else if (Date.now() - quietSince >= quietMs) {
      return;
    }
  }
  throw new Error(`a helper in ${dir} still made progress ${deadlineMs} ms after its stop file was written`);
}
