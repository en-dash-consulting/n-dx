/**
 * Reading and killing the pids that `tests/fixtures/orphan-tree/preload.mjs`
 * records, safely.
 *
 * The writers use `writeFileSync`, so a read can land between the file's
 * creation and its write and see "". `Number("")` is 0, and `process.kill(0)`
 * signals the runner's whole process group on POSIX — so only a positive
 * integer is ever returned or signalled.
 */

import { readFileSync } from "node:fs";
import { vi } from "vitest";

function isPid(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

/** Wait until `file` holds a positive integer pid and return it. The caller removes the file. */
export async function waitForPidFile(
  file: string,
  { timeout, interval }: { timeout: number; interval: number },
): Promise<number> {
  return vi.waitFor(() => {
    // A missing file throws here, which retries.
    const text = readFileSync(file, "utf-8").trim();
    const pid = /^\d+$/.test(text) ? Number(text) : NaN;
    if (!isPid(pid)) throw new Error(`${file} does not hold a pid yet: ${JSON.stringify(text)}`);
    return pid;
  }, { timeout, interval });
}

type KillFn = (pid: number, signal: NodeJS.Signals) => unknown;

/**
 * Signal every pid. A pid already gone (ESRCH) is fine; any other failure is
 * reported once every pid has been attempted.
 */
export function killEach(
  pids: readonly number[],
  signal: NodeJS.Signals = "SIGKILL",
  killImpl: KillFn = (pid, sig) => process.kill(pid, sig),
): void {
  const failures: Error[] = [];
  for (const pid of pids) {
    if (!isPid(pid)) continue;
    try {
      killImpl(pid, signal);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ESRCH") continue;
      failures.push(new Error(`kill ${pid} ${signal}: ${(err as Error).message}`, { cause: err }));
    }
  }
  if (failures.length > 0) {
    throw new AggregateError(failures, `could not kill ${failures.map((f) => f.message).join("; ")}`);
  }
}
