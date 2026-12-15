import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { locateHub, type LocateDeps } from "../../src/main/connection.js";
import { HubClient } from "../../src/main/hub-client.js";

const TOKEN = "per-user-token-value";

interface Seen {
  method: string;
  url: string;
  headers: IncomingHttpHeaders;
}

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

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
    send(404, { error: "no" });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanups.push(() => server.close());
  return { port: (server.address() as AddressInfo).port, seen };
}

function ndxHome(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "ndx-desktop-hub-"));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  for (const [name, content] of Object.entries(files)) writeFileSync(join(dir, name), content);
  return dir;
}

function deps(alive: boolean, seenClients: HubClient[] = []): LocateDeps {
  return {
    isOwnProcess: () => alive,
    makeClient: (port, token) => {
      const client = new HubClient(port, token);
      seenClients.push(client);
      return client;
    },
  };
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

  it("is absent with no hub.pid, on the configured port or the override, and sends nothing", async () => {
    const clients: HubClient[] = [];
    expect(await locateHub(ndxHome({}), null, deps(true, clients))).toMatchObject({ kind: "absent", port: 3117 });
    expect(await locateHub(ndxHome({ "config.json": JSON.stringify({ hub: { port: 4555 } }) }), null, deps(true, clients))).toMatchObject({ kind: "absent", port: 4555 });
    expect(await locateHub(ndxHome({}), 4999, deps(true, clients))).toMatchObject({ kind: "absent", port: 4999 });
    expect(clients).toHaveLength(0);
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
