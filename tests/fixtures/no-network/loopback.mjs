/**
 * What the test harness counts as "not the network": localhost, 127.0.0.0/8
 * and ::1. One definition, shared by the fetch recorder that spawned CLIs load
 * (`fetch-recorder.mjs`) and the unit-tier guard that runs in each test worker
 * (`tests/unit-tier-guard.mjs`), so the two can never disagree about a host.
 */

/** @param {string | undefined | null} host  A hostname or IP, brackets optional. */
export function isLoopbackHost(host) {
  if (host === undefined || host === null || host === "") return false;
  const h = String(host).toLowerCase();
  return h === "localhost" || h === "::1" || h === "[::1]" || /^127(\.\d{1,3}){3}$/.test(h);
}

/** @param {string} url */
export function isLoopbackUrl(url) {
  try {
    return isLoopbackHost(new URL(url).hostname);
  } catch {
    return false;
  }
}
