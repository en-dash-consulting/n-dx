import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { connect, type Socket } from "node:net";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  LIVENESS_PORT_ENV,
  LIVENESS_TOKEN_ENV,
  standInReportScript,
  startLivenessProbe,
  type LivenessProbe,
} from "../../helpers/stand-in-liveness.js";

const LEAF = fileURLToPath(new URL("../../fixtures/orphan-tree/leaf.mjs", import.meta.url));

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  vi.restoreAllMocks();
  while (cleanups.length) await cleanups.pop()!();
});

async function newProbe(): Promise<LivenessProbe> {
  const probe = await startLivenessProbe();
  cleanups.push(() => probe.close());
  return probe;
}

/** Spawns `args` under node with the probe's env; cleanup reaps it by its own handle. */
function spawnStandIn(probe: LivenessProbe, args: string[]): ChildProcess {
  const child = spawn(process.execPath, args, {
    stdio: "ignore",
    env: { ...process.env, ...probe.env },
    windowsHide: true,
  });
  cleanups.push(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill("SIGKILL");
      await once(child, "exit");
    }
  });
  return child;
}

async function addStandIn(probe: LivenessProbe, name: string): Promise<ChildProcess> {
  const child = spawnStandIn(probe, ["-e", `${standInReportScript(name)}; setInterval(() => {}, 1000);`]);
  await probe.waitForRegistered([name], 15_000);
  return child;
}

async function probeWithStandIn(name: string): Promise<{ probe: LivenessProbe; child: ChildProcess }> {
  const probe = await newProbe();
  return { probe, child: await addStandIn(probe, name) };
}

/** An in-test client that sends `line` and, half-open, never closes its side. */
async function rawClient(probe: LivenessProbe, line: string): Promise<Socket> {
  const socket = connect({ port: probe.port, host: "127.0.0.1", allowHalfOpen: true });
  cleanups.push(() => { socket.destroy(); });
  socket.on("error", () => { /* the probe may reset a refused client */ });
  await once(socket, "connect");
  socket.write(line);
  return socket;
}

function exited(child: ChildProcess): Promise<unknown> {
  return child.exitCode !== null || child.signalCode !== null ? Promise.resolve() : once(child, "exit");
}

describe("stand-in liveness probe", () => {
  it("reports an exited stand-in dead even though its PID answers EPERM", async () => {
    const { probe, child } = await probeWithStandIn("vendor");
    expect(probe.alive()).toEqual(["vendor"]);
    child.kill("SIGKILL");
    await once(child, "exit");
    await vi.waitFor(() => expect(probe.isAlive("vendor")).toBe(false));

    // A PID taken over by another user's process: signal 0 answers EPERM.
    const kill = vi.fn((_pid: number, _signal: 0) => { throw Object.assign(new Error("kill EPERM"), { code: "EPERM" }); });
    // The PID-based check this replaces: any error but ESRCH meant alive.
    const pidAlive = (() => {
      try { kill(child.pid!, 0); return true; }
      catch (error) { return (error as NodeJS.ErrnoException).code !== "ESRCH"; }
    })();
    expect(pidAlive).toBe(true);
    expect(probe.alive()).toEqual([]);

    const processKill = vi.spyOn(process, "kill");
    await probe.stopSurvivors(1_000);
    expect(processKill).not.toHaveBeenCalled();
  });

  it("stops a still-connected stand-in through its connection, never by a signal", async () => {
    const { probe, child } = await probeWithStandIn("agent");
    const processKill = vi.spyOn(process, "kill");
    const exit = exited(child);
    await probe.stopSurvivors(10_000);
    await exit;
    expect(child.signalCode).toBeNull();
    expect(probe.alive()).toEqual([]);
    expect(processKill).not.toHaveBeenCalled();
  });

  it("rejects naming a client that never closes, without signalling the pid it reported", async () => {
    const probe = await newProbe();
    const token = probe.env[LIVENESS_TOKEN_ENV];
    // Reports another process's pid: the test runner's own.
    await rawClient(probe, JSON.stringify({ name: "squatter", pid: process.pid, token }) + "\n");
    await probe.waitForRegistered(["squatter"], 5_000);
    const processKill = vi.spyOn(process, "kill");

    await expect(probe.stopSurvivors(300)).rejects.toThrow(new RegExp(`squatter \\(reported pid ${process.pid}\\)`));
    expect(processKill).not.toHaveBeenCalled();
    expect(probe.alive()).toEqual(["squatter"]);
  });

  it("records no registration with a bad token, name or pid, a duplicate name, or non-JSON", async () => {
    const probe = await newProbe();
    const token = probe.env[LIVENESS_TOKEN_ENV];
    await rawClient(probe, JSON.stringify({ name: "first", pid: 4242, token }) + "\n");
    await probe.waitForRegistered(["first"], 5_000);

    const refused: Array<[string, string]> = [
      ["wrong-token", JSON.stringify({ name: "wrong-token", pid: 4242, token: `${token}x` })],
      ["no-token", JSON.stringify({ name: "no-token", pid: 4242 })],
      ["pid-zero", JSON.stringify({ name: "pid-zero", pid: 0, token })],
      ["pid-negative", JSON.stringify({ name: "pid-negative", pid: -5, token })],
      ["pid-fraction", JSON.stringify({ name: "pid-fraction", pid: 1.5, token })],
      ["pid-string", JSON.stringify({ name: "pid-string", pid: "4242", token })],
      ["", JSON.stringify({ name: "", pid: 4242, token })],
      ["first", JSON.stringify({ name: "first", pid: 4343, token })],
      ["not-json", "not json at all"],
    ];
    const closed = await Promise.all(refused.map(async ([, line]) => {
      const socket = await rawClient(probe, `${line}\n`);
      // Half-open: the probe dropping it shows as "end" (or "close" on a reset).
      return Promise.race([once(socket, "end"), once(socket, "close")]);
    }));
    // The probe dropped every refused client; none threw inside its handler.
    expect(closed).toHaveLength(refused.length);
    expect(probe.alive()).toEqual(["first"]);
    const names = refused.map(([name]) => name).filter((name) => name !== "first" && name !== "");
    await expect(probe.waitForRegistered(names, 200)).rejects.toThrow(/never registered/);

    const processKill = vi.spyOn(process, "kill");
    await expect(probe.stopSurvivors(300)).rejects.toThrow(/first \(reported pid 4242\)/);
    expect(processKill).not.toHaveBeenCalled();
  });

  it("exits the orphan-tree leaf when the probe closes its connection", async () => {
    const probe = await newProbe();
    const leaf = spawnStandIn(probe, [LEAF, "tool"]);
    await probe.waitForRegistered(["tool-leaf"], 15_000);
    const exit = exited(leaf);
    await probe.close();
    await exit;
    expect(leaf.signalCode).toBeNull();
  });

  it("exits a standInReportScript stand-in when the probe closes its connection", async () => {
    const { probe, child } = await probeWithStandIn("vendor");
    const exit = exited(child);
    await probe.close();
    await exit;
    expect(child.signalCode).toBeNull();
  });

  it("exposes the port and token for a child's env", async () => {
    const probe = await newProbe();
    expect(probe.env[LIVENESS_PORT_ENV]).toBe(String(probe.port));
    expect(probe.env[LIVENESS_TOKEN_ENV]).toMatch(/^[0-9a-f-]{36}$/);
    const other = await newProbe();
    expect(other.env[LIVENESS_TOKEN_ENV]).not.toBe(probe.env[LIVENESS_TOKEN_ENV]);
  });

  it("names stand-ins that never registered", async () => {
    const probe = await newProbe();
    await expect(probe.waitForRegistered(["agent", "vendor"], 10)).rejects.toThrow(/agent, vendor/);
  });
});
