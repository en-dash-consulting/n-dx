/**
 * Teardown for suites that start a hub: stop it, and signal nothing by a
 * recorded pid alone.
 *
 * Windows reuses a freed pid within seconds, so by teardown a pid recorded
 * earlier in the suite may name a parallel test's process. {@link stopSuiteHub}
 * therefore stops the hub the way the product does, waits for every recorded
 * process to exit without signalling it, and signals a survivor only when it
 * answers on its own port with the recorded pid. Anything else is reported.
 */

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { CLI_PATH, DEFAULT_TIMEOUT, waitForPidExit, withHarnessEnv } from "./e2e-helpers.js";

/**
 * A process the suite started, with the check that proves a live pid is still it.
 *
 * @typedef {object} RecordedProcess
 * @property {number} pid
 * @property {string} label - Names it in a report.
 * @property {() => Promise<boolean>} confirm - True only when the process answering on its port reports this pid.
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

/** The per-user token headers for `home`'s hub, or none when it runs without one. */
function tokenHeaders(home) {
  const path = join(home, "auth.token");
  return existsSync(path) ? { "X-Ndx-Token": readFileSync(path, "utf-8").trim() } : {};
}

/**
 * The project servers `home`'s hub on `port` lists now, as recorded processes
 * confirmed by `GET /api/status` reporting the same pid. Empty when the hub
 * does not answer.
 *
 * @param {string} home
 * @param {number} port
 * @returns {Promise<RecordedProcess[]>}
 */
export async function hubProjectServers(home, port) {
  const headers = tokenHeaders(home);
  const body = await getLoopbackJson(port, "/api/hub/projects", headers);
  const servers = [];
  for (const p of body?.projects ?? []) {
    if (typeof p.pid !== "number" || typeof p.port !== "number") continue;
    servers.push({
      pid: p.pid,
      label: `project server ${p.id} (PID ${p.pid}, port ${p.port})`,
      confirm: async () => (await getLoopbackJson(p.port, "/api/status", headers))?.server?.pid === p.pid,
    });
  }
  return servers;
}

/** The hub as a recorded process, confirmed by its health endpoint reporting `pid`. */
function hubProcess(home, port, pid) {
  return {
    pid,
    label: `hub (PID ${pid}, port ${port})`,
    confirm: async () => (await getLoopbackJson(port, "/api/hub/health", tokenHeaders(home)))?.pid === pid,
  };
}

/** Send `signal` to `pid`; false when it has already gone. */
function signal(pid, sig) {
  try {
    process.kill(pid, sig);
    return true;
  } catch (error) {
    if (error?.code === "ESRCH") return false;
    throw error;
  }
}

/**
 * Stop the hub of `home` on `port`, then make sure every process the suite
 * recorded has exited.
 *
 * 1. When the hub answers on `port`, its project servers are added to
 *    `recorded` and `ndx hub stop` runs against `home`. Only then: with the hub
 *    silent, `hub stop` falls back to the pid in `hub.pid`, which may be stale.
 * 2. Every recorded pid gets `waitMs` to exit, unsignalled.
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
 * @returns {Promise<string[]>} One line per process left running, also printed as a warning.
 */
export async function stopSuiteHub({ home, port, recorded = [], waitMs = 15_000 }) {
  const report = [];
  const targets = new Map(recorded.map((p) => [p.pid, p]));

  const pidFile = join(home, "hub.pid");
  if (port && existsSync(pidFile)) {
    const pid = JSON.parse(readFileSync(pidFile, "utf-8"))?.pid;
    if (Number.isInteger(pid) && pid > 0) targets.set(pid, hubProcess(home, port, pid));
  }

  const health = port ? await getLoopbackJson(port, "/api/hub/health", tokenHeaders(home)) : null;
  if (Number.isInteger(health?.pid)) {
    for (const server of await hubProjectServers(home, port)) targets.set(server.pid, server);
    targets.set(health.pid, hubProcess(home, port, health.pid));
    const stop = spawnSync(process.execPath, [CLI_PATH, "hub", "stop", `--port=${port}`], {
      encoding: "utf-8",
      timeout: DEFAULT_TIMEOUT,
      windowsHide: true,
      ...withHarnessEnv({ env: { ...process.env, N_DX_HOME: home, NDX_HOME: "" } }),
    });
    if (stop.status !== 0) report.push(`ndx hub stop --port=${port} exited ${stop.status ?? stop.signal}: ${stop.stderr}`);
  }

  const alive = await Promise.all([...targets.values()].map(async (p) => ((await waitForPidExit(p.pid, waitMs)) ? null : p)));
  for (const p of alive) {
    if (!p) continue;
    if (!(await p.confirm())) {
      report.push(`${p.label} has not exited and did not answer as the process this suite started; not signalled`);
      continue;
    }
    if (signal(p.pid, "SIGTERM") && !(await waitForPidExit(p.pid, 5_000))) {
      if (await p.confirm()) signal(p.pid, "SIGKILL");
      if (!(await waitForPidExit(p.pid, 2_000))) report.push(`${p.label} survived SIGTERM and SIGKILL`);
    }
  }

  if (report.length > 0) console.warn(`stopSuiteHub(${home}):\n  ${report.join("\n  ")}`);
  return report;
}
