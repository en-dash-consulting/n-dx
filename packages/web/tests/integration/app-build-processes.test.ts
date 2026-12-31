/**
 * Ending what a stopped build left running, with real processes: its own are
 * ended whenever they started, and one nobody can be sure of is left alone.
 */

import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, it } from "vitest";
import { endAll, theBuilds } from "../../src/server/app/build-processes.js";
import { groupHasMembers } from "../../src/server/run-group.js";

const LATER_MS = 2_500;
const groups: number[] = [];
afterEach(() => {
  for (const pid of groups.splice(0)) {
    try {
      process.kill(-pid, "SIGKILL");
    } catch {
      // The test ended it.
    }
  }
});

/** A process that leads a group and starts another in it well after `at`. */
async function leaderWithLateChild(): Promise<{ leader: ChildProcess; pid: number; at: string }> {
  const at = new Date().toISOString();
  const child = "require('child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' })";
  const leader = spawn(process.execPath, ["-e", `setTimeout(() => { ${child}; console.log('there'); }, ${LATER_MS})`], {
    cwd: tmpdir(), detached: true, stdio: ["ignore", "pipe", "ignore"],
  });
  groups.push(leader.pid!);
  await once(leader.stdout!, "data");
  return { leader, pid: leader.pid!, at };
}

describe.skipIf(process.platform === "win32")("what a stopped build left running", () => {
  it("is ended with what it started long after its record was written, when it was the build's right before the stop", async () => {
    const { leader, pid, at } = await leaderWithLateChild();
    const its = await theBuilds([pid], at);
    expect(its).toEqual([pid]);
    leader.kill("SIGKILL");
    await once(leader, "exit");
    expect(groupHasMembers(pid)).toBe(true);
    expect(await endAll(its)).toEqual([]);
    expect(groupHasMembers(pid)).toBe(false);
  });

  it("is left alone and counts as there when only the late one is left and nobody looked before", async () => {
    const { leader, pid, at } = await leaderWithLateChild();
    leader.kill("SIGKILL");
    await once(leader, "exit");
    expect(await endAll([pid], at)).toEqual([pid]);
    expect(groupHasMembers(pid)).toBe(true);
  });

  it("is not a process that got the number later", async () => {
    const { pid, at } = await leaderWithLateChild();
    const before = new Date(Date.parse(at) - 60_000).toISOString();
    expect(await theBuilds([pid], before)).toEqual([]);
    expect(await endAll([pid], before)).toEqual([]);
    expect(groupHasMembers(pid)).toBe(true);
  });
});
