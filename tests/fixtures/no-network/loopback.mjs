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

/**
 * Where a `net.Socket#connect` call is going, from its arguments in any of
 * the forms node accepts (`(port, host)`, `(options)`, `(path)`, and net's own
 * normalized array). An IPC path is local; a host left out is localhost.
 *
 * @param {unknown[]} args
 * @returns {{ local: true } | { host: string, port?: string | number }}
 */
export function connectTarget(args) {
  const [first, second] = args;
  if (Array.isArray(first)) return connectTarget(first); // net's internal normalized form
  if (first !== null && typeof first === "object") {
    // net's rule: a truthy path is a pipe. http's agent passes `path: null`.
    if (first.path) return { local: true };
    return { host: first.host ?? first.hostname ?? "localhost", port: first.port };
  }
  if (typeof first === "string" && !/^\d+$/.test(first)) return { local: true }; // IPC path
  return { host: typeof second === "string" ? second : "localhost", port: first };
}

/** Whether a connect with these arguments stays off the network. */
export function isLocalConnect(args) {
  const target = connectTarget(args);
  return "local" in target || isLoopbackHost(target.host);
}

/** @param {string} url */
export function isLoopbackUrl(url) {
  try {
    return isLoopbackHost(new URL(url).hostname);
  } catch {
    return false;
  }
}
