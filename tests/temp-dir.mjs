/**
 * Temp-directory teardown that survives Windows file locking: the one
 * implementation every test suite uses, root and package alike.
 *
 * A test that starts a process and then removes its temp directory races the
 * process's handles. Windows refuses to unlink a file or directory while any
 * handle to it is open, and a just-exited child's handles are released by the
 * kernel slightly after its exit is reported; virus scanners and the search
 * indexer open handles of their own on freshly written files. The assertions
 * pass and the test still fails, on cleanup:
 *
 *     Error: EBUSY: resource busy or locked, rmdir 'C:\...\Temp\ndx-port-zero-25sfaN'
 *
 * So: retry ({@link RM_RETRY}: `fs.rm` re-attempts on EBUSY, EPERM and
 * ENOTEMPTY), and when the handle is still held after the budget, warn rather
 * than fail, on Windows only and for those three lock codes only: the OS reaps
 * the temp directory anyway, and the test's verdict was already decided. Any
 * other error, and any error on POSIX, means something went wrong, so it
 * throws.
 *
 * Not for directories whose removal is under test, and not for a removal that
 * sets up the state a test checks: those must fail when the directory stays.
 * Spread {@link RM_RETRY} into such a call instead. A process's cwd is locked
 * outright on Windows, so spawn children with a cwd outside the directory you
 * will remove where you can; no retry budget outlasts a live process.
 *
 * tests/e2e/temp-dir-removal-policy.test.js holds test files that start
 * processes to this.
 */
import { rmSync } from "node:fs";
import { rm } from "node:fs/promises";

/** The retry budget: 10 retries, 100 ms apart. Spread into an `fs.rm` call. */
export const RM_RETRY = Object.freeze({ maxRetries: 10, retryDelay: 100 });

const OPTIONS = { recursive: true, force: true, ...RM_RETRY };

/**
 * The lock errors `fs.rm` retries that are worth only a warning on Windows.
 * Node also retries EMFILE and ENFILE, but those are not locks, so they throw.
 */
export const WINDOWS_LOCK_CODES = Object.freeze(["EBUSY", "EPERM", "ENOTEMPTY"]);

function outOfRetries(dir, err) {
  if (process.platform !== "win32" || !WINDOWS_LOCK_CODES.includes(err?.code)) throw err;
  console.warn(`[temp-dir] leaving ${dir} behind: ${err.message}`);
}

/**
 * Remove a test temp directory, retrying through Windows' transient locks.
 *
 * @param {string} dir
 * @returns {Promise<void>}
 */
export async function removeTempDir(dir) {
  try {
    await rm(dir, OPTIONS);
  } catch (err) {
    outOfRetries(dir, err);
  }
}

/**
 * {@link removeTempDir} for synchronous teardown.
 *
 * @param {string} dir
 */
export function removeTempDirSync(dir) {
  try {
    rmSync(dir, OPTIONS);
  } catch (err) {
    outOfRetries(dir, err);
  }
}
