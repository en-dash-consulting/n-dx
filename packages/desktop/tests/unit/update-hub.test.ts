import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { HubLocation } from "../../src/main/connection.js";
import { HubClient } from "../../src/main/hub-client.js";
import { startHubArgs } from "../../src/main/hub-launch.js";
import { DesktopUpdateHub, HUB_NOT_QUIET_EXIT, UPDATE_HOLDER, parseLiveWork, resumeStoppedHub, type UpdateHubDeps } from "../../src/main/update-hub.js";

const TOKEN = "per-user-token-value";
const APP = "/Applications/n-dx Desktop.app";
const OWN_HEALTH = { ok: true, pid: 1, execPath: `${APP}/Contents/MacOS/ndx`, build: { packageRoot: `${APP}/Contents/Resources/ndx-runtime/1.0.0-abc/packages/web` } };
const USER_HEALTH = { ok: true, pid: 1, execPath: "/opt/homebrew/bin/node", build: { packageRoot: "/opt/homebrew/lib/node_modules/@n-dx/core/node_modules/@n-dx/web" } };

describe("resumeStoppedHub", () => {
  it("forgets the restart only once the hub started", async () => {
    const forget = vi.fn();
    await resumeStoppedHub({ allowed: async () => true, start: async () => true, forget });
    expect(forget).toHaveBeenCalledTimes(1);
  });

  it("keeps the restart when the start fails, times out or is not allowed", async () => {
    const forget = vi.fn();
    await resumeStoppedHub({ allowed: async () => true, start: async () => false, forget });
    const start = vi.fn(async () => true);
    await resumeStoppedHub({ allowed: async () => false, start, forget });
    expect(start).not.toHaveBeenCalled();
    expect(forget).not.toHaveBeenCalled();
  });
});

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

interface Seen {
  method: string;
  url: string;
  body: unknown;
  token: unknown;
}

async function fakeHub(health: unknown, answers: { hold?: number; liveWork?: unknown } = {}): Promise<{ port: number; seen: Seen[] }> {
  const seen: Seen[] = [];
  const server: Server = createServer((req, res) => {
    let text = "";
    req.on("data", (chunk) => (text += chunk));
    req.on("end", () => {
      seen.push({ method: req.method ?? "", url: req.url ?? "", body: text ? JSON.parse(text) : null, token: req.headers["x-ndx-token"] });
      const send = (status: number, body: unknown) => {
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify(body));
      };
      if (req.url === "/api/hub/health") return send(200, health);
      if (req.url === "/api/hub/hold") return send(req.method === "DELETE" ? 200 : (answers.hold ?? 200), {});
      if (req.url === "/api/hub/live-work") return send(200, answers.liveWork ?? {});
      send(404, {});
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanups.push(() => server.close());
  return { port: (server.address() as AddressInfo).port, seen };
}

function updateHub(location: HubLocation | (() => HubLocation), overrides: Partial<UpdateHubDeps> = {}) {
  const runs: string[][] = [];
  const events: string[] = [];
  let exit: number | null = 0;
  const hub = new DesktopUpdateHub({
    blocked: async () => false,
    locate: async () => (typeof location === "function" ? location() : location),
    appBundle: APP,
    exists: () => true,
    ndx: async () => ({ bin: `${APP}/Contents/MacOS/ndx`, env: { PATH: "/usr/bin" } }),
    hubPort: null,
    run: async (_bin, args) => {
      runs.push([...args]);
      return exit;
    },
    setResumeAfterUpdate: (resume) => events.push(resume === null ? "resume=off" : `resume=${resume.port}`),
    onStarted: () => events.push("started"),
    ...overrides,
  });
  return { hub, runs, events, setExit: (code: number | null) => (exit = code) };
}

const found = (port: number, pid = 1): HubLocation => ({ kind: "found", client: new HubClient(port, TOKEN), pid, buildVersion: null });

describe("DesktopUpdateHub", () => {
  it("tells the app's own hub from the user's by what health says it runs", async () => {
    expect(await updateHub(found((await fakeHub(OWN_HEALTH)).port)).hub.role()).toBe("own");
    expect(await updateHub(found((await fakeHub(USER_HEALTH)).port)).hub.role()).toBe("other");
    expect(await updateHub(found((await fakeHub(OWN_HEALTH)).port), { exists: () => false }).hub.role()).toBe("stale");
    expect(await updateHub({ kind: "absent", port: 3117, reason: "" }).hub.role()).toBe("none");
    expect(await updateHub({ kind: "unresponsive", port: 3117, reason: "" }).hub.role()).toBe("unknown");
  });

  it("asks whether the copy may update in place only through blocked(), never while reading the role", async () => {
    let asked = 0;
    const t = updateHub(found((await fakeHub(OWN_HEALTH)).port), { blocked: async () => (asked++, true) });
    await t.hub.role();
    expect(asked).toBe(0);
    expect(await t.hub.blocked()).toBe(true);
    expect(asked).toBe(1);
  });

  it("takes, renews and releases the hold as its own holder, with the token", async () => {
    const fake = await fakeHub(OWN_HEALTH);
    const { hub } = updateHub(found(fake.port));
    expect(await hub.role()).toBe("own");
    expect(await hub.hold(180_000)).toBe("ok");
    await hub.release();
    expect(fake.seen.filter((s) => s.url !== "/api/hub/health").map((s) => [s.method, s.url, s.body])).toEqual([
      ["POST", "/api/hub/hold", { holder: UPDATE_HOLDER, reason: "n-dx Desktop is installing an update", ttlMs: 180_000 }],
      ["DELETE", "/api/hub/hold", { holder: UPDATE_HOLDER }],
    ]);
    expect(fake.seen.every((s) => s.token === TOKEN)).toBe(true);
    expect(await updateHub(found((await fakeHub(OWN_HEALTH, { hold: 409 })).port)).hub.hold(1)).toBe("refused");
    expect(await updateHub({ kind: "absent", port: 1, reason: "" }).hub.hold(1)).toBe("failed");
  });

  it("holds only the hub classified as the app's own, classifying a hub that replaced it first", async () => {
    const bundled = await fakeHub(OWN_HEALTH);
    const terminal = await fakeHub(USER_HEALTH);
    let location = found(bundled.port, 100);
    const t = updateHub(() => location);
    expect(await t.hub.role()).toBe("own");
    expect(await t.hub.hold(180_000)).toBe("ok");

    // A hub started from a terminal replaced it: the renewal reads it, and sends it nothing.
    location = found(terminal.port, 200);
    expect(await t.hub.hold(180_000)).toBe("failed");
    expect(terminal.seen.map((s) => `${s.method} ${s.url}`)).toEqual(["GET /api/hub/health"]);
    expect(bundled.seen.filter((s) => s.url === "/api/hub/hold")).toHaveLength(1);

    // A new hub of the app's own (another pid) is held once classified.
    const restarted = await fakeHub(OWN_HEALTH);
    location = found(restarted.port, 300);
    expect(await t.hub.hold(180_000)).toBe("ok");
    expect(restarted.seen.map((s) => `${s.method} ${s.url}`)).toEqual(["GET /api/hub/health", "POST /api/hub/hold"]);
    // Bound to it now: a renewal goes straight there.
    expect(await t.hub.hold(180_000)).toBe("ok");
    expect(restarted.seen.map((s) => `${s.method} ${s.url}`).slice(2)).toEqual(["POST /api/hub/hold"]);
  });

  it("reads quiet as ours only while this app holds new runs", async () => {
    const ours = { quiet: true, held: true, holder: UPDATE_HOLDER, runs: 0, pausedRuns: 0 };
    const fake = await fakeHub(OWN_HEALTH, { liveWork: ours });
    expect(await updateHub(found(fake.port)).hub.liveWork()).toEqual({ quiet: true, ours: true, runs: 0, pausedRuns: 0 });
    expect(parseLiveWork({ ...ours, holder: "someone-else" })?.ours).toBe(false);
    expect(parseLiveWork({ ...ours, held: false })?.ours).toBe(false);
    expect(parseLiveWork({ runs: 3 })).toBeNull();
  });

  it("stops only the app's own hub, with ndx hub stop --for-update on its port", async () => {
    const own = await fakeHub(OWN_HEALTH);
    const t = updateHub(found(own.port));
    expect(await t.hub.stopForUpdate()).toBe("stopped");
    expect(t.runs).toEqual([["hub", "stop", "--for-update", `--holder=${UPDATE_HOLDER}`, `--port=${own.port}`]]);
    t.setExit(HUB_NOT_QUIET_EXIT);
    expect(await t.hub.stopForUpdate()).toBe("not-quiet");
    t.setExit(1);
    expect(await t.hub.stopForUpdate()).toEqual({ failed: "ndx hub stop exited 1" });

    const user = updateHub(found((await fakeHub(USER_HEALTH)).port));
    expect(await user.hub.stopForUpdate()).toBe("no-hub");
    expect(user.runs).toEqual([]);
  });

  it("starts the hub with ndx hub start and connects again", async () => {
    const t = updateHub({ kind: "absent", port: 3117, reason: "" }, { hubPort: 4555 });
    await t.hub.start();
    expect(t.runs).toEqual([["hub", "start", "--port=4555"]]);
    expect(t.events).toEqual(["started"]);
  });

  it("brings the stopped hub back on the port it was stopped on, and saves that port for the next launch", async () => {
    const own = await fakeHub(OWN_HEALTH);
    const t = updateHub(found(own.port), { hubPort: null });
    expect(await t.hub.stopForUpdate()).toBe("stopped");
    t.hub.setResumeAfterUpdate(true);
    expect(t.events).toEqual([`resume=${own.port}`]);
    await t.hub.start();
    expect(t.runs.at(-1)).toEqual(["hub", "start", `--port=${own.port}`]);
    t.hub.setResumeAfterUpdate(false);
    expect(t.events.at(-1)).toBe("resume=off");
  });
});

describe("startHubArgs", () => {
  it("runs ndx hub start when there is no project, so the stopped hub comes back with its queue", () => {
    expect(startHubArgs({ ndxBin: "ndx", projectDir: null, port: null })).toEqual(["hub", "start"]);
    expect(startHubArgs({ ndxBin: "ndx", projectDir: null, port: 4555 })).toEqual(["hub", "start", "--port=4555"]);
    expect(startHubArgs({ ndxBin: "ndx", projectDir: "/repo", port: null })).toEqual(["start", "/repo"]);
  });
});
