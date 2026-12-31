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
 * inside that home. A hub that requires the token answers that anonymous
 * request 401; the token is then sent only after the product's own identity
 * check (`identifyOwnHub` in packages/core/web.js) shows the recorded pid to
 * be the only listener on the port. {@link stopSuiteHub} stops a proven hub
 * the way the product does, waits for every recorded process to exit without
 * signalling it, and signals a survivor only while its own confirm holds.
 * Anything else that answers is reported.
 */

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { request } from "node:http";
import { dirname, isAbsolute, join, relative } from "node:path";
import { identifyOwnHub } from "../../packages/core/web.js";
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
 * @property {(port: number, path: string, headers?: Record<string, string>) => Promise<LoopbackAnswer | null>} get
 * @property {(port: number, home: string) => Promise<{ ok: true, pid: number } | { ok: false, reason: string }>} identify
 *   The product's check that the hub `home` records is the only listener on `port`.
 * @property {(home: string, port: number) => { status: number | null, signal?: string | null, stderr?: string }} hubStop
 * @property {(pid: number, sig: string) => boolean} signal - False when the pid has already gone.
 * @property {(pid: number, timeoutMs: number) => Promise<boolean>} waitForExit
 */

/**
 * What a listener said: its status, and its body as JSON (null when it is not).
 *
 * @typedef {object} LoopbackAnswer
 * @property {number} status
 * @property {any} body
 */

/**
 * GET a loopback endpoint once, on a fresh connection. Null only when nothing
 * answered: the connection was refused, failed or timed out.
 *
 * No `fetch`: its pooled keep-alive sockets can be ones the hub already closed,
 * which would read as "not answering" here.
 *
 * @param {number} port
 * @param {string} path
 * @param {Record<string, string>} [headers]
 * @returns {Promise<LoopbackAnswer | null>}
 */
export function getLoopback(port, path, headers = {}) {
  return new Promise((resolve) => {
    const req = request({ host: "127.0.0.1", port, path, headers, agent: false, timeout: 2_000 }, (res) => {
      let text = "";
      res.setEncoding("utf-8");
      res.on("data", (chunk) => { text += chunk; });
      res.on("end", () => {
        let body = null;
        try { body = JSON.parse(text); } catch { body = null; } // not JSON is an answer too
        resolve({ status: res.statusCode ?? 0, body });
      });
      res.on("error", () => resolve(null));
    });
    req.on("timeout", () => req.destroy());
    req.on("error", () => resolve(null));
    req.end();
  });
}

/**
 * GET a loopback JSON endpoint once, on a fresh connection. The body of a 200,
 * null for anything else.
 *
 * @param {number} port
 * @param {string} path
 * @param {Record<string, string>} [headers]
 * @returns {Promise<any>}
 */
export async function getLoopbackJson(port, path, headers = {}) {
  const answer = await getLoopback(port, path, headers);
  return answer?.status === 200 ? answer.body : null;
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
const REAL_DEPS = {
  get: getLoopback,
  identify: (port, home) => identifyOwnHub(port, home),
  hubStop: runHubStop,
  signal: signalPid,
  waitForExit: waitForPidExit,
};

const HEALTH = "/api/hub/health";

/** The per-user token in `home`, or null when there is none. */
function readToken(home) {
  const path = join(home, "auth.token");
  return existsSync(path) ? readFileSync(path, "utf-8").trim() || null : null;
}

/** How `answer` from `port` reads in a report. */
function describeAnswer(port, answer, how) {
  const pid = answer.body?.pid;
  const body = answer.body === null ? "no JSON" : Number.isInteger(pid) ? `PID ${pid}` : "JSON without a pid";
  return `port ${port} answered ${how} with ${answer.status} (${body})`;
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
 * Health is asked without the token first: a hub that runs without one
 * answers with its pid, startedAt and registryPath, and a hub that requires
 * one answers 401. Only after a 401, and only when `hub.pid` names this port
 * and the product's identity check (`deps.identify`) accepts the recorded pid
 * as the sole listener on it, is health asked again with the token. Either
 * answer is then matched in full against the record. Any other answer is a
 * problem; only a port where nothing answers is silent.
 *
 * @param {string} home
 * @param {number} port
 * @param {TeardownDeps} [deps]
 * @returns {Promise<{ owned: boolean, record: ReturnType<typeof readHubRecord>, answering: boolean, problem: string | null, headers: Record<string, string> }>}
 *   `problem` is null for a proven hub and for a silent port. `headers` carry
 *   the token only for a hub proven through the identity check.
 */
export async function proveSuiteHub(home, port, deps = REAL_DEPS) {
  const record = readHubRecord(home);
  const refuse = (problem) => ({ owned: false, record, answering: true, problem, headers: {} });
  const judge = (health, headers) => {
    if (!record) return refuse(`PID ${health.pid} answers on port ${port} but ${home} has no readable hub.pid`);
    const problem = mismatch(home, port, record, health);
    return { owned: problem === null, record, answering: true, problem, headers: problem === null ? headers : {} };
  };

  const anonymous = await deps.get(port, HEALTH);
  if (!anonymous) return { owned: false, record, answering: false, problem: null, headers: {} };
  if (anonymous.status === 200 && Number.isInteger(anonymous.body?.pid)) return judge(anonymous.body, {});
  const asked = describeAnswer(port, anonymous, "without the token");
  if (anonymous.status !== 401) return refuse(asked);

  // A hub that requires the token: prove the listener before sending it.
  if (!record) return refuse(`${asked}, and ${home} has no readable hub.pid; no token sent`);
  if (record.port !== port) {
    return refuse(`${asked}; hub.pid records PID ${record.pid} on port ${record.port}, not port ${port}; no token sent`);
  }
  const own = await deps.identify(port, home);
  if (!own.ok) return refuse(`${asked}, not proven to be hub.pid's PID ${record.pid}: ${own.reason}; no token sent`);
  if (own.pid !== record.pid) return refuse(`${asked}; the identity check names PID ${own.pid}, not hub.pid's PID ${record.pid}; no token sent`);
  const token = readToken(home);
  if (!token) return refuse(`${asked}, and ${home} has no auth.token`);

  const headers = { "X-Ndx-Token": token };
  const credentialed = await deps.get(port, HEALTH, headers);
  if (!credentialed) return refuse(`${asked}, then did not answer with the token`);
  if (credentialed.status === 200 && Number.isInteger(credentialed.body?.pid)) return judge(credentialed.body, headers);
  return refuse(describeAnswer(port, credentialed, "with the token"));
}

/**
 * The project servers a proven hub on `port` lists now, each confirmed by
 * `/api/status` reporting its pid. `headers` are the proof's: the token goes
 * only to the ports a hub proven through the identity check names, as that
 * hub's own supervisor sends it.
 */
async function listProjectServers(port, headers, deps) {
  const answer = await deps.get(port, "/api/hub/projects", headers);
  const servers = [];
  for (const p of (answer?.status === 200 ? answer.body?.projects : null) ?? []) {
    if (typeof p.pid !== "number" || typeof p.port !== "number") continue;
    servers.push({
      pid: p.pid,
      label: `project server ${p.id} (PID ${p.pid}, port ${p.port})`,
      confirm: async () => {
        const status = await deps.get(p.port, "/api/status", headers);
        return status?.status === 200 && status.body?.server?.pid === p.pid;
      },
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
  const proof = await proveSuiteHub(home, port, deps);
  return proof.owned ? listProjectServers(port, proof.headers, deps) : [];
}

/** The recorded hub, confirmed only while {@link proveSuiteHub} proves that same record. */
function hubProcess(home, port, record, deps) {
  return {
    pid: record.pid,
    label: `hub (PID ${record.pid}, port ${port})`,
    confirm: async () => {
      const proof = await proveSuiteHub(home, port, deps);
      return proof.owned && proof.record.pid === record.pid && proof.record.startedAt === record.startedAt;
    },
  };
}

/**
 * Stop the hub of `home` on `port`, then make sure every process the suite
 * recorded has exited.
 *
 * 1. Only when the answer on `port` is proven to be this suite's hub are its
 *    project servers added to `recorded`; the proof is repeated just before
 *    `ndx hub stop` runs against `home`. Anything else that answers, whatever
 *    its status, is reported with the reason, and nothing is listed, stopped
 *    or signalled. Only a refused or timed-out connection reports nothing.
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
      for (const server of await listProjectServers(port, proof.headers, deps)) targets.set(server.pid, server);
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
