/**
 * Teardown for suites that start a hub: stop it, and signal nothing by a
 * recorded pid alone.
 *
 * Windows reuses a freed pid within seconds, and once a suite has stopped its
 * own hub another suite may listen on the same port. So nothing is listed,
 * stopped or signalled until the answer on the port is proven to be this
 * suite's hub ({@link proveSuiteHub}): the `hub.pid` record in the suite's
 * private home ({ pid, port, startedAt }) names the same port, and
 * `/api/hub/health` reports the same pid and startedAt and a registryPath
 * inside that home. {@link stopSuiteHub} stops a proven hub the way the
 * product does, waits for every recorded process to exit without signalling
 * it, and signals a survivor only while its own confirm holds. Anything else
 * is reported.
 */

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { request } from "node:http";
import { dirname, isAbsolute, join, relative } from "node:path";
import { CLI_PATH, DEFAULT_TIMEOUT, waitForPidExit, withHarnessEnv } from "./e2e-helpers.js";

/**
 * A process the suite started, with the check that proves a live pid is still it.
 *
 * @typedef {object} RecordedProcess
 * @property {number} pid
 * @property {string} label - Names it in a report.
 * @property {() => Promise<boolean>} confirm - True only when the process answering on its port is the one recorded.
 */

/**
 * The side effects teardown makes, injectable so a unit test can spy on them.
 *
 * @typedef {object} TeardownDeps
 * @property {(port: number, path: string, headers?: Record<string, string>) => Promise<any>} getJson
 * @property {(home: string, port: number) => { status: number | null, signal?: string | null, stderr?: string }} hubStop
 * @property {(pid: number, sig: string) => boolean} signal - False when the pid has already gone.
 * @property {(pid: number, timeoutMs: number) => Promise<boolean>} waitForExit
 */

/**
 * GET a loopback JSON endpoint once, on a fresh connection. Null for any failure.
 *
 * No `fetch`: its pooled keep-alive sockets can be ones the hub already closed,
 * which would read as "not answering" here.
 *
 * @param {number} port
 * @param {string} path
 * @param {Record<string, string>} [headers]
 * @returns {Promise<any>}
 */
export function getLoopbackJson(port, path, headers = {}) {
  return new Promise((resolve) => {
    const req = request({ host: "127.0.0.1", port, path, headers, agent: false, timeout: 2_000 }, (res) => {
      let text = "";
      res.setEncoding("utf-8");
      res.on("data", (chunk) => { text += chunk; });
      res.on("end", () => {
        if (res.statusCode !== 200) return resolve(null);
        try { resolve(JSON.parse(text)); } catch { resolve(null); }
      });
      res.on("error", () => resolve(null));
    });
    req.on("timeout", () => req.destroy());
    req.on("error", () => resolve(null));
    req.end();
  });
}

/** `ndx hub stop --port` against `home`. */
function runHubStop(home, port) {
  return spawnSync(process.execPath, [CLI_PATH, "hub", "stop", `--port=${port}`], {
    encoding: "utf-8",
    timeout: DEFAULT_TIMEOUT,
    windowsHide: true,
    ...withHarnessEnv({ env: { ...process.env, N_DX_HOME: home, NDX_HOME: "" } }),
  });
}

/** Send `sig` to `pid`; false when it has already gone. */
function signalPid(pid, sig) {
  try {
    process.kill(pid, sig);
    return true;
  } catch (error) {
    if (error?.code === "ESRCH") return false;
    throw error;
  }
}

/** @type {TeardownDeps} */
const REAL_DEPS = { getJson: getLoopbackJson, hubStop: runHubStop, signal: signalPid, waitForExit: waitForPidExit };

/** The per-user token headers for `home`'s hub, or none when it runs without one. */
function tokenHeaders(home) {
  const path = join(home, "auth.token");
  return existsSync(path) ? { "X-Ndx-Token": readFileSync(path, "utf-8").trim() } : {};
}

/**
 * The suite's own record of its hub, `<home>/hub.pid`, or null when it is
 * missing, unreadable or malformed.
 *
 * @param {string} home
 * @returns {{ pid: number, port: number, startedAt: string } | null}
 */
export function readHubRecord(home) {
  let record;
  try {
    record = JSON.parse(readFileSync(join(home, "hub.pid"), "utf-8"));
  } catch {
    return null; // missing or unreadable: there is no record to prove anything with
  }
  const { pid, port, startedAt } = record ?? {};
  if (!Number.isInteger(pid) || pid <= 0 || !Number.isInteger(port) || typeof startedAt !== "string") return null;
  return { pid, port, startedAt };
}

/** True when `path` is `home` or lies under it, compared as real paths. */
function insideHome(home, path) {
  if (typeof path !== "string") return false;
  let realHome, realDir;
  try {
    realHome = realpathSync(home);
    realDir = realpathSync(dirname(path));
  } catch {
    return false; // a path that does not resolve cannot be shown to be ours
  }
  const rel = relative(realHome, realDir);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

/** Why `health` is not the hub `record` names, or null when it is. */
function mismatch(home, port, record, health) {
  const answer = `PID ${health.pid} answers on port ${port} (started ${health.startedAt}, registry ${health.registryPath})`;
  const recorded = `hub.pid records PID ${record.pid} on port ${record.port} (started ${record.startedAt})`;
  if (record.port !== port) return `${recorded}, not port ${port}; ${answer}`;
  if (health.pid !== record.pid || health.startedAt !== record.startedAt) return `${recorded}; ${answer}`;
  if (!insideHome(home, health.registryPath)) return `${recorded}; ${answer}, outside ${home}`;
  return null;
}

/**
 * Whether the answer on `port` is this suite's hub, by the record in `home`.
 *
 * Health is asked without the token: pid, startedAt and registryPath are
 * public, and the token is not sent to a listener before it is proven ours.
 *
 * @param {string} home
 * @param {number} port
 * @param {TeardownDeps} [deps]
 * @returns {Promise<{ owned: boolean, record: ReturnType<typeof readHubRecord>, answering: boolean, problem: string | null }>}
 *   `problem` is null for a proven hub and for a silent port.
 */
export async function proveSuiteHub(home, port, deps = REAL_DEPS) {
  const record = readHubRecord(home);
  const health = await deps.getJson(port, "/api/hub/health");
  const answering = Number.isInteger(health?.pid);
  if (!answering) return { owned: false, record, answering, problem: null };
  if (!record) {
    return { owned: false, record, answering, problem: `PID ${health.pid} answers on port ${port} but ${home} has no readable hub.pid` };
  }
  const problem = mismatch(home, port, record, health);
  return { owned: problem === null, record, answering, problem };
}

/** The project servers a proven hub on `port` lists now, each confirmed by `/api/status` reporting its pid. */
async function listProjectServers(home, port, deps) {
  const headers = tokenHeaders(home);
  const body = await deps.getJson(port, "/api/hub/projects", headers);
  const servers = [];
  for (const p of body?.projects ?? []) {
    if (typeof p.pid !== "number" || typeof p.port !== "number") continue;
    servers.push({
      pid: p.pid,
      label: `project server ${p.id} (PID ${p.pid}, port ${p.port})`,
      confirm: async () => (await deps.getJson(p.port, "/api/status", headers))?.server?.pid === p.pid,
    });
  }
  return servers;
}

/**
 * The project servers `home`'s hub on `port` lists now, as recorded
 * processes. Empty unless the answer on `port` is proven to be that hub.
 *
 * @param {string} home
 * @param {number} port
 * @param {TeardownDeps} [deps]
 * @returns {Promise<RecordedProcess[]>}
 */
export async function hubProjectServers(home, port, deps = REAL_DEPS) {
  if (!(await proveSuiteHub(home, port, deps)).owned) return [];
  return listProjectServers(home, port, deps);
}

/** The recorded hub, confirmed only by a full match of the answer on `port` against `record`. */
function hubProcess(home, port, record, deps) {
  return {
    pid: record.pid,
    label: `hub (PID ${record.pid}, port ${port})`,
    confirm: async () => {
      const health = await deps.getJson(port, "/api/hub/health");
      return Number.isInteger(health?.pid) && mismatch(home, port, record, health) === null;
    },
  };
}

/**
 * Stop the hub of `home` on `port`, then make sure every process the suite
 * recorded has exited.
 *
 * 1. Only when the answer on `port` is proven to be this suite's hub are its
 *    project servers added to `recorded`; the proof is repeated just before
 *    `ndx hub stop` runs against `home`. Anything else answering is reported,
 *    and nothing is listed, stopped or signalled. A silent port reports nothing.
 * 2. The pid in `hub.pid`, when there is one, is a target to wait for. Every
 *    target gets `waitMs` to exit, unsignalled.
 * 3. A pid still alive is signalled only while its `confirm` holds. Otherwise
 *    it is reported, since it may be someone else's process by now.
 *
 * On a passing run the hub has already stopped and every pid is gone, so this
 * costs one refused connection.
 *
 * @param {object} opts
 * @param {string} opts.home - The suite's n-dx home (N_DX_HOME).
 * @param {number | undefined} opts.port - The hub's port.
 * @param {RecordedProcess[]} [opts.recorded] - Processes the suite saw while they ran.
 * @param {number} [opts.waitMs]
 * @param {TeardownDeps} [deps]
 * @returns {Promise<string[]>} One line per problem, also printed as a warning.
 */
export async function stopSuiteHub({ home, port, recorded = [], waitMs = 15_000 }, deps = REAL_DEPS) {
  const report = [];
  const targets = new Map(recorded.map((p) => [p.pid, p]));

  if (port) {
    const proof = await proveSuiteHub(home, port, deps);
    if (proof.record) targets.set(proof.record.pid, hubProcess(home, port, proof.record, deps));
    if (proof.owned) {
      for (const server of await listProjectServers(home, port, deps)) targets.set(server.pid, server);
      // Again, right before the stop: the hub may have gone and the port been taken since.
      const again = await proveSuiteHub(home, port, deps);
      if (again.owned) {
        const stop = deps.hubStop(home, port);
        if (stop.status !== 0) report.push(`ndx hub stop --port=${port} exited ${stop.status ?? stop.signal}: ${stop.stderr}`);
      } else if (again.problem) {
        report.push(`not this suite's hub, not stopped: ${again.problem}`);
      }
    } else if (proof.problem) {
      report.push(`not this suite's hub, nothing listed, stopped or signalled: ${proof.problem}`);
    }
  }

  const alive = await Promise.all([...targets.values()].map(async (p) => ((await deps.waitForExit(p.pid, waitMs)) ? null : p)));
  for (const p of alive) {
    if (!p) continue;
    if (!(await p.confirm())) {
      report.push(`${p.label} has not exited and did not answer as the process this suite started; not signalled`);
      continue;
    }
    if (deps.signal(p.pid, "SIGTERM") && !(await deps.waitForExit(p.pid, 5_000))) {
      if (await p.confirm()) deps.signal(p.pid, "SIGKILL");
      if (!(await deps.waitForExit(p.pid, 2_000))) report.push(`${p.label} survived SIGTERM and SIGKILL`);
    }
  }

  if (report.length > 0) console.warn(`stopSuiteHub(${home}):\n  ${report.join("\n  ")}`);
  return report;
}
