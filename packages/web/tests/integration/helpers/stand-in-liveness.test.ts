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
  const child = await addStandIn(probe, name);
  return { probe, child };
}

async function addStandIn(probe: LivenessProbe, name: string): Promise<ChildProcess> {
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
  return child;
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

  it("signals only the still-connected stand-in after another's connection closed", async () => {
    const { probe, child: tool } = await probeWithStandIn("tool");
    const leaf = await addStandIn(probe, "tool-leaf");
    tool.kill("SIGKILL");
    await once(tool, "exit");
    await vi.waitFor(() => expect(probe.alive()).toEqual(["tool-leaf"]));

    // Any pid answers, as a recycled one would.
    const kill = vi.fn();
    probe.killSurvivors(kill);
    expect(kill.mock.calls).toEqual([[leaf.pid, "SIGKILL"]]);
  });

  it("attempts every connected stand-in after a non-ESRCH failure, then names it", async () => {
    const { probe, child: first } = await probeWithStandIn("first");
    const second = await addStandIn(probe, "second");
    const kill = vi.fn((pid: number) => {
      if (pid === first.pid) throw Object.assign(new Error("kill EPERM"), { code: "EPERM" });
    });

    let thrown: unknown;
    try { probe.killSurvivors(kill); } catch (error) { thrown = error; }
    expect(kill).toHaveBeenCalledWith(second.pid, "SIGKILL");
    expect(kill).toHaveBeenCalledWith(first.pid, "SIGKILL");
    expect(thrown).toBeInstanceOf(AggregateError);
    expect((thrown as AggregateError).errors).toHaveLength(1);
    expect((thrown as Error).message).toMatch(new RegExp(`first \\(pid ${first.pid}\\): kill EPERM`));
    expect((thrown as Error).message).not.toMatch(/second/);
  });

  it("ignores a stand-in that died before its close event (ESRCH)", async () => {
    const { probe } = await probeWithStandIn("gone");
    const kill = vi.fn(() => { throw Object.assign(new Error("kill ESRCH"), { code: "ESRCH" }); });
    expect(() => probe.killSurvivors(kill)).not.toThrow();
    expect(kill).toHaveBeenCalledTimes(1);
  });

  it("names stand-ins that never registered", async () => {
    const probe = await startLivenessProbe();
    cleanups.push(() => probe.close());
    await expect(probe.waitForRegistered(["agent", "vendor"], 10)).rejects.toThrow(/agent, vendor/);
  });
});
