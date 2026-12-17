import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  LIVENESS_PORT_ENV,
  standInReportScript,
  startLivenessProbe,
  type LivenessProbe,
} from "../../helpers/stand-in-liveness.js";

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

async function probeWithStandIn(name: string): Promise<{ probe: LivenessProbe; child: ChildProcess }> {
  const probe = await startLivenessProbe();
  cleanups.push(() => probe.close());
  const child = spawn(process.execPath, ["-e", `${standInReportScript(name)}; setInterval(() => {}, 1000);`], {
    stdio: "ignore",
    env: { ...process.env, [LIVENESS_PORT_ENV]: String(probe.port) },
    windowsHide: true,
  });
  cleanups.push(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill("SIGKILL");
      await once(child, "exit");
    }
  });
  await probe.waitForRegistered([name], 15_000);
  return { probe, child };
}

/** A PID taken over by another user's process: signal 0 answers EPERM. */
function reusedPidKill(): (pid: number, signal: NodeJS.Signals | 0) => void {
  return vi.fn(() => { throw Object.assign(new Error("kill EPERM"), { code: "EPERM" }); });
}

describe("stand-in liveness probe", () => {
  it("reports an exited stand-in dead even though its PID answers EPERM", async () => {
    const { probe, child } = await probeWithStandIn("vendor");
    expect(probe.alive()).toEqual(["vendor"]);
    child.kill("SIGKILL");
    await once(child, "exit");
    await vi.waitFor(() => expect(probe.isAlive("vendor")).toBe(false));

    const kill = reusedPidKill();
    // The PID-based check this replaces: any error but ESRCH meant alive.
    const pidAlive = (() => {
      try { kill(child.pid!, 0); return true; }
      catch (error) { return (error as NodeJS.ErrnoException).code !== "ESRCH"; }
    })();
    expect(pidAlive).toBe(true);

    expect(probe.alive()).toEqual([]);
    probe.killSurvivors(kill);
    expect(kill).toHaveBeenCalledTimes(1); // only the pidAlive call above
  });

  it("kills a stand-in only while its connection is open", async () => {
    const { probe, child } = await probeWithStandIn("agent");
    const kill = vi.fn((pid: number, signal: NodeJS.Signals) => { process.kill(pid, signal); });
    probe.killSurvivors(kill);
    expect(kill).toHaveBeenCalledWith(child.pid, "SIGKILL");
    await once(child, "exit");
    await vi.waitFor(() => expect(probe.isAlive("agent")).toBe(false));
  });

  it("names stand-ins that never registered", async () => {
    const probe = await startLivenessProbe();
    cleanups.push(() => probe.close());
    await expect(probe.waitForRegistered(["agent", "vendor"], 10)).rejects.toThrow(/agent, vendor/);
  });
});
