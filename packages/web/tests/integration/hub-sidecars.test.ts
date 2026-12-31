/**
 * Extension sidecars in the hub: lazy start on `/x/<name>/`, health wait and
 * its 503, idle stop, crash restart with backoff, the memory floor, and
 * shutdown; the proxy's token check, credential stripping and base path. The sidecar is a small fixture script; the launch plan is
 * injected, standing in for `ndx extensions sidecar <name> --json` (tested in
 * the root suite, tests/e2e/cli-extensions.test.js). `ndxCliPlanner` is
 * exercised against a fake CLI that prints what core prints.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { once } from "node:events";
import { createServer as createHttpServer } from "node:http";
import { connect, createServer as createTcpServer } from "node:net";
import type { AddressInfo, Socket } from "node:net";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { SIDECAR_PORT_ATTEMPTS, SIDECAR_SETTLE_MS, SIDECAR_START_TIMEOUT_MS, SidecarManager, isPidAlive, ndxCliPlanner, startHub } from "../../src/hub/index.js";
import type { EnsureResult, HubHandle, PlanResult, SidecarManagerOptions, SidecarPlan } from "../../src/hub/index.js";
import { removeTempDir } from "../helpers/temp-dir.js";

const FIXTURE = [
  `const http = require("node:http");`,
  `const mode = process.env.SIDECAR_MODE;`,
  `process.stdin.resume(); process.stdin.on("end", () => process.exit(0));`,
  `const admitted = (req) => req.headers["x-ndx-sidecar-secret"] === process.env.NDX_SIDECAR_SECRET;`,
  // With SIDECAR_EXITED, records its pid there as it exits on its own: proof of the exit that a reused pid cannot fake.
  `if (process.env.SIDECAR_EXITED) process.on("exit", () => require("node:fs").appendFileSync(process.env.SIDECAR_EXITED, process.pid + "\\n"));`,
  // With SIDECAR_LIFELINE, holds a connection to that port until the process ends, however it ends (see `openLifeline`).
  `if (process.env.SIDECAR_LIFELINE) require("node:net").connect(Number(process.env.SIDECAR_LIFELINE), "127.0.0.1").on("error", () => {});`,
  // Ignores the stop request: only the force kill after the grace ends it.
  `if (mode === "stubborn") process.on("SIGTERM", () => console.log("ignoring SIGTERM"));`,
  `if (mode === "crash") { console.log("crashing"); process.exit(3); }`,
  `if (mode === "never-healthy") { console.log("hanging"); setInterval(() => {}, 1000); }`,
  // Loses the port: binds only once another server holds it, then exits a moment after EADDRINUSE.
  `else if (mode === "lost-race") {`,
  `  const net = require("node:net");`,
  `  const port = Number(process.env.PORT);`,
  `  const bindOnceTaken = () => {`,
  `    const probe = net.connect(port, "127.0.0.1");`,
  `    probe.on("error", () => setTimeout(bindOnceTaken, 10));`,
  `    probe.on("connect", () => {`,
  `      probe.destroy();`,
  `      const server = net.createServer();`,
  `      server.on("error", (err) => { console.log("bind failed: " + err.code); setTimeout(() => process.exit(1), 100); });`,
  `      server.listen(port, "127.0.0.1");`,
  `    });`,
  `  };`,
  `  bindOnceTaken();`,
  `}`,
  // Holds its own port, so its server's listen fails with EADDRINUSE on every start.
  `else if (mode === "port-taken") {`,
  `  const net = require("node:net");`,
  `  const port = Number(process.env.PORT);`,
  `  net.createServer().listen(port, "127.0.0.1", () => {`,
  `    const server = net.createServer();`,
  `    server.on("error", (err) => { console.log("listen failed: " + err.message); process.exit(1); });`,
  `    server.listen(port, "127.0.0.1");`,
  `  });`,
  `}`,
  // Takes every health request and never answers it, so the hub stays inside that poll.
  `else if (mode === "hang-health") {`,
  `  http.createServer((req) => { if (req.url === "/healthz") console.log("health asked"); }).listen(Number(process.env.PORT), "127.0.0.1");`,
  `}`,
  `else {`,
  `  const serve = () => {`,
  `  const server = http.createServer((req, res) => {`,
  // Breaks the contract: answers health 200 whatever the secret.
  `    if (mode === "unchecked" && req.url === "/healthz") { console.log("health asked"); res.writeHead(200); res.end("ok"); return; }`,
  `    if (!admitted(req)) { res.writeHead(Number(process.env.SIDECAR_REJECT || 403)).end("Rejected"); return; }`,
  `    if (req.url === "/healthz") { res.writeHead(200); res.end("ok"); return; }`,
  `    if (req.url === "/die") { res.writeHead(200); res.end("bye", () => process.exit(1)); return; }`,
  `    console.log("request " + req.url);`,
  `    if (req.url.startsWith("/redirect?to=")) { res.writeHead(302, { Location: decodeURIComponent(req.url.slice(13)) }); res.end(); return; }`,
  `    if (req.url === "/hold") { res.writeHead(200); res.write("held"); return; }`,
  `    res.writeHead(200, { "Content-Type": "application/json" });`,
  `    res.end(JSON.stringify({ path: req.url, port: process.env.PORT, name: process.env.NDX_EXTENSION_NAME, basePath: process.env.NDX_BASE_PATH, headers: req.headers }));`,
  `  });`,
  `  server.on("upgrade", (req, socket) => {`,
  `    if (!admitted(req)) { socket.end("HTTP/1.1 403 Forbidden\\r\\nConnection: close\\r\\n\\r\\n"); return; }`,
  `    console.log("upgrade " + req.url);`,
  `    if (req.url === "/ws-hold") { socket.write("HTTP/1.1 101 Switching Protocols\\r\\nUpgrade: websocket\\r\\nConnection: Upgrade\\r\\n\\r\\n"); socket.on("end", () => socket.end()); return; }`,
  `    socket.end("HTTP/1.1 101 Switching Protocols\\r\\nUpgrade: websocket\\r\\nConnection: Upgrade\\r\\n\\r\\n" + JSON.stringify({ path: req.url, headers: req.headers }));`,
  `  });`,
  // Reports the host it asked for and what the OS answered, before the line that says it listens or failed (see `bindReport`).
  `  const host = process.env.SIDECAR_HOST || "127.0.0.1";`,
  `  const report = (outcome) => console.log("bind " + JSON.stringify({ host, ...outcome }));`,
  `  server.on("error", (err) => { report({ error: err.code, address: err.address }); console.log("listen failed: " + err.message); process.exit(1); });`,
  `  server.listen(Number(process.env.PORT), host, () => { report({ address: server.address().address }); console.log("listening on " + process.env.PORT); });`,
  `  };`,
  // With SIDECAR_GO, binds only once that file exists, so a test can take the port first.
  `  const go = process.env.SIDECAR_GO;`,
  `  const waitForGo = () => (require("node:fs").existsSync(go) ? serve() : setTimeout(waitForGo, 10));`,
  `  if (go) waitForGo(); else serve();`,
  `}`,
].join("\n");

let dir: string;
let bin: string;
const managers: SidecarManager[] = [];
/** `/x/recon/~<key>/`: the mount a browser reaches a sidecar under when the token is on. */
const KEYED_MOUNT = /^[/]x[/]recon[/]~[A-Za-z0-9_-]{16,}[/]$/;
const hubs: HubHandle[] = [];
const lifelines: Lifeline[] = [];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "ndx-hub-sidecars-"));
  bin = join(dir, "serve.cjs");
  writeFileSync(bin, FIXTURE);
});

afterEach(async () => {
  vi.restoreAllMocks();
  while (hubs.length) await hubs.pop()!.close({ stopChildren: true });
  while (managers.length) await managers.pop()!.stopAll();
  while (lifelines.length) await lifelines.pop()!.close();
  await removeTempDir(dir);
});

function planFor(name: string, mode = "ok", idleStopMinutes = 15, env: Record<string, string> = {}): SidecarPlan {
  return {
    name,
    execPath: process.execPath,
    bin,
    // Not `dir`: Windows locks a live process's cwd, so a sidecar still
    // exiting at teardown would keep the temp dir from being removed.
    cwd: tmpdir(),
    env: { ...process.env, NDX_EXTENSION_NAME: name, SIDECAR_MODE: mode, ...env },
    health: "/healthz",
    idleStopMinutes,
    logFile: join(dir, "ext", name, "logs", "sidecar.log"),
  };
}

/** The suite's start timeout: `manager`'s default. */
const START_TIMEOUT_MS = 10_000;

/** A manager whose plan is `mode` for every name, counting how often it was asked. */
function manager(mode = "ok", overrides: Partial<SidecarManagerOptions> = {}): { m: SidecarManager; asked: () => number } {
  let asked = 0;
  const m = new SidecarManager({
    plan: async (name): Promise<PlanResult> => {
      asked++;
      return { ok: true, plan: planFor(name, mode) };
    },
    memoryFloorBytes: 0,
    freeMemory: () => null,
    startTimeoutMs: START_TIMEOUT_MS,
    healthPollMs: 50,
    stopGraceMs: 2_000,
    ...overrides,
  });
  managers.push(m);
  return { m, asked: () => asked };
}

/**
 * Moves `Date.now` forward by `ms` from here on, so a start deadline (computed
 * from it) passes at the exact point a test needs, not after a real wait.
 * The suite's afterEach restores it, whether the test passed or not.
 */
function advanceClock(ms: number): void {
  const realNow = Date.now.bind(Date);
  vi.spyOn(Date, "now").mockImplementation(() => realNow() + ms);
}

/** A `log` option and a promise of the first line containing `text`: a gate on the event, not on a clock. */
function logGate(text: string): { log: (message: string) => void; seen: Promise<void> } {
  let resolveSeen!: () => void;
  const seen = new Promise<void>((resolve) => {
    resolveSeen = resolve;
  });
  return { log: (message) => { if (message.includes(text)) resolveSeen(); }, seen };
}

/** Every port the hub started the sidecar on, from its "starting … on port" lines. */
function startedPorts(logFile: string): number[] {
  if (!existsSync(logFile)) return [];
  return Array.from(readFileSync(logFile, "utf-8").matchAll(/starting .* on port (\d+)/g), (match) => Number(match[1]));
}

/** What the fixture's one bind asked for and got: the address it listens on, or the bind error's code and address. */
function bindReport(logFile: string): { host: string; address: string; error?: string } {
  const reports = Array.from(readFileSync(logFile, "utf-8").matchAll(/^bind (.*)$/gm), (match) => match[1]);
  expect(reports).toHaveLength(1);
  return JSON.parse(reports[0]);
}

/** Resolves once `done` holds, looking every 10 ms. */
async function until(done: () => boolean): Promise<void> {
  while (!done()) await new Promise((resolve) => setTimeout(resolve, 10));
}

/** How long a stopped sidecar's lifeline may take to close: far under the test timeout, so a sidecar left running fails the assertion. */
const LIFELINE_CLOSE_MS = 5_000;

interface Lifeline {
  /** The fixture's environment: makes it hold the connection. */
  env: Record<string, string>;
  /** Whether a sidecar has connected. */
  opened: () => boolean;
  /** "closed" once every connection made has closed; "never opened" when none was made, which proves no exit. */
  outcome: () => Promise<"closed" | "still open" | "never opened">;
  close: () => Promise<void>;
}

/**
 * A server the sidecar stays connected to for its whole life. The OS closes
 * the connection when the process ends, even by a signal, which runs no exit
 * handler; and a reused pid cannot fake it. The suite's afterEach closes it.
 */
async function openLifeline(): Promise<Lifeline> {
  const sockets: Socket[] = [];
  const closes: Promise<void>[] = [];
  const server = createTcpServer((socket) => {
    sockets.push(socket);
    closes.push(new Promise((resolve) => socket.once("close", () => resolve())));
    // Windows resets the connection of a terminated process; "close" follows.
    socket.on("error", () => {});
    // Unread, the socket would never see its end.
    socket.resume();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const lifeline: Lifeline = {
    env: { SIDECAR_LIFELINE: String((server.address() as AddressInfo).port) },
    opened: () => sockets.length > 0,
    outcome: async () => {
      if (!sockets.length) return "never opened";
      let timer: NodeJS.Timeout | undefined;
      const limit = new Promise<"still open">((resolve) => {
        timer = setTimeout(() => resolve("still open"), LIFELINE_CLOSE_MS);
      });
      try {
        return await Promise.race([Promise.all(closes).then(() => "closed" as const), limit]);
      } finally {
        clearTimeout(timer);
      }
    },
    close: async () => {
      const closed = once(server, "close");
      server.close();
      for (const socket of sockets) socket.destroy();
      await closed;
    },
  };
  lifelines.push(lifeline);
  return lifeline;
}

interface Squat {
  m: SidecarManager;
  pending: Promise<EnsureResult>;
  /** Whether `pending` has answered: no wait on the squatter may outlast it. */
  settled: () => boolean;
  port: number;
  /** The launch secret of the sidecar whose port is held. */
  secret: string;
  /** The secret header of each request the squatter received. */
  received: string[];
  /** Lets the sidecar bind. */
  go: () => void;
  /** Whether the hub ever marked the sidecar running. */
  everRunning: () => boolean;
  /** Asks the squatter itself, so any request sent to it earlier is in `received` first; adds {@link MARKER} to it. */
  mark: () => Promise<void>;
}

/** The secret header of {@link Squat.mark}'s request. */
const MARKER = "marker";

/**
 * Starts a sidecar and holds its port with another server before the sidecar
 * may bind; `status` is that server's answer to its nth request, held until it
 * resolves.
 */
async function withSquatter(
  status: (nth: number) => number | Promise<number>,
  env: Record<string, string>,
  body: (squat: Squat) => Promise<void>,
  overrides: Partial<SidecarManagerOptions> = {},
): Promise<void> {
  const goFile = join(dir, "go");
  const logs: string[] = [];
  const { m } = manager("ok", {
    healthPollMs: 20,
    log: (message) => logs.push(message),
    plan: async (name) => ({ ok: true, plan: planFor(name, "ok", 15, { SIDECAR_GO: goFile, ...env }) }),
    ...overrides,
  });
  let settled = false;
  const pending = m.ensure("recon").finally(() => { settled = true; });
  const logFile = planFor("recon").logFile;
  await until(() => startedPorts(logFile).length > 0);
  const [port] = startedPorts(logFile);
  const received: string[] = [];
  const squatter = createHttpServer((req, res) => {
    received.push(String(req.headers["x-ndx-sidecar-secret"]));
    void Promise.resolve(status(received.length)).then((code) => {
      res.writeHead(code);
      res.end("not recon");
    });
  });
  squatter.listen(port, "127.0.0.1");
  await once(squatter, "listening");
  try {
    await body({
      m,
      pending,
      settled: () => settled,
      port,
      secret: m.secret("recon")!,
      received,
      go: () => writeFileSync(goFile, ""),
      everRunning: () => logs.some((line) => line.includes("sidecar recon up")),
      mark: async () => {
        await (await fetch(`http://127.0.0.1:${port}/`, { headers: { "X-Ndx-Sidecar-Secret": MARKER } })).text();
      },
    });
  } finally {
    squatter.closeAllConnections();
    squatter.close();
  }
}

describe("SidecarManager", () => {
  it("gives a sidecar 20 s to answer health by default", () => {
    // The contract docs/architecture/extensions.md promises extension authors.
    expect(SIDECAR_START_TIMEOUT_MS).toBe(20_000);
  });

  it("starts on first use on a loopback port and waits for health; concurrent first requests share one start", async () => {
    const { m, asked } = manager();
    const [a, b] = await Promise.all([m.ensure("recon"), m.ensure("recon")]);
    expect(a).toEqual(b);
    expect(a.ok).toBe(true);
    expect(asked()).toBe(1);

    const port = (a as { port: number }).port;
    const body = await (await fetch(`http://127.0.0.1:${port}/anything`, { headers: { "X-Ndx-Sidecar-Secret": m.secret("recon")! } })).json();
    expect(body).toMatchObject({ path: "/anything", port: String(port), name: "recon" });

    const [status] = m.list();
    expect(status).toMatchObject({ name: "recon", state: "running", port });
    expect(isPidAlive(status.pid!)).toBe(true);
    // The fixture logs before it can answer health, and stdout to a file is synchronous.
    const log = readFileSync(planFor("recon").logFile, "utf-8");
    expect(log).toContain(`starting ${bin} on port ${port}`);
    expect(log).toContain(`listening on ${port}`);
  });

  it("rejects direct loopback requests and replaces a spoofed secret at the proxy", async () => {
    const { m } = manager();
    const started = await m.ensure("recon");
    expect(started.ok).toBe(true);
    const port = (started as { port: number }).port;
    expect((await fetch(`http://127.0.0.1:${port}/healthz`)).status).toBe(403);
    expect((await fetch(`http://127.0.0.1:${port}/healthz`, { headers: { "X-Ndx-Sidecar-Secret": "wrong" } })).status).toBe(403);
    expect(m.secret("recon")).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(m.list())).not.toContain(m.secret("recon"));
  });

  it.each(["request", "sweep"])("stops revoked sidecars with open sockets on %s", async (mode) => {
    let enabled = true;
    const { m } = manager("ok", { plan: async (name) => enabled
      ? { ok: true, plan: planFor(name) }
      : { ok: false, reason: "refused", error: "disabled or approval no longer matches" } });
    expect((await m.ensure("recon")).ok).toBe(true);
    const pid = m.list()[0].pid!;
    m.openSocket("recon");
    enabled = false;
    if (mode === "request") expect(await m.ensure("recon")).toMatchObject({ ok: false, status: 404 });
    else await m.sweepIdle();
    expect(m.list()[0].state).toBe("stopped");
    expect(isPidAlive(pid)).toBe(false);
    expect(await m.ensure("recon")).toMatchObject({ ok: false, status: 404 });
  });

  it("answers 503 naming the log file when health never answers, and stops the process", async () => {
    const { m } = manager("never-healthy", { startTimeoutMs: 1_000 });
    const result = await m.ensure("recon");
    const logFile = planFor("recon").logFile;
    expect(result).toMatchObject({ ok: false, status: 503, logFile });
    expect((result as { error: string }).error).toBe(`The recon sidecar did not answer /healthz within 1s. See ${logFile}`);
    expect(m.list()[0]).toMatchObject({ state: "stopped", pid: null, recentCrashes: 1 });
  });

  it("never marks running a sidecar that loses its port to a server that answers health first", async () => {
    const { m } = manager("lost-race", { healthPollMs: 20, settleMs: 1_000 });
    const logFile = planFor("recon").logFile;
    const pending = m.ensure("recon");

    // The port the hub picked, from its start line; then take it before the bin can.
    let port = 0;
    while (!port) {
      const match = existsSync(logFile) ? /on port (\d+)/.exec(readFileSync(logFile, "utf-8")) : null;
      if (match) port = Number(match[1]);
      else await new Promise((resolve) => setTimeout(resolve, 10));
    }
    const squatter = createHttpServer((_req, res) => {
      res.writeHead(200);
      res.end("not recon");
    });
    squatter.listen(port, "127.0.0.1");
    await once(squatter, "listening");
    try {
      const result = await pending;
      expect(result).toMatchObject({ ok: false, status: 503, logFile });
      expect((result as { error: string }).error).toBe(
        `The recon sidecar exited with code 1 right after a 200 from /healthz. See ${logFile}`,
      );
      expect(m.list()[0]).toMatchObject({ state: "stopped", port: null, recentCrashes: 1 });
      expect(readFileSync(logFile, "utf-8")).toContain("bind failed: EADDRINUSE");
    } finally {
      squatter.closeAllConnections();
      squatter.close();
    }
  });

  it("never marks running a sidecar slower to bind than the settle time, nor sends its secret to the server on its port", async () => {
    await withSquatter(() => 200, {}, async (squat) => {
      // Several probes, over longer than the settle time, before the sidecar may bind.
      await until(() => squat.settled() || squat.received.length > 0);
      const first = performance.now();
      await until(() => squat.settled() || (squat.received.length >= 5 && performance.now() - first > 2 * SIDECAR_SETTLE_MS));
      squat.go();
      const logFile = planFor("recon").logFile;
      expect(await squat.pending).toMatchObject({
        ok: false,
        status: 503,
        error: `The recon sidecar exited with code 1 right after a 200 from /healthz. See ${logFile}`,
      });
      expect(squat.everRunning()).toBe(false);
      expect(squat.m.list()[0]).toMatchObject({ state: "stopped", port: null, recentCrashes: 1 });
      expect(startedPorts(logFile)).toEqual([squat.port]);
      // One wrong secret for the whole launch, of the real one's shape.
      expect(squat.secret).toMatch(/^[0-9a-f]{64}$/);
      expect(squat.received).not.toContain(squat.secret);
      expect(new Set(squat.received).size).toBe(1);
      expect(squat.received[0]).toMatch(/^[0-9a-f]{64}$/);
    });
  });

  // Where the OS lets the two share the port, the sidecar never exits; elsewhere its bind fails.
  it.each(["0.0.0.0", "::"])("never marks running a sidecar bound to %s while another server holds 127.0.0.1 on its port", async (host) => {
    const lifeline = await openLifeline();
    await withSquatter(() => 200, { SIDECAR_HOST: host, ...lifeline.env }, async (squat) => {
      await until(() => squat.settled() || lifeline.opened());
      // A second probe means the hub has judged the first answer: a bind failure is then no lost port to retry.
      await until(() => squat.settled() || squat.received.length >= 2);
      squat.go();
      const logFile = planFor("recon").logFile;
      await until(() => squat.settled() || readFileSync(logFile, "utf-8").includes(`listening on ${squat.port}`));
      if (!squat.settled()) {
        const probes = squat.received.length;
        await until(() => squat.settled() || squat.received.length >= probes + 3);
        advanceClock(START_TIMEOUT_MS + 1);
      }
      const result = await squat.pending;
      expect(result).toMatchObject({ ok: false, status: 503 });
      const bind = bindReport(logFile);
      expect(bind.host).toBe(host);
      expect(bind.address).toBe(host);
      if (bind.error === undefined) {
        expect((result as { error: string }).error).toContain(`something on port ${squat.port} answered /healthz with 200 to a wrong X-Ndx-Sidecar-Secret`);
      } else {
        expect(bind.error).toBe("EADDRINUSE");
        expect((result as { error: string }).error).toBe(`The recon sidecar exited with code 1 right after a 200 from /healthz. See ${logFile}`);
      }
      expect(squat.everRunning()).toBe(false);
      expect(squat.received).not.toContain(squat.secret);
      expect(squat.m.list()[0]).toMatchObject({ state: "stopped", pid: null, recentCrashes: 1 });
      expect(await lifeline.outcome()).toBe("closed");
    });
  });

  it.each([401, 403])("starts a sidecar that rejects a wrong secret with %i", async (status) => {
    const { m } = manager("ok", { plan: async (name) => ({ ok: true, plan: planFor(name, "ok", 15, { SIDECAR_REJECT: String(status) }) }) });
    const started = await m.ensure("recon");
    expect(started).toMatchObject({ ok: true });
    expect((await fetch(`http://127.0.0.1:${(started as { port: number }).port}/healthz`)).status).toBe(status);
    expect(m.list()[0]).toMatchObject({ state: "running", recentCrashes: 0 });
  });

  it("never marks running, nor sends the secret to, a server on the port alternating 503 and 200", async () => {
    await withSquatter((nth) => (nth % 2 ? 503 : 200), {}, async (squat) => {
      await until(() => squat.settled() || squat.received.length > 0);
      const first = performance.now();
      await until(() => squat.settled() || (squat.received.length >= 6 && performance.now() - first > 2 * SIDECAR_SETTLE_MS));
      // The sidecar has not bound, and is alive past the settle time.
      const [status] = squat.m.list();
      expect(status.state).toBe("starting");
      expect(isPidAlive(status.pid!)).toBe(true);
      advanceClock(START_TIMEOUT_MS + 1);
      const result = await squat.pending;
      expect(result).toMatchObject({ ok: false, status: 503 });
      // The 200 is what the answer names, not the 503s.
      expect((result as { error: string }).error).toContain(`something on port ${squat.port} answered /healthz with 200 to a wrong X-Ndx-Sidecar-Secret`);
      expect(squat.everRunning()).toBe(false);
      expect(squat.received).not.toContain(squat.secret);
      expect(squat.m.list()[0]).toMatchObject({ state: "stopped", pid: null, recentCrashes: 1 });
    });
  });

  it("never sends the secret to a server answering a wrong one with 404, and answers 503 naming that status", async () => {
    await withSquatter(() => 404, {}, async (squat) => {
      await until(() => squat.settled() || squat.received.length >= 4);
      advanceClock(START_TIMEOUT_MS + 1);
      expect(await squat.pending).toMatchObject({
        ok: false,
        status: 503,
        error: `The recon sidecar did not start within ${START_TIMEOUT_MS / 1000}s: something on port ${squat.port} answered /healthz with 404 to a wrong X-Ndx-Sidecar-Secret; a sidecar must answer 401 or 403 to one. Either another server holds the port, or the sidecar does not reject the secret that way on its health path. See ${planFor("recon").logFile}`,
      });
      expect(squat.received).not.toContain(squat.secret);
      expect(squat.m.list()[0]).toMatchObject({ state: "stopped", pid: null, recentCrashes: 1 });
    });
  });

  it("never marks running a server that rejects the first wrong secret and answers the last with 404", async () => {
    // Each poll asks wrong, real, wrong.
    await withSquatter((nth) => [403, 200, 404][(nth - 1) % 3], {}, async (squat) => {
      await until(() => squat.settled() || squat.received.length >= 7);
      advanceClock(START_TIMEOUT_MS + 1);
      const result = await squat.pending;
      expect(result).toMatchObject({ ok: false, status: 503 });
      expect((result as { error: string }).error).toContain("answered /healthz with 404 to a wrong X-Ndx-Sidecar-Secret");
      expect(squat.everRunning()).toBe(false);
    });
  });

  it("answers a stop during a held first probe at once, and sends nothing more to the port", async () => {
    let release!: (status: number) => void;
    const held = new Promise<number>((resolve) => { release = resolve; });
    // healthTimeoutMs is past the start time: only the stop can end the probe.
    await withSquatter(() => held, {}, async (squat) => {
      await until(() => squat.settled() || squat.received.length > 0);
      expect(await squat.m.stop("recon")).toBe(true);
      const answeredBeforeRelease = squat.settled();
      release(403);
      const logFile = planFor("recon").logFile;
      expect(await squat.pending).toMatchObject({ ok: false, status: 503, error: `The recon sidecar was stopped before answering /healthz. See ${logFile}` });
      await squat.mark();
      expect(squat.received).toEqual([expect.stringMatching(/^[0-9a-f]{64}$/), MARKER]);
      expect(squat.received).not.toContain(squat.secret);
      expect(answeredBeforeRelease).toBe(true);
      expect(squat.m.list()[0]).toMatchObject({ state: "stopped", pid: null, recentCrashes: 0 });
    }, { healthTimeoutMs: 60_000 });
  });

  it("sends nothing more to the port of a sidecar that exits during a held first probe, and starts it on another", async () => {
    let release!: (status: number) => void;
    const held = new Promise<number>((resolve) => { release = resolve; });
    // healthTimeoutMs is past the start time: only the exit can end the probe.
    await withSquatter(() => held, {}, async (squat) => {
      await until(() => squat.settled() || squat.received.length > 0);
      const { pid } = squat.m.list()[0];
      // Its port is held, so it fails to bind and exits.
      squat.go();
      await until(() => squat.settled() || squat.m.list()[0].pid !== pid);
      release(403);
      const result = await squat.pending;
      await squat.mark();
      expect(squat.received).toEqual([expect.stringMatching(/^[0-9a-f]{64}$/), MARKER]);
      expect(squat.received).not.toContain(squat.secret);
      expect(result).toMatchObject({ ok: true });
      expect(startedPorts(planFor("recon").logFile)).toEqual([squat.port, (result as { port: number }).port]);
      expect(squat.m.list()[0]).toMatchObject({ state: "running", recentCrashes: 0 });
    }, { healthTimeoutMs: 60_000 });
  });

  it("never takes for the sidecar a server that refuses the first probe and answers 200 to every later one", async () => {
    await withSquatter((nth) => (nth === 1 ? 503 : 200), {}, async (squat) => {
      await until(() => squat.settled() || squat.received.length >= 6);
      squat.go();
      expect(await squat.pending).toMatchObject({ ok: false, status: 503 });
      expect(squat.everRunning()).toBe(false);
      expect(squat.m.list()[0]).toMatchObject({ state: "stopped", pid: null, recentCrashes: 1 });
    });
  });

  it("answers 503 saying so when a sidecar answers health 200 to a wrong secret, with one crash and no process left", async () => {
    const lifeline = await openLifeline();
    const { m } = manager("unchecked", {
      healthPollMs: 20,
      plan: async (name) => ({ ok: true, plan: planFor(name, "unchecked", 15, lifeline.env) }),
    });
    const logFile = planFor("recon").logFile;
    let settled = false;
    const pending = m.ensure("recon").finally(() => { settled = true; });
    await until(() => settled || (lifeline.opened() && existsSync(logFile) && readFileSync(logFile, "utf-8").split("health asked").length > 3));
    const { port } = m.list()[0];
    advanceClock(START_TIMEOUT_MS + 1);

    expect(await pending).toMatchObject({
      ok: false,
      status: 503,
      error: `The recon sidecar did not start within ${START_TIMEOUT_MS / 1000}s: something on port ${port} answered /healthz with 200 to a wrong X-Ndx-Sidecar-Secret. Either another server holds the port, or the sidecar does not check the secret on its health path. See ${logFile}`,
    });
    expect(m.list()[0]).toMatchObject({ state: "stopped", pid: null, recentCrashes: 1 });
    expect(await lifeline.outcome()).toBe("closed");
  });

  it("starts a sidecar again on another port when a holder that does not answer health takes its port first", async () => {
    const go = join(dir, "go");
    const { m } = manager("ok", { healthPollMs: 20, plan: async (name) => ({ ok: true, plan: planFor(name, "ok", 15, { SIDECAR_GO: go }) }) });
    const logFile = planFor("recon").logFile;
    const pending = m.ensure("recon");

    // The port of the first start, from its line in the log; the fixture binds only once `go` exists.
    let lost = 0;
    while (!lost) {
      [lost = 0] = startedPorts(logFile);
      if (!lost) await new Promise((resolve) => setTimeout(resolve, 10));
    }
    const holder = createHttpServer((_req, res) => {
      res.writeHead(404);
      res.end("not recon");
    });
    holder.listen(lost, "127.0.0.1");
    await once(holder, "listening");
    writeFileSync(go, "");
    try {
      const result = await pending;
      expect(result).toMatchObject({ ok: true });
      const port = (result as { port: number }).port;
      expect(port).not.toBe(lost);
      expect(startedPorts(logFile)).toEqual([lost, port]);
      expect(m.list()[0]).toMatchObject({ state: "running", port, recentCrashes: 0 });
      expect(readFileSync(logFile, "utf-8")).toContain(`listen failed: listen EADDRINUSE: address already in use 127.0.0.1:${lost}`);
    } finally {
      holder.closeAllConnections();
      holder.close();
    }
  });

  it("answers 503 and records one crash when every start loses its port", async () => {
    const { m } = manager("port-taken", { healthPollMs: 20 });
    const logFile = planFor("recon").logFile;
    const result = await m.ensure("recon");
    expect(result).toMatchObject({ ok: false, status: 503, logFile });
    expect((result as { error: string }).error).toBe(`The recon sidecar exited with code 1 before answering /healthz. See ${logFile}`);
    expect(startedPorts(logFile)).toHaveLength(SIDECAR_PORT_ATTEMPTS);
    expect(m.list()[0]).toMatchObject({ state: "stopped", pid: null, recentCrashes: 1 });
  });

  it("starts once and records one crash when a sidecar exits before answering for another reason", async () => {
    const { m } = manager("crash", { healthPollMs: 20 });
    const logFile = planFor("recon").logFile;
    expect(await m.ensure("recon")).toMatchObject({ ok: false, status: 503 });
    expect(startedPorts(logFile)).toHaveLength(1);
    expect(m.list()[0]).toMatchObject({ state: "stopped", pid: null, recentCrashes: 1 });
  });

  it("leaves a sidecar stopped during a retry on another port stopped, with no crash and no process", async () => {
    let m!: SidecarManager;
    let stopped: Promise<boolean> | null = null;
    let retried = "";
    const exited = join(dir, "exited");
    ({ m } = manager("port-taken", {
      healthPollMs: 20,
      plan: async (name) => ({ ok: true, plan: planFor(name, "port-taken", 15, { SIDECAR_EXITED: exited }) }),
      log: (message) => {
        // Logged after the lost start's exit and before the next port is asked for.
        if (!message.includes("lost port")) return;
        retried = message;
        stopped = m.stop("recon");
      },
    }));
    const logFile = planFor("recon").logFile;

    expect(await m.ensure("recon")).toMatchObject({ ok: false, status: 404, reason: "refused" });
    expect(await stopped).toBe(true);
    expect(m.list()[0]).toMatchObject({ state: "stopped", pid: null, recentCrashes: 0 });
    expect(startedPorts(logFile)).toHaveLength(1);
    // The lost start's own exit record, written by that process as it exited.
    expect(readFileSync(exited, "utf-8").split("\n")).toContain(/\(pid (\d+)\)/.exec(retried)![1]);
  });

  it("answers a plan refused after a lost port as on a first start, with one start and no crash", async () => {
    let disabled = false;
    let asked = 0;
    const { m } = manager("port-taken", {
      healthPollMs: 20,
      // The extension is disabled once the first start has lost its port.
      log: (message) => { if (message.includes("lost port")) disabled = true; },
      plan: async (name): Promise<PlanResult> => {
        asked++;
        return disabled
          ? { ok: false, reason: "refused", error: "Error: the sidecar of recon is not started: it is disabled" }
          : { ok: true, plan: planFor(name, "port-taken") };
      },
    });
    const logFile = planFor("recon").logFile;
    const result = await m.ensure("recon");
    expect(result).toMatchObject({ ok: false, status: 404, reason: "refused", error: "Error: the sidecar of recon is not started: it is disabled" });
    expect(asked).toBe(2);
    expect(startedPorts(logFile)).toHaveLength(1);
    expect(m.list()[0]).toMatchObject({ state: "stopped", pid: null, recentCrashes: 0 });
  });

  it("starts no retry when available memory falls to the floor after a lost port, and records no crash", async () => {
    let low = false;
    const { m, asked } = manager("port-taken", {
      healthPollMs: 20,
      memoryFloorBytes: 2 * 1024 ** 3,
      freeMemory: () => (low ? 2 * 1024 ** 3 : null),
      log: (message) => { if (message.includes("lost port")) low = true; },
    });
    const logFile = planFor("recon").logFile;
    const result = await m.ensure("recon");
    expect(result).toMatchObject({ ok: false, status: 503 });
    expect((result as { error: string }).error).toMatch(/^Not starting the recon sidecar: 2048 MB of memory is available, at or below the hub's memory floor of 2048 MB/);
    expect(asked()).toBe(1);
    expect(startedPorts(logFile)).toHaveLength(1);
    expect(m.list()[0]).toMatchObject({ state: "stopped", pid: null, recentCrashes: 0 });
  });

  it.each([
    ["a first start", 1],
    ["a retry on another port", 2],
  ])("answers a stop during %s's last health poll, past the deadline, as a stop with no crash", async (_start, starts) => {
    let asked = 0;
    const { m } = manager("hang-health", {
      healthPollMs: 20,
      // The health request hangs; the deadline, not this, must end the poll.
      healthTimeoutMs: 60_000,
      plan: async (name) => {
        asked++;
        return { ok: true, plan: planFor(name, asked < starts ? "port-taken" : "hang-health") };
      },
    });
    const logFile = planFor("recon").logFile;
    let settled = false;
    const pending = m.ensure("recon").finally(() => { settled = true; });

    // Logged by the fixture as it takes the health request it never answers: the hub is inside that poll.
    while (!settled && !(existsSync(logFile) && readFileSync(logFile, "utf-8").includes("health asked"))) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    // Past the deadline, which was set before the first spawn, without waiting out the start time.
    advanceClock(START_TIMEOUT_MS + 1);
    const stopped = await m.stop("recon");
    const result = await pending;

    expect(stopped).toBe(true);
    expect(result).toMatchObject({ ok: false, status: 503, error: `The recon sidecar was stopped before answering /healthz. See ${logFile}` });
    expect(startedPorts(logFile)).toHaveLength(starts);
    expect(m.list()[0]).toMatchObject({ state: "stopped", pid: null, recentCrashes: 0, lastError: expect.stringContaining("stopped before answering") });
  });

  it("spawns no retry once the start time has run out, answering one timeout and recording one crash", async () => {
    let asked = 0;
    const { m } = manager("port-taken", {
      healthPollMs: 20,
      plan: async (name) => {
        asked++;
        // The deadline was set before the first spawn: the re-plan moves the clock past it.
        if (asked === 2) advanceClock(START_TIMEOUT_MS + 1);
        return { ok: true, plan: planFor(name, "port-taken") };
      },
    });
    const logFile = planFor("recon").logFile;
    const result = await m.ensure("recon");
    expect(result).toMatchObject({ ok: false, status: 503, error: `The recon sidecar did not answer /healthz within ${START_TIMEOUT_MS / 1000}s. See ${logFile}` });
    expect(asked).toBe(2);
    expect(startedPorts(logFile)).toHaveLength(1);
    expect(m.list()[0]).toMatchObject({ state: "stopped", pid: null, recentCrashes: 1 });
  });

  it("stops an idle sidecar after idleStopMinutes, but never one with a request in flight or an open WebSocket", async () => {
    let now = 1_000_000;
    const { m } = manager("ok", { now: () => now });
    const started = await m.ensure("recon");
    expect(started.ok).toBe(true);
    const pid = m.list()[0].pid!;

    now += 15 * 60_000;
    const closeSocket = m.openSocket("recon");
    await m.sweepIdle();
    expect(m.list()[0].state).toBe("running");
    closeSocket();

    const endRequest = m.beginRequest("recon");
    now += 15 * 60_000;
    await m.sweepIdle();
    expect(m.list()[0].state).toBe("running");
    endRequest();
    endRequest(); // a second release does not count twice

    now += 14 * 60_000;
    await m.sweepIdle();
    expect(m.list()[0].state).toBe("running");
    now += 60_000;
    await m.sweepIdle();
    expect(m.list()[0]).toMatchObject({ state: "stopped", recentCrashes: 0 });
    // sweepIdle resolves once the stop has waited for the exit.
    expect(isPidAlive(pid)).toBe(false);
  });

  it("never lets a stopped instance's connections close against its replacement's counts", async () => {
    let now = 2_000_000;
    const { m } = manager("ok", { now: () => now });
    expect((await m.ensure("recon")).ok).toBe(true);
    const closeOldSocket = m.openSocket("recon");
    const endOldRequest = m.beginRequest("recon");
    await m.stop("recon");

    expect((await m.ensure("recon")).ok).toBe(true);
    m.openSocket("recon");
    m.beginRequest("recon");
    closeOldSocket();
    endOldRequest();
    expect(m.list()[0].openSockets).toBe(1);

    now += 60 * 60_000;
    await m.sweepIdle();
    expect(m.list()[0].state).toBe("running");
  });

  it("kills a sidecar that does not answer its stop request, and starts a new one on the next request", async () => {
    const { m } = manager("stubborn", { stopGraceMs: 500 });
    expect((await m.ensure("recon")).ok).toBe(true);
    const pid = m.list()[0].pid!;

    // The caller gets its answer once the grace runs out and the kill lands.
    expect(await m.stop("recon")).toBe(true);
    // stop() resolves only after the escalation to a kill: the stop request
    // was ignored, and the instance is gone from the manager either way.
    expect(m.list()[0]).toMatchObject({ state: "stopped", recentCrashes: 0 });

    const again = await m.ensure("recon");
    expect(again.ok).toBe(true);
    expect(m.list()[0].pid).not.toBe(pid);
  });

  it("restarts a crashed sidecar on the next request", async () => {
    const exited = logGate("exited with code 1");
    const { m, asked } = manager("ok", { log: exited.log });
    const first = await m.ensure("recon");
    const pid = m.list()[0].pid!;
    await fetch(`http://127.0.0.1:${(first as { port: number }).port}/die`, { headers: { "X-Ndx-Sidecar-Secret": m.secret("recon")! } }).then((r) => r.text());
    await exited.seen;
    expect(m.list()[0].state).toBe("stopped");
    expect(m.list()[0]).toMatchObject({ recentCrashes: 1, lastError: "exited with code 1" });

    const second = await m.ensure("recon");
    expect(second.ok).toBe(true);
    expect(m.list()[0].pid).not.toBe(pid);
    expect(asked()).toBe(2);
  });

  it("restarts a sidecar that exits while a request revalidates its plan, rather than refusing", async () => {
    const exited = logGate("exited with code 1");
    let hold: Promise<void> | null = null;
    let release!: () => void;
    let resolveAsked!: () => void;
    const asked = new Promise<void>((resolve) => {
      resolveAsked = resolve;
    });
    const { m } = manager("ok", {
      log: exited.log,
      plan: async (name): Promise<PlanResult> => {
        if (hold) {
          resolveAsked();
          await hold;
        }
        return { ok: true, plan: planFor(name) };
      },
    });
    const first = await m.ensure("recon");
    const pid = m.list()[0].pid!;
    hold = new Promise<void>((resolve) => {
      release = resolve;
    });

    // Still `running` to the hub, so this request revalidates; the sidecar dies while the plan is held.
    const revalidating = m.ensure("recon");
    await asked;
    hold = null;
    await fetch(`http://127.0.0.1:${(first as { port: number }).port}/die`, { headers: { "X-Ndx-Sidecar-Secret": m.secret("recon")! } }).then((r) => r.text());
    await exited.seen;
    release();

    expect(await revalidating).toMatchObject({ ok: true });
    expect(m.list()[0]).toMatchObject({ state: "running", recentCrashes: 1 });
    expect(m.list()[0].pid).not.toBe(pid);
  });

  it("leaves a sidecar stopped on purpose while a request revalidates its plan stopped", async () => {
    let hold: Promise<void> | null = null;
    let release!: () => void;
    let resolveAsked!: () => void;
    const asked = new Promise<void>((resolve) => {
      resolveAsked = resolve;
    });
    const { m } = manager("ok", {
      plan: async (name): Promise<PlanResult> => {
        if (hold) {
          resolveAsked();
          await hold;
        }
        return { ok: true, plan: planFor(name) };
      },
    });
    // A failed first start would also leave it stopped with a crash: report it here.
    expect(await m.ensure("recon")).toMatchObject({ ok: true });
    hold = new Promise<void>((resolve) => {
      release = resolve;
    });

    const revalidating = m.ensure("recon");
    await asked;
    expect(await m.stop("recon")).toBe(true);
    release();

    expect(await revalidating).toMatchObject({ ok: false, status: 404, reason: "refused" });
    expect(m.list()[0]).toMatchObject({ state: "stopped", pid: null, recentCrashes: 0 });
  });

  it("leaves a sidecar that crashes and is then stopped on purpose while a request revalidates its plan stopped", async () => {
    const exited = logGate("exited with code 1");
    let hold: Promise<void> | null = null;
    let release!: () => void;
    let resolveAsked!: () => void;
    const asked = new Promise<void>((resolve) => {
      resolveAsked = resolve;
    });
    const { m } = manager("ok", {
      log: exited.log,
      plan: async (name): Promise<PlanResult> => {
        if (hold) {
          resolveAsked();
          await hold;
        }
        return { ok: true, plan: planFor(name) };
      },
    });
    const first = await m.ensure("recon");
    hold = new Promise<void>((resolve) => {
      release = resolve;
    });

    const revalidating = m.ensure("recon");
    await asked;
    hold = null;
    await fetch(`http://127.0.0.1:${(first as { port: number }).port}/die`, { headers: { "X-Ndx-Sidecar-Secret": m.secret("recon")! } }).then((r) => r.text());
    await exited.seen;
    await m.stop("recon");
    release();

    expect(await revalidating).toMatchObject({ ok: false, status: 404, reason: "refused" });
    expect(m.list()[0]).toMatchObject({ state: "stopped", pid: null });
  });

  it("backs off after three crashes in five minutes, and starts again once they age out", async () => {
    let now = 5_000_000;
    const { m, asked } = manager("crash", { now: () => now });
    for (let i = 0; i < 3; i++) {
      const result = await m.ensure("recon");
      expect(result).toMatchObject({ ok: false, status: 503 });
      expect((result as { error: string }).error).toMatch(/^The recon sidecar exited with code 3 before answering \/healthz\. See /);
      now += 10_000;
    }
    expect(asked()).toBe(3);

    const refused = await m.ensure("recon");
    expect(refused).toMatchObject({ ok: false, status: 503, retryAfterSeconds: 270 });
    expect((refused as { error: string }).error).toMatch(/^The recon sidecar crashed 3 times in the last 5 minutes; the hub tries again in 270s\. See .*sidecar\.log$/);
    expect(asked()).toBe(3);

    now += 270_000;
    await m.ensure("recon");
    expect(asked()).toBe(4);
  });

  it("refuses to start below the memory floor, without asking n-dx", async () => {
    const { m, asked } = manager("ok", { memoryFloorBytes: 2 * 1024 ** 3, freeMemory: () => 512 * 1024 ** 2 });
    const result = await m.ensure("recon");
    expect(result).toMatchObject({ ok: false, status: 503 });
    expect((result as { error: string }).error).toBe(
      "Not starting the recon sidecar: 512 MB of memory is available, at or below the hub's memory floor of 2048 MB (hub.memoryFloorBytes). Free some memory, or lower the floor.",
    );
    expect(asked()).toBe(0);
    expect(m.list()[0].pid).toBeNull();
  });

  it("answers the plan's refusals as 404 with core's reason, and 503 with no n-dx CLI to ask", async () => {
    const refusing = new SidecarManager({
      plan: async (name) => (name === "ghost"
        ? { ok: false, reason: "none", error: "Error: No installed extension named 'ghost' declares a sidecar" }
        : { ok: false, reason: "refused", error: "Error: unapproved — fix: ndx extensions enable recon" }),
      memoryFloorBytes: 0,
      freeMemory: () => null,
    });
    expect(await refusing.ensure("ghost")).toMatchObject({ ok: false, status: 404, reason: "none" });
    expect(await refusing.ensure("recon")).toMatchObject({
      ok: false,
      status: 404,
      reason: "refused",
      error: "Error: unapproved — fix: ndx extensions enable recon",
    });

    const blind = new SidecarManager({ plan: null, memoryFloorBytes: 0, freeMemory: () => null });
    expect(await blind.ensure("recon")).toMatchObject({ ok: false, status: 503, error: expect.stringMatching(/no n-dx CLI/) });
    expect(await blind.ensure("Not_A_Name")).toMatchObject({ ok: false, status: 404 });
  });

  it("cancels a pending launch when stopped before its plan resolves", async () => {
    const gate = gatedPlan();
    const { m } = manager("ok", { plan: gate.plan });
    const starting = m.ensure("recon");
    await gate.asked;
    expect(await m.stop("recon")).toBe(true);
    gate.release();
    expect(await starting).toMatchObject({ ok: false, status: 404 });
    expect(m.list()[0].pid).toBeNull();
    expect(existsSync(planFor("recon").logFile)).toBe(false);
  });

  it("spawns nothing once stopAll has begun, including a start whose plan was in flight", async () => {
    const gate = gatedPlan();
    const { m } = manager("ok", { plan: gate.plan });
    const inFlight = m.ensure("recon");
    await gate.asked;
    await m.stopAll();
    gate.release();

    expect(await inFlight).toMatchObject({ ok: false, status: 503, error: "Not starting the recon sidecar: the hub is shutting down." });
    expect(await m.ensure("other")).toMatchObject({ ok: false, status: 503 });
    expect(gate.count()).toBe(1);
    expect(m.list().every((s) => s.pid === null)).toBe(true);
    // The spawn path writes its "starting" line first, so no log file means no process.
    expect(existsSync(planFor("recon").logFile)).toBe(false);
  });
});

/** A plan that resolves only on `release()`, with a promise of its first call. */
function gatedPlan(): { plan: SidecarManagerOptions["plan"]; asked: Promise<void>; release: () => void; count: () => number } {
  let count = 0;
  let resolveAsked!: () => void;
  const asked = new Promise<void>((resolve) => {
    resolveAsked = resolve;
  });
  let release!: () => void;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  return {
    plan: async (name): Promise<PlanResult> => {
      count++;
      resolveAsked();
      await released;
      return { ok: true, plan: planFor(name) };
    },
    asked,
    release,
    count: () => count,
  };
}

describe("ndxCliPlanner", () => {
  it("parses core's plan, and its refusal", async () => {
    const cli = join(dir, "fake-cli.cjs");
    writeFileSync(cli, [
      `const name = process.argv[4];`,
      `if (process.argv[2] !== "extensions" || process.argv[3] !== "sidecar" || process.argv[5] !== "--json") process.exit(9);`,
      `if (name === "recon") { console.log(JSON.stringify({ name, bin: "/x/serve.js", health: "/", idleStopMinutes: 15 })); process.exit(0); }`,
      `console.log(JSON.stringify({ error: "Error: no sidecar", reason: "none" })); console.error("Error: no sidecar"); process.exit(2);`,
    ].join("\n"));
    const plan = ndxCliPlanner(cli, dir);
    expect(await plan("recon")).toMatchObject({ ok: true, plan: { name: "recon", bin: "/x/serve.js" } });
    expect(await plan("ghost")).toEqual({ ok: false, reason: "none", error: "Error: no sidecar" });
  });
});

describe("hub /x/<name>/", () => {
  it("starts the sidecar on the first request, forwards with the prefix stripped, and stops it on close", async () => {
    let asked = 0;
    const hub = await startHub({
      port: 0,
      homeDir: join(dir, "home"),
      keepAlive: true,
      healthIntervalMs: 60_000,
      sidecars: {
        plan: async (name) => {
          asked++;
          return { ok: true, plan: planFor(name) };
        },
        memoryFloorBytes: 0,
        freeMemory: () => null,
        healthPollMs: 50,
        stopGraceMs: 2_000,
      },
    });
    hubs.push(hub);

    const res = await fetch(`http://127.0.0.1:${hub.port}/x/recon/page?q=1`, { headers: { "X-Ndx-Sidecar-Secret": "spoofed" } });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ path: "/page?q=1", name: "recon" });
    // The bare mount redirects to its trailing slash, so the app's relative links resolve under it.
    const bare = await fetch(`http://127.0.0.1:${hub.port}/x/recon?q=2`, { redirect: "manual" });
    expect(bare.status).toBe(308);
    expect(bare.headers.get("location")).toBe("/x/recon/?q=2");
    expect((await (await fetch(`http://127.0.0.1:${hub.port}/x/recon`)).json()).path).toBe("/");
    expect(asked).toBe(2);

    const bad = await fetch(`http://127.0.0.1:${hub.port}/x/Bad_Name/`);
    expect(bad.status).toBe(404);
    expect(await bad.json()).toMatchObject({ reason: "none" });

    const served = await fetch(`http://127.0.0.1:${hub.port}/x/recon/`).then((r) => r.json());
    expect(readFileSync(planFor("recon").logFile, "utf-8")).toContain("starting");

    hubs.pop();
    await hub.close({ stopChildren: false });
    // No sidecar survives its hub, whatever happens to the project servers.
    const port = Number(served.port);
    await expect(fetch(`http://127.0.0.1:${port}/healthz`)).rejects.toThrow();
  });

  it("maps a sidecar's root-relative redirect under the mount, and forwards one already under it unchanged", async () => {
    const hub = await startHub({
      port: 0,
      homeDir: join(dir, "home"),
      keepAlive: true,
      healthIntervalMs: 60_000,
      sidecars: { plan: async (name) => ({ ok: true, plan: planFor(name) }), memoryFloorBytes: 0, freeMemory: () => null, healthPollMs: 50 },
    });
    hubs.push(hub);
    const redirect = async (to: string) =>
      (await fetch(`http://127.0.0.1:${hub.port}/x/recon/redirect?to=${encodeURIComponent(to)}`, { redirect: "manual" })).headers.get("location");

    expect(await redirect("/done")).toBe("/x/recon/done");
    // Built from X-Ndx-Base-Path, as docs/extensions/hub-api.md advises.
    expect(await redirect("/x/recon/done")).toBe("/x/recon/done");
    expect(await redirect("/x/recon")).toBe("/x/recon");
    expect(await redirect("/x/recon?tab=2")).toBe("/x/recon?tab=2");
    expect(await redirect("/x/recon#a")).toBe("/x/recon#a");
    // A path that only starts with the name is not under the mount.
    expect(await redirect("/x/recondite")).toBe("/x/recon/x/recondite");
  });

  it("leaves no sidecar behind when a request starts one while the hub is closing", async () => {
    const gate = gatedPlan();
    const hub = await startHub({
      port: 0,
      homeDir: join(dir, "home"),
      keepAlive: true,
      healthIntervalMs: 60_000,
      sidecars: { plan: gate.plan, memoryFloorBytes: 0, freeMemory: () => null, healthPollMs: 50, stopGraceMs: 2_000 },
    });
    const port = hub.port;
    const request = fetch(`http://127.0.0.1:${port}/x/recon/`).then((r) => r.status, () => "closed");
    await gate.asked;
    const closing = hub.close({ stopChildren: true });
    // The listener is gone at once, not after the stops.
    await expect(fetch(`http://127.0.0.1:${port}/x/other/`)).rejects.toThrow();
    gate.release();
    await closing;

    // Answered 503 before closeAllConnections, or cut off by it; never served.
    expect([503, "closed"]).toContain(await request);
    expect(existsSync(planFor("recon").logFile)).toBe(false);
    expect(gate.count()).toBe(1);
  });

  it("answers a refused start with its status, error and log file", async () => {
    const hub = await startHub({
      port: 0,
      homeDir: join(dir, "home"),
      keepAlive: true,
      healthIntervalMs: 60_000,
      sidecars: {
        plan: async (name) => ({ ok: true, plan: planFor(name, "crash") }),
        memoryFloorBytes: 0,
        freeMemory: () => null,
        healthPollMs: 50,
      },
    });
    hubs.push(hub);

    const res = await fetch(`http://127.0.0.1:${hub.port}/x/recon/`);
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.log).toBe(planFor("recon").logFile);
    expect(body.error).toContain(body.log);
  });

  it("answers a disabled or unapproved name 404 with the reason", async () => {
    const hub = await startHub({
      port: 0,
      homeDir: join(dir, "home"),
      keepAlive: true,
      healthIntervalMs: 60_000,
      sidecars: {
        plan: async () => ({ ok: false, reason: "refused", error: "Error: the sidecar of recon is not started: it is disabled" }),
        memoryFloorBytes: 0,
        freeMemory: () => null,
      },
    });
    hubs.push(hub);

    const res = await fetch(`http://127.0.0.1:${hub.port}/x/recon/`);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "Error: the sidecar of recon is not started: it is disabled", reason: "refused" });
  });

  describe("idle stop through the proxy", () => {
    /** The hub's log lines, and a promise that a sidecar was stopped as idle and has exited. */
    function hubLog(): {
      lines: string[];
      log: (message: string) => void;
      idleStopped: (name: string) => Promise<void>;
    } {
      const lines: string[] = [];
      const waiters: Array<{ text: string; resolve: () => void }> = [];
      const until = (text: string): Promise<void> => lines.some((l) => l.includes(text))
        ? Promise.resolve()
        : new Promise<void>((resolve) => { waiters.push({ text, resolve }); });
      return {
        lines,
        log: (message) => {
          lines.push(message);
          for (const w of waiters) if (message.includes(w.text)) w.resolve();
        },
        // The idle line is logged before the stop; wait for the exit too, or
        // its log file in the temp dir is still open at teardown on Windows.
        idleStopped: async (name) => {
          await until(`sidecar ${name}: idle`);
          const up = lines.find((l) => l.includes(`sidecar ${name} up (pid `))!;
          const pid = Number(/\(pid (\d+)/.exec(up)![1]);
          while (isPidAlive(pid)) await new Promise((resolve) => setTimeout(resolve, 20));
        },
      };
    }

    /** A hub sweeping every 50 ms for sidecars that idle out at once: only a count the proxy holds keeps one up. */
    async function idleHub(log: (message: string) => void, plan?: (name: string) => Promise<PlanResult>): Promise<HubHandle> {
      const hub = await startHub({
        port: 0,
        homeDir: join(dir, "home"),
        keepAlive: true,
        healthIntervalMs: 60_000,
        sidecarSweepMs: 50,
        log,
        sidecars: {
          plan: plan ?? (async (name) => ({ ok: true, plan: planFor(name, "ok", 0) })),
          memoryFloorBytes: 0,
          freeMemory: () => null,
          healthPollMs: 50,
          stopGraceMs: 2_000,
        },
      });
      hubs.push(hub);
      return hub;
    }

    /** Use `other` once and wait for the sweep that stops it, which judges every sidecar in the same pass. */
    async function sweepPast(hub: HubHandle, idleStopped: (name: string) => Promise<void>): Promise<void> {
      expect(await (await fetch(`http://127.0.0.1:${hub.port}/x/other/`)).json()).toMatchObject({ name: "other" });
      await idleStopped("other");
    }

    it("holds a sidecar up while a proxied request is in flight", async () => {
      const { lines, log, idleStopped } = hubLog();
      const hub = await idleHub(log);
      const held = new AbortController();
      const res = await fetch(`http://127.0.0.1:${hub.port}/x/recon/hold`, { signal: held.signal });
      const first = await res.body!.getReader().read();
      expect(new TextDecoder().decode(first.value)).toBe("held");

      await sweepPast(hub, idleStopped);
      expect(lines.join("\n")).not.toContain("sidecar recon: idle");

      held.abort();
      await idleStopped("recon");
    });

    it("holds a sidecar up while a proxied WebSocket is open", async () => {
      const { lines, log, idleStopped } = hubLog();
      const hub = await idleHub(log);
      const socket = connect(hub.port, "127.0.0.1");
      socket.write(
        `GET /x/recon/ws-hold HTTP/1.1\r\nHost: 127.0.0.1:${hub.port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n` +
        "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n",
      );
      const [answer] = (await once(socket, "data")) as [Buffer];
      expect(answer.toString("utf-8").split("\r\n")[0]).toBe("HTTP/1.1 101 Switching Protocols");

      await sweepPast(hub, idleStopped);
      expect(lines.join("\n")).not.toContain("sidecar recon: idle");

      socket.destroy();
      await idleStopped("recon");
    });

    it("neither counts nor forwards a request whose client left during the cold start, so the sidecar still idles out", async () => {
      const { log, idleStopped } = hubLog();
      let release!: () => void;
      const released = new Promise<void>((resolve) => { release = resolve; });
      let markAsked!: () => void;
      const asked = new Promise<void>((resolve) => { markAsked = resolve; });
      const hub = await idleHub(log, async (name) => {
        markAsked();
        await released;
        return { ok: true, plan: planFor(name, "ok", 0) };
      });

      const client = connect(hub.port, "127.0.0.1");
      client.write(`GET /x/recon/aborted HTTP/1.1\r\nHost: 127.0.0.1:${hub.port}\r\n\r\n`);
      await asked;
      client.destroy();
      // A round trip on a fresh connection: the hub reads the abandoned
      // connection's close before this request, which was sent after it.
      expect((await fetch(`http://127.0.0.1:${hub.port}/api/hub/health`)).ok).toBe(true);
      release();

      // The sidecar log is complete once its process has exited.
      await idleStopped("recon");
      expect(readFileSync(planFor("recon").logFile, "utf-8")).not.toContain("request /aborted");
    });

    it("neither counts nor forwards a WebSocket whose client left during the cold start, so the sidecar still idles out", async () => {
      const { log, idleStopped } = hubLog();
      let release!: () => void;
      const released = new Promise<void>((resolve) => { release = resolve; });
      let markAsked!: () => void;
      const asked = new Promise<void>((resolve) => { markAsked = resolve; });
      const hub = await idleHub(log, async (name) => {
        markAsked();
        await released;
        return { ok: true, plan: planFor(name, "ok", 0) };
      });

      // /ws-hold holds the handshake open, so a forwarded upgrade would keep
      // the sidecar counted, and up, for good.
      const client = connect(hub.port, "127.0.0.1");
      client.write(
        `GET /x/recon/ws-hold HTTP/1.1\r\nHost: 127.0.0.1:${hub.port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n` +
        "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n",
      );
      await asked;
      client.destroy();
      expect((await fetch(`http://127.0.0.1:${hub.port}/api/hub/health`)).ok).toBe(true);
      release();

      await idleStopped("recon");
      expect(readFileSync(planFor("recon").logFile, "utf-8")).not.toContain("upgrade /ws-hold");
    });
  });

  describe("with the per-user token", () => {
    let hub: HubHandle;
    let token: string;
    let asked: number;

    beforeEach(async () => {
      asked = 0;
      const tokenFile = join(dir, "home", "auth.token");
      hub = await startHub({
        port: 0,
        homeDir: join(dir, "home"),
        tokenFile,
        keepAlive: true,
        healthIntervalMs: 60_000,
        sidecars: {
          plan: async (name) => {
            asked++;
            return { ok: true, plan: planFor(name) };
          },
          memoryFloorBytes: 0,
          freeMemory: () => null,
          healthPollMs: 50,
          stopGraceMs: 2_000,
        },
      });
      hubs.push(hub);
      token = readFileSync(tokenFile, "utf-8").trim();
    });

    /** The raw response to a WebSocket handshake; the fixture answers and closes, so the end of the socket is the end of the answer. */
    function handshake(path: string, headers: string): Promise<string> {
      return new Promise((resolvePromise, reject) => {
        let buffer = "";
        const socket = connect(hub.port, "127.0.0.1", () => {
          socket.write(
            `GET ${path} HTTP/1.1\r\nHost: 127.0.0.1:${hub.port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n${headers}` +
            "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n",
          );
        });
        socket.on("data", (chunk) => { buffer += chunk.toString("utf-8"); });
        socket.on("close", () => resolvePromise(buffer));
        socket.on("error", reject);
      });
    }

    /** The keyed mount the sign-in page would move to, asked for with the token. */
    async function mountPath(name = "recon"): Promise<string> {
      const res = await fetch(`http://127.0.0.1:${hub.port}/api/hub/mounts/${name}`, { method: "POST", headers: { "X-Ndx-Token": token } });
      expect(res.status).toBe(200);
      return ((await res.json()) as { path: string }).path;
    }

    it("refuses a request without the token before the sidecar is started", async () => {
      expect((await fetch(`http://127.0.0.1:${hub.port}/x/recon/`)).status).toBe(401);
      expect((await handshake("/x/recon/ws", "")).split("\r\n")[0]).toBe("HTTP/1.1 401 Unauthorized");
      // Never asked for a plan, so nothing was started.
      expect(asked).toBe(0);
    });

    it("forwards HTTP without the token header, cookie or bearer, and with X-Ndx-Base-Path", async () => {
      const viaHeader = await fetch(`http://127.0.0.1:${hub.port}/x/recon/page`, {
        headers: { "X-Ndx-Token": token, Cookie: `theme=dark; ndx_token=${token}; sid=7`, "X-Ndx-Base-Path": "/forged/" },
      });
      expect(viaHeader.status).toBe(200);
      const seen = (await viaHeader.json()).headers as Record<string, string>;
      expect(seen["x-ndx-token"]).toBeUndefined();
      expect(seen.cookie).toBe("theme=dark; sid=7");
      // The keyed mount, so links built from it work in a browser.
      expect(seen["x-ndx-base-path"]).toMatch(KEYED_MOUNT);

      const viaBearer = await fetch(`http://127.0.0.1:${hub.port}/x/recon/`, { headers: { Authorization: `Bearer ${token}`, Cookie: `ndx_token=${token}` } });
      const bearerSeen = (await viaBearer.json()).headers as Record<string, string>;
      expect(bearerSeen.authorization).toBeUndefined();
      expect(bearerSeen.cookie).toBeUndefined();
      expect(JSON.stringify(bearerSeen)).not.toContain(token);
    });

    it("pipes a WebSocket with the prefix stripped, the token removed and X-Ndx-Base-Path added", async () => {
      const answer = await handshake("/x/recon/ws?a=1", `X-Ndx-Token: ${token}\r\nCookie: ndx_token=${token}; sid=7\r\n`);
      const [head, body] = answer.split("\r\n\r\n");
      expect(head.split("\r\n")[0]).toBe("HTTP/1.1 101 Switching Protocols");
      const seen = JSON.parse(body) as { path: string; headers: Record<string, string> };
      expect(seen.path).toBe("/ws?a=1");
      expect(seen.headers["x-ndx-token"]).toBeUndefined();
      expect(seen.headers.cookie).toBe("sid=7");
      expect(seen.headers["x-ndx-base-path"]).toMatch(KEYED_MOUNT);
      expect(JSON.stringify(seen.headers)).not.toContain(token);
    });

    it("answers a page navigation without a credential with the hub's sign-in page, not the extension's", async () => {
      const res = await fetch(`http://127.0.0.1:${hub.port}/x/recon/deep/page?tab=2`, { headers: { Accept: "text/html", "Sec-Fetch-Mode": "navigate" } });
      expect(res.status).toBe(200);
      const html = await res.text();
      expect(html).toContain("window.ndxAuth");
      expect(html).toContain("/api/hub/mounts/");
      // The sidecar was neither asked for nor started.
      expect(asked).toBe(0);
      // Its script is valid JavaScript: a template literal eats backslashes,
      // and a page that fails to parse signs nobody in.
      const scripts = [...html.matchAll(/<script>([^]*?)<[/]script>/gi)].map((m) => m[1]);
      expect(scripts.length).toBe(2);
      for (const script of scripts) expect(() => new Function(script)).not.toThrow();
      // The bare mount gets it too, rather than a redirect to a 401.
      const bare = await fetch(`http://127.0.0.1:${hub.port}/x/recon`, { headers: { Accept: "text/html" }, redirect: "manual" });
      expect(bare.status).toBe(200);
      expect(await bare.text()).toContain("/api/hub/mounts/");
    });

    it("hands out the keyed mount only for a credential, and the key reaches that sidecar with no header", async () => {
      expect((await fetch(`http://127.0.0.1:${hub.port}/api/hub/mounts/recon`, { method: "POST" })).status).toBe(401);
      const path = await mountPath();
      expect(path).toMatch(KEYED_MOUNT);
      // Stable for the hub's lifetime, so a sidecar restart keeps tabs working.
      expect(await mountPath()).toBe(path);

      // A stylesheet, a script, an image: no header at all.
      const asset = await fetch(`http://127.0.0.1:${hub.port}${path}assets/app.js?v=1`);
      expect(asset.status).toBe(200);
      const seen = (await asset.json()) as { path: string; basePath: string; headers: Record<string, string> };
      expect(seen.path).toBe("/assets/app.js?v=1");
      expect(seen.headers["x-ndx-base-path"]).toBe(path);
      // Announced at launch too, for an app whose base is fixed when it starts.
      expect(seen.basePath).toBe(path);

      // A mutation from the hub's own origin, and a WebSocket, under the key.
      const posted = await fetch(`http://127.0.0.1:${hub.port}${path}save`, { method: "POST", headers: { Origin: `http://127.0.0.1:${hub.port}` }, body: "{}" });
      expect(posted.status).toBe(200);
      expect((await handshake(`${path}ws`, "")).split("\r\n")[0]).toBe("HTTP/1.1 101 Switching Protocols");
    });

    it("admits nothing with a wrong key, another sidecar's key, or a key outside its own mount", async () => {
      const path = await mountPath();
      const key = path.split("/")[3];
      const wrong = `/x/recon/~${"A".repeat(key.length - 1)}/page`;
      expect((await fetch(`http://127.0.0.1:${hub.port}${wrong}`)).status).toBe(401);
      expect((await fetch(`http://127.0.0.1:${hub.port}/x/other/${key}/page`)).status).toBe(401);
      expect((await fetch(`http://127.0.0.1:${hub.port}/x/other/~${key.slice(1)}/page`)).status).toBe(401);
      // The key is not a hub credential.
      expect((await fetch(`http://127.0.0.1:${hub.port}/api/hub/projects`, { headers: { "X-Ndx-Token": key } })).status).toBe(401);
      expect((await fetch(`http://127.0.0.1:${hub.port}/api/hub/projects?k=${path}`)).status).toBe(401);
      // A mutation under the key from a foreign origin is still refused.
      const foreign = await fetch(`http://127.0.0.1:${hub.port}${path}save`, { method: "POST", headers: { Origin: "https://example.com" }, body: "{}" });
      expect(foreign.status).toBe(403);
    });
  });
});
