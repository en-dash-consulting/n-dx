/**
 * Wait for a recorded process to exit, telling it apart from a process that
 * later reused its pid.
 *
 * `process.kill(pid, 0)` proves only that the number is in use. Windows hands
 * a freed pid to a new process quickly, so a pid-only wait can report a
 * process that exited as still running. Recording the process's identity while
 * it runs lets the wait accept a pid now held by a different process.
 *
 * The identity comes from the hub's own reader (`readProcessIdentity`, built
 * into packages/web/dist). An identity that cannot be read (null) is never
 * proof of exit: only a free pid, or a readable identity that differs from the
 * recorded one, is.
 */

import { readProcessIdentity } from "../../packages/web/dist/hub/process-identity.js";

const POLL_MS = 50;

/** Whether `pid` names a live process. EPERM means it exists but is not ours to signal. */
export function pidInUse(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === "EPERM";
  }
}

/**
 * Record `pid` with the identity of the process it names now. Call it while
 * the process runs; a null identity means only a free pid will count as exit.
 *
 * @param {number} pid
 * @param {{ readIdentity?: (pid: number) => Promise<string | null> }} [options]
 * @returns {Promise<{ pid: number, identity: string | null }>}
 */
export async function recordProcess(pid, { readIdentity = readProcessIdentity } = {}) {
  return { pid, identity: await readIdentity(pid) };
}

/** `promise`'s value, or null when `ms` runs out first. The timer is always cleared. */
async function withinMs(promise, ms) {
  let timer;
  const expired = new Promise((resolve) => {
    timer = setTimeout(() => resolve(null), ms);
  });
  try {
    return await Promise.race([promise, expired]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Wait until the recorded process is gone: its pid is free, or the pid is in
 * use by a process whose identity reads as a different, non-null value.
 *
 * The identity is read only while the pid is in use (on Windows each read
 * spawns PowerShell), and every read is cut off at the deadline.
 *
 * @param {{ pid: number, identity: string | null }} record - from {@link recordProcess}
 * @param {number} [timeoutMs]
 * @param {{ readIdentity?: (pid: number) => Promise<string | null> }} [options]
 * @returns {Promise<boolean>} true once the process is gone, false at the deadline
 */
export async function waitForRecordedExit(record, timeoutMs = 10_000, { readIdentity = readProcessIdentity } = {}) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (!pidInUse(record.pid)) return true;
    const left = deadline - Date.now();
    if (left <= 0) return false;
    if (record.identity !== null) {
      const now = await withinMs(readIdentity(record.pid), left);
      if (now !== null && now !== record.identity) return true;
    }
    const wait = Math.min(POLL_MS, deadline - Date.now());
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
  }
}
