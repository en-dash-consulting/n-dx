/** Real process lifetime check; the agent/vendor stand-ins never call an LLM. */
import { spawn, type ChildProcess } from "node:child_process";
import { describe, expect, it, vi } from "vitest";
import { terminateProcessTree } from "@n-dx/llm-client";
import type { RunningDashboard } from "../e2e-ui/helpers/fixture-project.js";
import { stopManualDashboard } from "../e2e-ui-manual/helpers/stop-dashboard.js";
import {
  standInReportScript,
  startLivenessProbe,
  type LivenessProbe,
} from "../helpers/stand-in-liveness.js";

interface Ready {
  port: number;
}

const STAND_INS = ["agent", "vendor"] as const;
/** How long cleanup gives a stand-in to exit once its probe connection is ended. */
const STOP_WITHIN_MS = 10_000;

// No detached groups: this is the topology in the manual suite. On Windows
// killing the dashboard alone is not a portable child-tree termination plan.
// Each stand-in registers with the liveness probe: its connection closing,
// not a PID that Windows may already have reused, is what marks it dead.
const VENDOR = `${standInReportScript("vendor")}; setInterval(() => {}, 1000);`;
const AGENT = `
  ${standInReportScript("agent")}
  const { spawn } = require('node:child_process');
  const vendor = spawn(process.execPath, ['-e', ${JSON.stringify(VENDOR)}], { stdio: 'ignore' });
  process.on('SIGTERM', () => {
    vendor.once('exit', () => process.exit(0));
    vendor.kill('SIGTERM');
  });
  process.send({ started: true });
`;
const DASHBOARD = `
  const { spawn } = require('node:child_process');
  const { createServer } = require('node:http');
  const agent = spawn(process.execPath, ['-e', ${JSON.stringify(AGENT)}], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
  let active = true;
  let terminated = false;
  agent.on('exit', () => { active = false; });
  agent.once('message', () => {
    const server = createServer(async (req, res) => {
      res.setHeader('Content-Type', 'application/json');
      if (req.url === '/api/hench/execute/status') return res.end(JSON.stringify({ executions: [] }));
      if (req.url === '/api/hench/runs') return res.end(JSON.stringify({ runs: active ? [{ taskId: 'interrupted-task', status: 'running' }] : [] }));
      if (req.url === '/api/hench/execute/interrupted-task/terminate' && req.method === 'POST') {
        if (process.env.CLEANUP_API_FAIL === '1') {
          res.statusCode = 500;
          return res.end(JSON.stringify({ error: 'injected termination failure' }));
        }
        if (active) {
          await new Promise(resolve => { agent.once('exit', resolve); agent.kill('SIGTERM'); });
        }
        terminated = true;
        // The report is written to the channel before the response, so the
        // test receives it even if the dashboard is killed right after.
        return process.send({ terminateRoute: 'completed' }, () => res.end(JSON.stringify({ terminated: true })));
      }
      res.statusCode = 404;
      res.end('{}');
    });
    process.on('SIGTERM', () => {
      // A failing helper cannot pass by relying on an automatic shutdown
      // sweep: this stand-in deliberately leaves active children alone.
      process.exit(terminated ? 0 : 2);
    });
    server.on('error', () => {
      // Binding can be refused by the host. Do not orphan the stand-ins
      // before the parent has seen the ready message.
      agent.once('exit', () => process.exit(1));
      agent.kill('SIGTERM');
    });
    server.listen(0, '127.0.0.1', () => process.send({ port: server.address().port }));
  });
`;

interface Started {
  proc: ChildProcess;
  ready: Ready;
  /** Whether the stand-in reported that its terminate route completed. */
  terminateRouteCompleted(): boolean;
}

async function startDashboard(apiFails: boolean, probe: LivenessProbe): Promise<Started> {
  const proc = spawn(process.execPath, ["-e", DASHBOARD], {
    stdio: ["ignore", "ignore", "pipe", "ipc"],
    env: { ...process.env, CLEANUP_API_FAIL: apiFails ? "1" : "0", ...probe.env },
    windowsHide: true,
  });
  let terminateRouteCompleted = false;
  proc.on("message", (message) => {
    if ((message as { terminateRoute?: string }).terminateRoute === "completed") terminateRouteCompleted = true;
  });
  const stderr: string[] = [];
  proc.stderr?.on("data", (chunk) => stderr.push(String(chunk)));
  try {
    const ready = await new Promise<Ready>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Dashboard stand-in never became ready: ${stderr.join("")}`)), 15_000);
      proc.once("message", (message) => { clearTimeout(timer); resolve(message as Ready); });
      proc.once("exit", (code) => { clearTimeout(timer); reject(new Error(`Dashboard stand-in exited ${code}: ${stderr.join("")}`)); });
      proc.once("error", (error) => { clearTimeout(timer); reject(error); });
    });
    await probe.waitForRegistered(STAND_INS, 15_000);
    return { proc, ready, terminateRouteCompleted: () => terminateRouteCompleted };
  } catch (error) {
    await terminateProcessTree(proc, { freeze: true });
    await probe.stopSurvivors(STOP_WITHIN_MS);
    throw error;
  }
}

describe("manual flow interrupted during an agent run", () => {
  it.each([false, true])("leaves no agent or vendor child alive (termination API fails: %s)", async (apiFails) => {
    const probe = await startLivenessProbe();
    try {
      const { proc, ready, terminateRouteCompleted } = await startDashboard(apiFails, probe);
      try {
        // Names are listed in registration order, which is not guaranteed.
        expect(probe.alive().sort()).toEqual([...STAND_INS].sort());
        const stopping = stopManualDashboard({
          proc, baseUrl: `http://127.0.0.1:${ready.port}`, port: ready.port, stdout: [], stderr: [],
        } satisfies RunningDashboard, { pollIntervalMs: 1 });
        if (apiFails) await expect(stopping).rejects.toThrow(/HTTP 500/);
        else await stopping;
        expect(proc.exitCode !== null || proc.signalCode !== null).toBe(true);
        // A failure lists each stand-in whose own connection is still open.
        await vi.waitFor(() => expect(probe.alive(), "stand-ins still connected").toEqual([]), { timeout: 10_000 });
        if (!apiFails) {
          // Proof, on every OS, that the product's terminate route ran rather
          // than a kill that happened to take the children with it.
          expect(terminateRouteCompleted(), "terminate route completed").toBe(true);
          // Windows stops the dashboard with taskkill (exit code 1), which
          // skips the stand-in's POSIX handler that exits with code zero.
          if (process.platform !== "win32") expect(proc.exitCode).toBe(0);
        }
      } finally {
        await terminateProcessTree(proc, { freeze: true });
        // Only our stand-ins, through their own connection, never by a PID,
        // even if a broken helper has already killed their parent.
        await probe.stopSurvivors(STOP_WITHIN_MS);
        await vi.waitFor(() => expect(proc.exitCode !== null || proc.signalCode !== null).toBe(true), { timeout: 10_000 });
      }
    } finally {
      await probe.close();
    }
  });
});
