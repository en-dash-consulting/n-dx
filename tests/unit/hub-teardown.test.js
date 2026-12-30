/**
 * stopSuiteHub (tests/e2e/hub-teardown.js) must touch a hub only after proving
 * it is the suite's own: once a suite stops its hub, another suite may answer
 * on the same port, and a reused pid may name someone else's process.
 */

import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hubProjectServers, stopSuiteHub } from "../e2e/hub-teardown.js";
import { removeTempDirSync } from "../temp-dir.mjs";

const PORT = 41_000;
const STARTED = "2026-12-30T10:00:00.000Z";

let home;
let otherHome;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "hub-teardown-"));
  otherHome = mkdtempSync(join(tmpdir(), "hub-teardown-other-"));
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  removeTempDirSync(home);
  removeTempDirSync(otherHome);
});

const writeRecord = (record) => writeFileSync(join(home, "hub.pid"), JSON.stringify(record));
const health = (pid, over = {}) => ({ ok: true, pid, port: PORT, startedAt: STARTED, registryPath: join(home, "hub.json"), ...over });

/**
 * Spy deps. `answers` maps "port path" to a body, or to a list of bodies
 * served in turn (the last one repeats). `alive` is the set of pids that never
 * exit on their own.
 */
function fakeDeps({ answers = {}, alive = new Set() } = {}) {
  const served = new Map();
  const deps = {
    getJson: vi.fn(async (port, path) => {
      const key = `${port} ${path}`;
      const a = answers[key];
      if (!Array.isArray(a)) return a ?? null;
      const i = served.get(key) ?? 0;
      served.set(key, i + 1);
      return a[Math.min(i, a.length - 1)];
    }),
    hubStop: vi.fn(() => ({ status: 0, stderr: "" })),
    signal: vi.fn((pid) => {
      alive.delete(pid);
      return true;
    }),
    waitForExit: vi.fn(async (pid) => !alive.has(pid)),
  };
  return deps;
}

async function expectUntouched(deps, report, ...needles) {
  expect(deps.hubStop).not.toHaveBeenCalled();
  expect(deps.signal).not.toHaveBeenCalled();
  expect(deps.getJson.mock.calls.map((c) => c[1])).not.toContain("/api/hub/projects");
  expect(report.length).toBeGreaterThan(0);
  for (const needle of needles) expect(report.join("\n")).toContain(needle);
}

describe("stopSuiteHub refuses a hub it cannot prove is its own", () => {
  it("no hub.pid, something answering: no stop, no listing, no signal, reported", async () => {
    const deps = fakeDeps({ answers: { [`${PORT} /api/hub/health`]: health(222) }, alive: new Set([222]) });
    const report = await stopSuiteHub({ home, port: PORT }, deps);
    await expectUntouched(deps, report, "PID 222", "no readable hub.pid");
  });

  it("an unreadable hub.pid counts as no record", async () => {
    writeFileSync(join(home, "hub.pid"), "{not json");
    const deps = fakeDeps({ answers: { [`${PORT} /api/hub/health`]: health(222) } });
    await expectUntouched(deps, await stopSuiteHub({ home, port: PORT }, deps), "no readable hub.pid");
  });

  it("a recorded pid other than the one answering: both pids reported, the recorded one waited for, never signalled", async () => {
    writeRecord({ pid: 111, port: PORT, startedAt: STARTED });
    const deps = fakeDeps({ answers: { [`${PORT} /api/hub/health`]: health(222) }, alive: new Set([111, 222]) });
    const report = await stopSuiteHub({ home, port: PORT }, deps);
    await expectUntouched(deps, report, "PID 111", "PID 222");
    expect(deps.waitForExit.mock.calls.map((c) => c[0])).toEqual([111]);
  });

  it("the same pid with another start time is a reused pid", async () => {
    writeRecord({ pid: 111, port: PORT, startedAt: STARTED });
    const deps = fakeDeps({ answers: { [`${PORT} /api/hub/health`]: health(111, { startedAt: "2026-12-30T11:00:00.000Z" }) }, alive: new Set([111]) });
    await expectUntouched(deps, await stopSuiteHub({ home, port: PORT }, deps), "PID 111");
  });

  it("the same pid and start time with a registry in another home is not ours", async () => {
    writeRecord({ pid: 111, port: PORT, startedAt: STARTED });
    const deps = fakeDeps({ answers: { [`${PORT} /api/hub/health`]: health(111, { registryPath: join(otherHome, "hub.json") }) }, alive: new Set([111]) });
    await expectUntouched(deps, await stopSuiteHub({ home, port: PORT }, deps), otherHome);
  });

  it("a registry under a sibling whose name starts with home's is not inside home", async () => {
    writeRecord({ pid: 111, port: PORT, startedAt: STARTED });
    const sibling = `${home}-x`;
    mkdirSync(sibling);
    try {
      const deps = fakeDeps({ answers: { [`${PORT} /api/hub/health`]: health(111, { registryPath: join(sibling, "hub.json") }) } });
      await expectUntouched(deps, await stopSuiteHub({ home, port: PORT }, deps), sibling);
    } finally {
      removeTempDirSync(sibling);
    }
  });

  it("a record naming another port is a mismatch", async () => {
    writeRecord({ pid: 111, port: PORT + 1, startedAt: STARTED });
    const deps = fakeDeps({ answers: { [`${PORT} /api/hub/health`]: health(111) } });
    await expectUntouched(deps, await stopSuiteHub({ home, port: PORT }, deps), `port ${PORT + 1}`);
  });

  it("the hub replaced between the listing and the stop: not stopped, reported", async () => {
    writeRecord({ pid: 111, port: PORT, startedAt: STARTED });
    const deps = fakeDeps({
      answers: {
        [`${PORT} /api/hub/health`]: [health(111), health(222, { startedAt: "2026-12-30T11:00:00.000Z" })],
        [`${PORT} /api/hub/projects`]: { projects: [] },
      },
      alive: new Set([111, 222]),
    });
    const report = await stopSuiteHub({ home, port: PORT }, deps);
    expect(deps.hubStop).not.toHaveBeenCalled();
    expect(deps.signal).not.toHaveBeenCalled();
    expect(report.join("\n")).toContain("PID 222");
  });

  it("a silent port with no record reports nothing", async () => {
    const deps = fakeDeps();
    expect(await stopSuiteHub({ home, port: PORT }, deps)).toEqual([]);
    expect(deps.hubStop).not.toHaveBeenCalled();
  });

  it("hubProjectServers lists nothing for an unproven hub", async () => {
    const deps = fakeDeps({ answers: { [`${PORT} /api/hub/health`]: health(222) } });
    expect(await hubProjectServers(home, PORT, deps)).toEqual([]);
    expect(deps.getJson.mock.calls.map((c) => c[1])).not.toContain("/api/hub/projects");
  });
});

describe("stopSuiteHub on its own hub", () => {
  const owned = (alive) =>
    fakeDeps({
      answers: {
        [`${PORT} /api/hub/health`]: health(111),
        [`${PORT} /api/hub/projects`]: { projects: [{ id: "p1", pid: 333, port: PORT + 5 }] },
        [`${PORT + 5} /api/status`]: { server: { pid: 333 } },
      },
      alive,
    });

  beforeEach(() => writeRecord({ pid: 111, port: PORT, startedAt: STARTED }));

  it("stops it once, waits for its project servers, and signals nothing that exits", async () => {
    const deps = owned(new Set());
    expect(await stopSuiteHub({ home, port: PORT }, deps)).toEqual([]);
    expect(deps.hubStop).toHaveBeenCalledTimes(1);
    expect(deps.hubStop).toHaveBeenCalledWith(home, PORT);
    expect(deps.waitForExit.mock.calls.map((c) => c[0]).sort()).toEqual([111, 333]);
    expect(deps.signal).not.toHaveBeenCalled();
  });

  it("signals a survivor that still answers as itself", async () => {
    const deps = owned(new Set([111]));
    expect(await stopSuiteHub({ home, port: PORT }, deps)).toEqual([]);
    expect(deps.hubStop).toHaveBeenCalledTimes(1);
    expect(deps.signal).toHaveBeenCalledWith(111, "SIGTERM");
  });

  it("hubProjectServers lists a proven hub's servers", async () => {
    const servers = await hubProjectServers(home, PORT, owned(new Set()));
    expect(servers.map((s) => s.pid)).toEqual([333]);
    expect(await servers[0].confirm()).toBe(true);
  });
});
