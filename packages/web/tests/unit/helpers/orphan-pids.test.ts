/**
 * The orphan-tree pid helpers never return or signal a non-positive pid, and
 * cleanup attempts every pid whatever an earlier kill threw. Kills are
 * injected: no real process is signalled here.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { killEach, waitForPidFile } from "../../helpers/orphan-pids.js";
import { removeTempDir } from "../../helpers/temp-dir.js";

function errno(code: string): NodeJS.ErrnoException {
  return Object.assign(new Error(code), { code });
}

describe("waitForPidFile", () => {
  let dir: string;
  beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), "orphan-pids-")); });
  afterEach(async () => { await removeTempDir(dir); });

  it("waits past an empty file and returns the pid written on a later tick", async () => {
    const file = join(dir, "tool.pid");
    await writeFile(file, "");
    setTimeout(() => { void writeFile(file, "4242"); }, 50);
    await expect(waitForPidFile(file, { timeout: 2_000, interval: 10 })).resolves.toBe(4242);
  });

  for (const contents of ["", "0", "-1", "12abc"]) {
    it(`never accepts ${JSON.stringify(contents)}`, async () => {
      const file = join(dir, "tool.pid");
      await writeFile(file, contents);
      await expect(waitForPidFile(file, { timeout: 200, interval: 10 })).rejects.toThrow(/does not hold a pid/);
    });
  }
});

describe("killEach", () => {
  it("ignores ESRCH and still attempts the next pid", () => {
    const attempted: number[] = [];
    const kill = (pid: number) => {
      attempted.push(pid);
      if (pid === 101) throw errno("ESRCH");
    };
    expect(() => killEach([101, 102], "SIGKILL", kill)).not.toThrow();
    expect(attempted).toEqual([101, 102]);
  });

  it("attempts every pid after an EPERM, then throws naming the failing pid", () => {
    const attempted: number[] = [];
    const kill = (pid: number) => {
      attempted.push(pid);
      if (pid === 201) throw errno("EPERM");
    };
    expect(() => killEach([201, 202, 203], "SIGKILL", kill)).toThrow(/kill 201 SIGKILL: EPERM/);
    expect(attempted).toEqual([201, 202, 203]);
  });

  it("never signals a pid that is not a positive integer", () => {
    const attempted: number[] = [];
    killEach([0, -1, NaN, 1.5, 7], "SIGKILL", (pid) => { attempted.push(pid); });
    expect(attempted).toEqual([7]);
  });
});
