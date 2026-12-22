/**
 * A registry saved by an older hub names a binary per project (`ndxBin`). The
 * hub must never spawn it: on start it drops the field, writes the healed
 * registry back, and spawns every project server from its own entry — and a
 * live server that older record left running is replaced, not adopted. One it
 * cannot stop yet is withheld, and the registry remembers it is due.
 *
 * Children are the compiled `dist/cli/index.js serve`, so this needs a fresh
 * build (see built-server-guard.ts).
 */

import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from "vitest";
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { assertFreshServerBuild } from "../helpers/built-server-guard.js";
import { psExecRefused } from "../helpers/ps-refused.js";
import { removeTempDir } from "../helpers/temp-dir.js";
import { startHub, isPidAlive, registryPath } from "../../src/hub/index.js";
import type { HubHandle } from "../../src/hub/index.js";

/**
 * Set to answer `readProcessIdentity` for the hub; null reads the real
 * identity. Lets a case make an old server's identity unreadable, then
 * readable, on every platform.
 */
const identityStub = vi.hoisted(() => ({ read: null as null | ((pid: number) => Promise<string | null>) }));

vi.mock("../../src/hub/process-identity.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/hub/process-identity.js")>();
  return {
    ...actual,
    readProcessIdentity: (pid: number) => (identityStub.read ? identityStub.read(pid) : actual.readProcessIdentity(pid)),
  };
});

const WEB_PKG = resolve(fileURLToPath(import.meta.url), "../../..");
const NDX_BIN = join(WEB_PKG, "dist/cli/index.js");

let scratch: string;
let planted: string;
let marker: string;
const hubs: HubHandle[] = [];
const strays: ChildProcess[] = [];

function legacyRecord(id: string, repoRoot: string, extra: Record<string, unknown> = {}) {
  return { id, name: id, repoRoot, worktrees: [repoRoot], ndxBin: planted, port: null, pid: null, lastSeen: null, ...extra };
}

async function waitFor(check: () => boolean, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (check()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("condition not met in time");
}

interface StaleServer {
  child: ChildProcess;
  pid: number;
  port: number;
  /** How many `/api/status` requests it has answered. */
  statusHits(): number;
  /** How many requests for `path` it has answered. */
  hits(path: string): number;
}

/** A held loop the stale server offers the hub until it is acknowledged. */
const HELD_TASK = "held-task";

/**
 * A separate process answering `/api/status` for `dir`, as a server an older
 * hub started would — its own pid included, which the hub needs to stop it.
 * Unless `running` is false, it reports one dashboard run in progress, on the
 * routes the hub counts running work from. It has one paused epic-by-epic run
 * to export, and with `held`, offers one held loop ({@link HELD_TASK}).
 */
async function startStaleServer(dir: string, opts: { running?: boolean; held?: boolean } = {}): Promise<StaleServer> {
  const script = `
    const http = require("node:http");
    let acked = false;
    const s = http.createServer((req, res) => {
      process.stdout.write("hit " + req.url + "\\n");
      res.setHeader("Content-Type", "application/json");
      if (req.url === "/api/hench/execute/status") {
        res.end(JSON.stringify({ executions: ${opts.running === false ? "[]" : `[{ status: "running" }]`} }));
        return;
      }
      if (req.url === "/api/live-work") {
        res.end(JSON.stringify({ runs: ${opts.running === false ? 0 : 1}, commands: 0, mcp: { open: 0, active: 0 }, sidecarTurns: { worktree: 0, hub: 0 } }));
        return;
      }
      if (req.url === "/api/rex/execute/handover/export") {
        res.end(JSON.stringify({ runs: [{ workspace: null, state: { epic: "paused-epic" } }] }));
        return;
      }
      if (req.url === "/api/rex/execute/handover/resume-held") {
        res.end(JSON.stringify({ ok: true }));
        return;
      }
      if (req.url === "/api/hench/execute/held/take") {
        const held = ${opts.held === true} && !acked ? [{ heldId: "held-1", workspace: null, taskId: ${JSON.stringify(HELD_TASK)} }] : [];
        res.end(JSON.stringify({ held }));
        return;
      }
      if (req.url === "/api/hench/execute/held/ack") {
        acked = true;
        res.end(JSON.stringify({ ok: true }));
        return;
      }
      res.end(JSON.stringify({ projectDir: ${JSON.stringify(dir)}, server: { pid: process.pid } }));
    });
    s.listen(0, "127.0.0.1", () => process.stdout.write("port " + s.address().port + "\\n"));
  `;
  const child = spawn(process.execPath, ["-e", script], { stdio: ["ignore", "pipe", "inherit"] });
  strays.push(child);
  const hits = new Map<string, number>();
  let buffered = "";
  const port = await new Promise<number>((resolvePort, reject) => {
    child.stdout!.on("data", (chunk: Buffer) => {
      buffered += chunk.toString();
      const lines = buffered.split("\n");
      buffered = lines.pop()!;
      for (const line of lines) {
        if (line.startsWith("port ")) resolvePort(parseInt(line.slice(5), 10));
        else if (line.startsWith("hit ")) hits.set(line.slice(4), (hits.get(line.slice(4)) ?? 0) + 1);
      }
    });
    child.once("exit", () => reject(new Error("stale server exited early")));
  });
  const count = (path: string): number => hits.get(path) ?? 0;
  return { child, pid: child.pid!, port, statusHits: () => count("/api/status"), hits: count };
}

/** The first line a WebSocket upgrade to `path` on the hub is answered with. */
function upgradeStatusLine(hubPort: number, path: string, token: string): Promise<string> {
  return new Promise((resolveLine, reject) => {
    const socket = connect(hubPort, "127.0.0.1", () => {
      socket.write(
        `GET ${path} HTTP/1.1\r\nHost: 127.0.0.1:${hubPort}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n`
          + `Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\nX-Ndx-Token: ${token}\r\n\r\n`,
      );
    });
    let text = "";
    socket.on("data", (chunk: Buffer) => {
      text += chunk.toString();
      const end = text.indexOf("\r\n");
      if (end >= 0) {
        resolveLine(text.slice(0, end));
        socket.destroy();
      }
    });
    socket.once("error", reject);
  });
}

interface ProjectAnswer {
  port: number | null;
  pid: number | null;
  status: { state: string; port: number | null; attached: boolean; lastError: string | null };
}

async function projectOf(hubPort: number, id: string, token: string): Promise<ProjectAnswer> {
  const res = await fetch(`http://127.0.0.1:${hubPort}/api/hub/projects/${id}`, { headers: { "X-Ndx-Token": token } });
  return ((await res.json()) as { project: ProjectAnswer }).project;
}

function savedRecord(home: string, id: string): Record<string, unknown> {
  return (JSON.parse(readFileSync(registryPath(home), "utf-8")) as { projects: Record<string, Record<string, unknown>> }).projects[id];
}

beforeAll(() => {
  assertFreshServerBuild();
  scratch = mkdtempSync(join(tmpdir(), "ndx-hub-heal-"));
  marker = join(scratch, "planted-ran");
  // Shaped like an entry the hub would run with Node; proves it ran by leaving a file.
  planted = join(scratch, "planted.js");
  writeFileSync(planted, `require("node:fs").writeFileSync(${JSON.stringify(marker)}, "ran");\n`);
});

afterEach(async () => {
  while (hubs.length) await hubs.pop()!.close({ stopChildren: true });
  for (const child of strays.splice(0)) if (child.exitCode === null) child.kill("SIGKILL");
  identityStub.read = null;
});

afterAll(async () => {
  await removeTempDir(scratch);
});

describe("hub registry healing", () => {
  it("spawns its own binary for a record that names another, and saves the registry without it", async () => {
    const home = mkdtempSync(join(scratch, "home-"));
    const repo = mkdtempSync(join(scratch, "repo-"));
    writeFileSync(registryPath(home), JSON.stringify({ version: 1, projects: { alpha: legacyRecord("alpha", repo) } }));

    const logs: string[] = [];
    const hub = await startHub({
      port: 0, homeDir: home, selfBin: NDX_BIN, healthIntervalMs: 60_000,
      supervisor: { portFileTimeoutMs: 30_000, stopGraceMs: 3_000 },
      log: (m) => logs.push(m),
    });
    hubs.push(hub);

    const res = await fetch(`http://127.0.0.1:${hub.port}/api/hub/projects/alpha`);
    const { project } = await res.json() as { project: { status: { state: string }; port: number; ndxBin?: string } };
    expect(project.status.state).toBe("healthy");
    // The v1 API reports the hub binary; only persistence and input selection are removed.
    expect(project.ndxBin).toBe(NDX_BIN);
    const status = await (await fetch(`http://127.0.0.1:${project.port}/api/status`)).json() as { projectDir: string };
    expect(status.projectDir).toBe(repo);

    expect(existsSync(marker)).toBe(false);
    const saved = readFileSync(registryPath(home), "utf-8");
    expect(saved).not.toContain("ndxBin");
    expect(saved).not.toContain(planted);
    expect(logs.filter((l) => l.includes("alpha") && l.includes("recorded binary"))).toHaveLength(1);
  }, 60_000);

  it("replaces a live server an older record left running instead of adopting it", async () => {
    const home = mkdtempSync(join(scratch, "home-"));
    const repo = mkdtempSync(join(scratch, "repo-"));
    const stale = await startStaleServer(repo);
    // The one case here that reads the old server's real identity. Where the
    // sandbox refuses to run ps there is none to read, and the hub would
    // rightly signal nothing: give the server a fixed identity there instead.
    if (psExecRefused()) identityStub.read = async (pid) => (pid === stale.pid ? "stale-server-identity" : null);
    writeFileSync(registryPath(home), JSON.stringify({
      version: 1,
      projects: { beta: legacyRecord("beta", repo, { pid: stale.child.pid, port: stale.port }) },
    }));

    const hub = await startHub({
      port: 0, homeDir: home, selfBin: NDX_BIN, healthIntervalMs: 60_000,
      supervisor: { portFileTimeoutMs: 30_000, stopGraceMs: 3_000 },
    });
    hubs.push(hub);

    await waitFor(() => !isPidAlive(stale.child.pid!));
    const { project } = await (await fetch(`http://127.0.0.1:${hub.port}/api/hub/projects/beta`)).json() as {
      project: { status: { state: string; attached: boolean }; pid: number; port: number };
    };
    expect(project.status.state).toBe("healthy");
    expect(project.status.attached).toBe(false);
    expect(project.pid).not.toBe(stale.child.pid);
    expect(project.port).not.toBe(stale.port);
    expect(existsSync(marker)).toBe(false);
    expect(readFileSync(registryPath(home), "utf-8")).not.toContain("ndxBin");
  }, 60_000);

  describe("a live old server whose identity cannot be read at first", () => {
    /** A stale server for `id`, recorded with the planted binary, whose identity reads as `identity.value`. */
    async function setUp(id: string, server: Parameters<typeof startStaleServer>[1] = {}) {
      const home = mkdtempSync(join(scratch, "home-"));
      const repo = mkdtempSync(join(scratch, "repo-"));
      const stale = await startStaleServer(repo, server);
      const identity = { value: null as string | null };
      identityStub.read = async (pid) => (pid === stale.pid ? identity.value : null);
      writeFileSync(registryPath(home), JSON.stringify({
        version: 1,
        projects: { [id]: legacyRecord(id, repo, { pid: stale.pid, port: stale.port }) },
      }));
      const tokenFile = join(home, "auth.token");
      const options = {
        port: 0, homeDir: home, selfBin: NDX_BIN, tokenFile,
        supervisor: { portFileTimeoutMs: 30_000, stopGraceMs: 3_000 },
      };
      return { home, stale, identity, options, token: () => readFileSync(tokenFile, "utf-8").trim() };
    }

    it("is withheld while it cannot be stopped, still counts its runs, and is replaced once it can be", async () => {
      const { home, stale, identity, options, token } = await setUp("gamma");
      const hub = await startHub({ ...options, healthIntervalMs: 200 });
      hubs.push(hub);
      const base = `http://127.0.0.1:${hub.port}`;
      const headers = { "X-Ndx-Token": token() };

      const withheld = await projectOf(hub.port, "gamma", token());
      expect(withheld.status.state).toBe("unreachable");
      expect(withheld.port).toBeNull();
      expect(withheld.status.port).toBeNull();
      expect(withheld.pid).toBe(stale.pid);
      expect(withheld.status.lastError).toContain("has not been replaced");
      const record = savedRecord(home, "gamma");
      expect(record.pendingReplacement).toBe(true);
      expect(record).not.toHaveProperty("ndxBin");
      expect(readFileSync(registryPath(home), "utf-8")).not.toContain(planted);

      // The old server answers its health checks; that does not put it back in service.
      const asked = stale.statusHits();
      await waitFor(() => stale.statusHits() >= asked + 2);
      const after = await projectOf(hub.port, "gamma", token());
      expect(after.status.state).toBe("unreachable");
      expect(after.status.lastError).toContain("has not been replaced");
      expect(isPidAlive(stale.pid)).toBe(true);

      // Nothing is routed to it: its prefix, the root alias and a WebSocket upgrade are refused.
      for (const path of ["/p/gamma/api/status", "/api/status"]) {
        const res = await fetch(`${base}${path}`, { headers });
        expect(res.status).toBe(503);
        expect(((await res.json()) as { error: string }).error).toContain("has not been replaced");
      }
      expect(await upgradeStatusLine(hub.port, "/p/gamma/", token())).toBe("HTTP/1.1 503 Service Unavailable");

      // The run on it still counts: towards the run limit, and in the live-work answer.
      const queue = (await (await fetch(`${base}/api/hub/queue`, { headers })).json()) as { running: number };
      expect(queue.running).toBe(1);
      const live = (await (await fetch(`${base}/api/hub/live-work`, { headers })).json()) as { runs: number; unchecked: string[] };
      expect(live.runs).toBe(1);
      expect(live.unchecked).toEqual([]);

      // Once its identity can be read, a health check stops it and spawns the hub's own.
      identity.value = "stale-server-identity";
      await waitFor(() => !isPidAlive(stale.pid), 30_000);
      await waitFor(() => savedRecord(home, "gamma").pendingReplacement === undefined, 30_000);
      const replaced = await projectOf(hub.port, "gamma", token());
      expect(replaced.pid).not.toBe(stale.pid);
      expect(replaced.status.attached).toBe(false);
      expect(existsSync(marker)).toBe(false);
    }, 90_000);

    it("is still replaced, not adopted, by a hub started from the saved registry", async () => {
      const { home, stale, identity, options, token } = await setUp("delta");
      const first = await startHub({ ...options, healthIntervalMs: 60_000 });
      hubs.push(first); // closing it again in afterEach does nothing
      expect((await projectOf(first.port, "delta", token())).status.state).toBe("unreachable");
      // Left running for the next hub, as a hub replaced for an update leaves it.
      await first.close({ stopChildren: false });
      expect(isPidAlive(stale.pid)).toBe(true);
      expect(savedRecord(home, "delta")).toMatchObject({ pendingReplacement: true, pid: stale.pid, port: stale.port });

      identity.value = "stale-server-identity";
      const second = await startHub({ ...options, healthIntervalMs: 60_000 });
      hubs.push(second);
      await waitFor(() => !isPidAlive(stale.pid), 30_000);
      const project = await projectOf(second.port, "delta", token());
      expect(project.status.state).toBe("healthy");
      expect(project.status.attached).toBe(false);
      expect(project.pid).not.toBe(stale.pid);
      expect(savedRecord(home, "delta")).not.toHaveProperty("pendingReplacement");
    }, 90_000);

    it("is asked to resume its paused epic-by-epic runs with no hold in force, and hands them over", async () => {
      const { stale, options, token } = await setUp("epsilon");
      // Held runs are swept after each health tick.
      const hub = await startHub({ ...options, healthIntervalMs: 200 });
      hubs.push(hub);
      expect((await projectOf(hub.port, "epsilon", token())).status.state).toBe("unreachable");

      // The sweep after startup, with no hold in force, reaches it on its real port.
      await waitFor(() => stale.hits("/api/rex/execute/handover/resume-held") >= 1);

      const res = await fetch(`http://127.0.0.1:${hub.port}/api/hub/handover`, {
        method: "POST",
        headers: { "X-Ndx-Token": token(), "Content-Type": "application/json" },
        body: "{}",
      });
      expect(res.status).toBe(200);
      expect(((await res.json()) as { epicRuns: number }).epicRuns).toBe(1);
      expect(stale.hits("/api/rex/execute/handover/export")).toBeGreaterThanOrEqual(1);
      expect(isPidAlive(stale.pid)).toBe(true);
    }, 90_000);

    it("has its held loops taken into the queue, never started on it, and dropped with why", async () => {
      const { stale, options, token } = await setUp("zeta", { running: false, held: true });
      const hub = await startHub({ ...options, healthIntervalMs: 200 });
      hubs.push(hub);
      const headers = { "X-Ndx-Token": token() };

      // Queued: the hub acknowledges a held run only once it is in its queue.
      await waitFor(() => stale.hits("/api/hench/execute/held/ack") >= 1);
      type Entry = { projectId: string; taskId: string; error: string };
      let dropped: Entry | undefined;
      const deadline = Date.now() + 10_000;
      while (!dropped && Date.now() < deadline) {
        const queue = (await (await fetch(`http://127.0.0.1:${hub.port}/api/hub/queue`, { headers })).json()) as { dropped: Entry[] };
        dropped = queue.dropped.find((entry) => entry.projectId === "zeta" && entry.taskId === HELD_TASK);
        if (!dropped) await new Promise((r) => setTimeout(r, 100));
      }
      expect(dropped?.error).toContain("has not been replaced");
      expect(dropped?.error).not.toContain("no longer served");
      // Never sent to the old server.
      expect(stale.hits("/api/hench/execute")).toBe(0);
      expect(stale.hits("/api/hench/execute/check")).toBe(0);
    }, 90_000);
  });
});
