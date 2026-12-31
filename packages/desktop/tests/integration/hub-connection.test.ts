import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";

import { locateHub } from "../../src/main/connection.js";
import { HubClient } from "../../src/main/hub-client.js";
import { deps, ndxHomes, TOKEN } from "../helpers/hub-fixtures.js";

interface Seen {
  method: string;
  url: string;
  headers: IncomingHttpHeaders;
}

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});
const ndxHome = ndxHomes(cleanups);

/** A loopback server answering like the hub's routes the desktop uses. */
async function fakeHub(healthPid: number, build?: unknown): Promise<{ port: number; seen: Seen[] }> {
  const seen: Seen[] = [];
  const server: Server = createServer((req, res) => {
    seen.push({ method: req.method ?? "", url: req.url ?? "", headers: req.headers });
    const authed = req.headers["x-ndx-token"] === TOKEN;
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(body));
    };
    if (!authed) return send(401, { error: "token required" });
    if (req.url === "/api/hub/health") return send(200, { ok: true, pid: healthPid, port: 0, ...(build !== undefined && { build }) });
    if (req.url === "/api/auth/nonce" && req.method === "POST") return send(200, { nonce: "single-use" });
    if (req.url === "/api/hub/projects") return send(200, { apiVersion: 1, projects: [] });
    if (req.url === "/p/new%20shop/app/") {
      res.writeHead(200, { "Content-Type": "text/html" });
      return res.end("<!doctype html>");
    }
    if (req.url === "/p/new%20shop/w/k/api/app/state") {
      const same = req.headers["if-none-match"] === '"v1"';
      res.writeHead(same ? 304 : 200, { ETag: '"v1"' });
      return res.end(same ? undefined : JSON.stringify({ contract: 1 }));
    }
    send(404, { error: "no" });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanups.push(() => server.close());
  return { port: (server.address() as AddressInfo).port, seen };
}

describe("HubClient", () => {
  it("sends the token as X-Ndx-Token and keeps it out of the object's enumerable state", async () => {
    const hub = await fakeHub(1);
    const client = new HubClient(hub.port, TOKEN);
    expect((await client.health()).status).toBe(200);
    expect(await client.mintNonce()).toBe("single-use");
    expect(hub.seen.every((s) => s.headers["x-ndx-token"] === TOKEN)).toBe(true);
    expect(JSON.stringify(client)).not.toContain(TOKEN);
    expect(Object.values(client)).not.toContain(TOKEN);
  });

  it("asks a project's server for its new pages with a GET, and reads 404 as having none", async () => {
    const hub = await fakeHub(1);
    const client = new HubClient(hub.port, TOKEN);
    expect((await client.appPages("new shop")).status).toBe(200);
    expect((await client.appPages("old")).status).toBe(404);
    expect(hub.seen.map((s) => `${s.method} ${s.url}`)).toEqual(["GET /p/new%20shop/app/", "GET /p/old/app/"]);
  });

  it("asks for one copy's records with the last answer's tag, and gets no body while nothing changed", async () => {
    const hub = await fakeHub(1);
    const client = new HubClient(hub.port, TOKEN);
    const at = { projectId: "new shop", worktreeKey: "k" };
    expect(await client.appState(at, null)).toEqual({ status: 200, body: { contract: 1 }, etag: '"v1"' });
    expect(await client.appState(at, '"v1"')).toEqual({ status: 304, body: null, etag: '"v1"' });
    expect(hub.seen.map((s) => s.headers["if-none-match"])).toEqual([undefined, '"v1"']);
  });

  it("mints no nonce without a token, and reports an unreachable hub as status 0", async () => {
    const hub = await fakeHub(1);
    expect(await new HubClient(hub.port, null).mintNonce()).toBeNull();
    expect(hub.seen).toHaveLength(0);
    const closed = await fakeHub(1);
    cleanups.pop()!();
    expect((await new HubClient(closed.port, TOKEN).health()).status).toBe(0);
  });
});

describe("locateHub", () => {
  it("finds the hub hub.pid records when its health answer names the same pid", async () => {
    const hub = await fakeHub(4242);
    const home = ndxHome({ "hub.pid": JSON.stringify({ pid: 4242, port: hub.port }), "auth.token": `${TOKEN}\n` });
    const location = await locateHub(home, null, deps(true));
    expect(location.kind).toBe("found");
    expect(location.kind === "found" && location.client.port).toBe(hub.port);
    expect(location.kind === "found" && location.buildVersion).toBeNull();
  });

  it("reports the hub's build version from health, and null for a malformed one", async () => {
    for (const [build, expected] of [
      [{ version: "1.0.1", sourceHash: null, packageRoot: "/x" }, "1.0.1"],
      [{ version: 7 }, null],
      [null, null],
    ] as const) {
      const hub = await fakeHub(4242, build);
      const home = ndxHome({ "hub.pid": JSON.stringify({ pid: 4242, port: hub.port }), "auth.token": TOKEN });
      expect(await locateHub(home, null, deps(true))).toMatchObject({ kind: "found", buildVersion: expected });
    }
  });

  it("is absent when the recorded pid is not a live process of this user, without sending the token", async () => {
    const hub = await fakeHub(4242);
    const home = ndxHome({ "hub.pid": JSON.stringify({ pid: 4242, port: hub.port }), "auth.token": TOKEN });
    expect((await locateHub(home, null, deps(false))).kind).toBe("absent");
    expect(hub.seen).toHaveLength(0);
  });

  it("is unresponsive — never absent — when a live recorded hub answers as someone else or not at all", async () => {
    const impostor = await fakeHub(9999);
    const home = ndxHome({ "hub.pid": JSON.stringify({ pid: 4242, port: impostor.port }), "auth.token": TOKEN });
    expect((await locateHub(home, null, deps(true))).kind).toBe("unresponsive");

    const gone = await fakeHub(4242);
    cleanups.pop()!();
    const silent = ndxHome({ "hub.pid": JSON.stringify({ pid: 4242, port: gone.port }), "auth.token": TOKEN });
    expect((await locateHub(silent, 5000, deps(true))).kind).toBe("unresponsive");
  });
});
