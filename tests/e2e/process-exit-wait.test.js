/**
 * waitForRecordedExit: a recorded process is gone when its pid is free, or
 * held by a process with a different identity — never because an identity
 * could not be read.
 *
 * Real child processes give the pids. A reused pid cannot be forced, so the
 * reuse case records one live child's identity against another live child's
 * pid: that pid stays in use throughout, which a pid-only wait would report
 * as "still running".
 *
 * @see tests/e2e/process-exit-wait.js
 */
import { describe, it, expect, afterEach } from "vitest";
import { spawn } from "node:child_process";
import { pidInUse, recordProcess, waitForRecordedExit } from "./process-exit-wait.js";

const children = [];

function startChild() {
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore", windowsHide: true });
  children.push(child);
  return child;
}

function stopChild(child) {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    child.once("exit", () => resolve());
    child.kill();
  });
}

afterEach(async () => {
  await Promise.all(children.splice(0).map(stopChild));
});

describe("waitForRecordedExit", () => {
  it("reports exit when the recorded pid is in use by a process with a different identity", async () => {
    const reused = startChild();
    const identities = new Map([[reused.pid, "identity of the new process"]]);
    const readIdentity = async (pid) => identities.get(pid) ?? null;

    const record = { pid: reused.pid, identity: "identity of the recorded process" };
    expect(await waitForRecordedExit(record, 5_000, { readIdentity })).toBe(true);
    // The pid never came free: a wait that checks only the pid would still be waiting.
    expect(pidInUse(reused.pid)).toBe(true);
  });

  it("reports false for the original process while it runs, and true once it has exited", async () => {
    const child = startChild();
    const record = await recordProcess(child.pid);

    expect(await waitForRecordedExit(record, 300)).toBe(false);
    await stopChild(child);
    expect(await waitForRecordedExit(record, 5_000)).toBe(true);
  });

  it("does not treat an unreadable identity as exit while the pid is in use", async () => {
    const child = startChild();
    let reads = 0;
    const unreadable = async () => {
      reads += 1;
      return null;
    };

    const recorded = { pid: child.pid, identity: "identity of the recorded process" };
    expect(await waitForRecordedExit(recorded, 300, { readIdentity: unreadable })).toBe(false);
    expect(reads).toBeGreaterThan(0);

    const unrecorded = await recordProcess(child.pid, { readIdentity: unreadable });
    expect(unrecorded.identity).toBeNull();
    expect(await waitForRecordedExit(unrecorded, 300, { readIdentity: unreadable })).toBe(false);
  });
});
