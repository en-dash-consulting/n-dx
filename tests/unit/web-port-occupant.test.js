/**
 * `ndx start` must identify the occupant of a busy port before killing it.
 *
 * The PID file it consults lives inside the directory it was given, so a second
 * project or worktree has no entry there and a busy 3117 read as a stranger
 * squatting on the port — which `killPortOccupant` then SIGKILLed, taking down
 * another project's working dashboard.
 *
 * The decision now has three outcomes, all covered here:
 *   peer    → relocate, never kill
 *   self    → legacy path (restart is `ndx start`'s documented idempotency)
 *   unknown → legacy path (attribution impossible, so behaviour is unchanged)
 *
 * A token-protected n-dx server answers every probe 401, so it relocates unless
 * its process (owner uid + `serve … <dir>` argv) shows it is this directory's.
 *
 * @see packages/core/web.js — probeStatusEndpoint / classifyPortOccupant
 * @see packages/web/src/server/routes-status.ts — the payload being probed
 */

import { describe, it, expect, afterEach, vi } from "vitest";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { existsSync, realpathSync } from "node:fs";
import { tmpdir, platform } from "node:os";
import { join, resolve } from "node:path";

import { canCreateSymlinks } from "../helpers/symlink-support.js";

import {
  BROWSER_BLOCKED_PORTS,
  classifyPortOccupant,
  probeHubEndpoint,
  probeStatusEndpoint,
  probeTokenProtectedNdx,
  waitForPortFile,
  findFreePortInRange,
  findRelocationPort,
  findOwnDashboardOnPort,
  isPortInUse,
  servedDirFromCommandLine,
  killPortOccupant,
  listenerPidsOnPort,
  selectKillTarget,
  runWeb,
} from "../../packages/core/web.js";
import { removeTempDir } from "../temp-dir.mjs";

/**
 * Absolute, platform-native fixture directories.
 *
 * classifyPortOccupant canonicalizes both sides before comparing, so it returns
 * a resolved path — never the literal it was handed. A bare POSIX literal like
 * "/tmp/…-a" is only equal to its own resolution on POSIX: on Windows
 * resolve() qualifies it with the current drive ("D:\\tmp\\project-a"), which is
 * what CI saw when these assertions compared against the literal. Resolving the
 * fixtures here keeps every assertion in the same form the code under test
 * produces, on every OS.
 *
 * The names are namespaced so the directories cannot plausibly exist: if they
 * did, canonicalizePath's realpathSync step would resolve them further (on
 * macOS /tmp is a symlink to /private/tmp) and diverge from resolve() again.
 */
const PROJECT_A = resolve("/tmp/ndx-port-occupant-fixture-a");
const PROJECT_B = resolve("/tmp/ndx-port-occupant-fixture-b");

/** A minimal but shape-valid /api/status payload for `projectDir`. */
function statusPayload(projectDir) {
  return {
    projectDir,
    sv: { freshness: "unavailable", analyzedAt: null, minutesAgo: null, modulesComplete: 0, modulesTotal: 5 },
    rex: { exists: false, percentComplete: 0, stats: null, hasInProgress: false, hasPending: false, nextTaskTitle: null, items: [] },
    hench: { configured: false, totalRuns: 0, activeRuns: 0, staleRuns: 0 },
  };
}

/** Servers started by a test, torn down in afterEach. */
const servers = [];

/**
 * Start a loopback HTTP server on an ephemeral port.
 * `handler(req, res)` owns the response.
 */
function startServer(handler) {
  return new Promise((res) => {
    const server = createServer(handler);
    servers.push(server);
    server.listen(0, "127.0.0.1", () => {
      res({ server, port: server.address().port });
    });
  });
}

/**
 * Start a server that answers like the hub: `/api/hub/health` is its own, and
 * `/api/status` behaves as the hub's root alias does — one registered project's
 * payload, or a 409 when several are registered.
 */
function startFakeHub({ pid = 4242, projects = 1, aliasTo = null } = {}) {
  return startServer((req, res) => {
    if (req.url === "/api/hub/health") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, pid, port: 3117, startedAt: new Date().toISOString(), registryPath: "/home/u/.n-dx/hub.json", projects }));
      return;
    }
    if (req.url === "/api/status") {
      if (aliasTo) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(statusPayload(aliasTo)));
        return;
      }
      res.writeHead(409, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "Several projects are registered", projects: ["a", "b"] }));
      return;
    }
    res.writeHead(404);
    res.end();
  });
}

/**
 * Start a server that answers every request the way a token-protected n-dx
 * server answers a caller without the token (request-security.ts / hub
 * request-guard.ts `rejectUnauthenticated`).
 */
function startTokenProtectedNdx(seenHeaders = []) {
  return startServer((req, res) => {
    seenHeaders.push(req.headers);
    res.writeHead(401, { "content-type": "application/json", "www-authenticate": 'Bearer realm="n-dx"' });
    res.end(JSON.stringify({ error: "Authentication required" }));
  });
}

/** Start a server that answers /api/status like a dashboard for `projectDir`. */
function startFakeDashboard(projectDir) {
  return startServer((req, res) => {
    if (req.url === "/api/status") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(statusPayload(projectDir)));
      return;
    }
    res.writeHead(404);
    res.end();
  });
}

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map((s) => new Promise((res) => s.close(() => res()))),
  );
});

// ── Out-of-process socket holders ────────────────────────────────────────────
// Whom-to-kill cannot be tested with in-process sockets: every pid the query
// returns would be this process, and the self-preservation guard short-circuits
// before the selection is exercised. These helpers put the listener and the
// client in separate processes so the query has a real choice to get wrong.

/** Child processes started by a test, reaped in afterEach. */
const children = [];

/** Self-exit fuse for every helper child, so a crashed test leaks nothing. */
const CHILD_LIFETIME_MS = 30_000;

afterEach(() => {
  for (const child of children.splice(0)) {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  }
});

/** Resolve with the child's first line of stdout. */
function firstLine(child) {
  return new Promise((res, rej) => {
    let buf = "";
    child.stdout.setEncoding("utf-8");
    child.stdout.on("data", (chunk) => {
      buf += chunk;
      if (buf.includes("\n")) res(buf.slice(0, buf.indexOf("\n")));
    });
    child.once("exit", (code) => rej(new Error(`helper child exited (${code}) before reporting`)));
  });
}

/** Spawn a node child running `source`, tracked for teardown. */
function spawnHelper(source) {
  const child = spawn(process.execPath, ["-e", source], { stdio: ["pipe", "pipe", "ignore"] });
  children.push(child);
  return child;
}

/**
 * Spawn a child that connects to the port given on its stdin and holds the
 * socket open.
 *
 * It takes the port over stdin rather than in its source because it is spawned
 * before the listener exists — see {@link startListenerWithClient} — and it
 * retries because the listener may not have bound yet when the port arrives.
 */
function startClientProcess() {
  return spawnHelper(`
    const net = require("node:net");
    let buf = "";
    process.stdin.setEncoding("utf-8");
    process.stdin.on("data", (chunk) => {
      buf += chunk;
      if (!buf.includes("\\n")) return;
      const port = Number(buf.trim());
      buf = "";
      process.stdin.removeAllListeners("data");
      const timer = setInterval(() => {
        const socket = net.connect(port, "127.0.0.1");
        socket.once("connect", () => { clearInterval(timer); console.log("connected"); });
        socket.once("error", () => socket.destroy());
      }, 50);
    });
    setTimeout(() => process.exit(0), ${CHILD_LIFETIME_MS});
  `);
}

/**
 * Spawn a child listening on an ephemeral loopback port.
 * Resolves with the child and the port it bound.
 */
async function startListenerProcess() {
  const child = spawnHelper(`
    const net = require("node:net");
    const server = net.createServer(() => {});
    server.listen(0, "127.0.0.1", () => console.log(server.address().port));
    setTimeout(() => process.exit(0), ${CHILD_LIFETIME_MS});
  `);
  const port = Number(await firstLine(child));
  return { child, port };
}

/**
 * A listener and a separate client, both out of process, both holding a socket
 * on the same port.
 *
 * The client is spawned FIRST on purpose. `lsof -ti tcp:<port>` prints pids in
 * ascending order, so the earlier-spawned client lands above the listener — the
 * exact ordering under which taking the first pid kills the wrong process. The
 * listener still picks its own ephemeral port, so nothing here races another
 * suite for a port number reserved in advance.
 */
async function startListenerWithClient() {
  const client = startClientProcess();
  const { child: listener, port } = await startListenerProcess();
  client.stdin.write(`${port}\n`);
  // Piped stdout starts paused, so the client's line is still there to read
  // even if it was written before this listener attached.
  await firstLine(client);
  return { port, listener, client };
}

/**
 * Spawn a child that answers like a token-protected n-dx dashboard and whose
 * argv has the shape runWeb gives one: `… serve --port=N <dir> --token-file=…`.
 * The source is one line so `ps` prints the argv as a single line.
 */
async function startProtectedServeProcess(servedDir) {
  const source =
    "const s=require('node:http').createServer((q,r)=>{r.writeHead(401,{'www-authenticate':'Bearer realm=\"n-dx\"'});r.end();});" +
    `s.listen(0,'127.0.0.1',()=>console.log(s.address().port));setTimeout(()=>process.exit(0),${CHILD_LIFETIME_MS});`;
  const child = spawn(
    process.execPath,
    ["-e", source, "serve", "--port=0", servedDir, `--token-file=${join(tmpdir(), "home dir", "auth.token")}`],
    { stdio: ["pipe", "pipe", "ignore"] },
  );
  children.push(child);
  const port = Number(await firstLine(child));
  return { child, port };
}

/** Wait up to `timeoutMs` for a child to exit. Returns true if it did. */
async function waitForExit(child, timeoutMs = 5_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) return true;
    await new Promise((res) => setTimeout(res, 50));
  }
  return false;
}

describe("classifyPortOccupant", () => {
  const dir = PROJECT_A;

  it("reports a dashboard for another directory as a peer", () => {
    expect(classifyPortOccupant(statusPayload(PROJECT_B), dir)).toEqual({
      kind: "peer",
      projectDir: PROJECT_B,
    });
  });

  it("reports a dashboard for this directory as self", () => {
    expect(classifyPortOccupant(statusPayload(dir), dir)).toEqual({
      kind: "self",
      projectDir: dir,
    });
  });

  it("normalizes both paths before comparing, so a trailing slash is still self", () => {
    // Without resolve() on both sides, `/tmp/project-a/` would be read as a
    // peer and this directory's own server would survive as a second dashboard.
    expect(classifyPortOccupant(statusPayload(`${dir}/`), dir).kind).toBe("self");
    expect(classifyPortOccupant(statusPayload(join(dir, "sub", "..")), dir).kind).toBe("self");
  });

  it("treats a failed probe as unknown", () => {
    expect(classifyPortOccupant(null, dir)).toEqual({ kind: "unknown" });
    expect(classifyPortOccupant(undefined, dir)).toEqual({ kind: "unknown" });
    expect(classifyPortOccupant("not json", dir)).toEqual({ kind: "unknown" });
    expect(classifyPortOccupant([statusPayload(PROJECT_B)], dir)).toEqual({ kind: "unknown" });
  });

  it("treats a non-n-dx service as unknown even when it reports a projectDir", () => {
    // Shape check, not just field presence: some other dev server answering
    // /api/status with a projectDir must not be mistaken for a dashboard.
    expect(classifyPortOccupant({ projectDir: PROJECT_B }, dir)).toEqual({ kind: "unknown" });
    const missingHench = statusPayload(PROJECT_B);
    delete missingHench.hench;
    expect(classifyPortOccupant(missingHench, dir)).toEqual({ kind: "unknown" });
  });

  it("treats a dashboard that does not report projectDir as unknown", () => {
    // A server predating the projectDir field cannot be attributed, so the
    // legacy kill path stays in charge rather than guessing.
    const older = statusPayload(PROJECT_B);
    delete older.projectDir;
    expect(classifyPortOccupant(older, dir)).toEqual({ kind: "unknown" });

    const blank = statusPayload("");
    expect(classifyPortOccupant(blank, dir)).toEqual({ kind: "unknown" });
  });

  describe("symlinked project paths", () => {
    let real;
    let link;

    afterEach(async () => {
      if (real) await removeTempDir(real);
      if (link) await rm(link, { force: true });
      real = null;
      link = null;
    });

    // Skipped where the environment cannot create symlinks (Windows without
    // Developer Mode/elevation) — the aliasing under test needs a real link.
    it.skipIf(!canCreateSymlinks())("reports a dashboard as self when the same directory is reached through a symlink", async () => {
      // Without resolving symlinks, the server's realpath'd projectDir and
      // this invocation's symlink-spelled absDir compare unequal and the
      // caller relocates instead of restarting — starting a second dashboard
      // on the same PRD tree.
      real = await mkdtemp(join(tmpdir(), "ndx-port-occupant-real-"));
      link = join(tmpdir(), `ndx-port-occupant-link-${process.pid}`);
      await symlink(real, link);

      // The server reports the realpath'd directory it was started with...
      const payload = statusPayload(real);
      // ...while this invocation was started via the symlink spelling.
      expect(classifyPortOccupant(payload, link)).toEqual({
        kind: "self",
        // The temp dir itself may sit under a symlinked ancestor (e.g. macOS
        // /var -> /private/var), so compare against the fully realpath'd
        // form rather than the mkdtemp() spelling.
        projectDir: realpathSync.native(real),
      });
    });

    it("still reports two genuinely different directories as peers", async () => {
      real = await mkdtemp(join(tmpdir(), "ndx-port-occupant-real-"));
      const other = await mkdtemp(join(tmpdir(), "ndx-port-occupant-other-"));
      try {
        expect(classifyPortOccupant(statusPayload(other), real)).toEqual({
          kind: "peer",
          projectDir: realpathSync.native(other),
        });
      } finally {
        await removeTempDir(other);
      }
    });

    it("falls back to a lexical comparison when the reported projectDir no longer exists", () => {
      // realpath throws ENOENT for a path that has been deleted out from
      // under the caller; classification must degrade to today's resolve()
      // comparison instead of throwing.
      const deleted = join(tmpdir(), "ndx-port-occupant-deleted-does-not-exist");
      expect(classifyPortOccupant(statusPayload(deleted), deleted)).toEqual({
        kind: "self",
        projectDir: deleted,
      });
      expect(classifyPortOccupant(statusPayload(deleted), `${deleted}-other`).kind).toBe(
        "peer",
      );
    });

    it.skipIf(platform() !== "win32")(
      "is insensitive to drive-letter and path casing on win32",
      async () => {
        real = await mkdtemp(join(tmpdir(), "ndx-port-occupant-real-"));
        const upper = real.toUpperCase();
        expect(classifyPortOccupant(statusPayload(upper), real).kind).toBe("self");
      },
    );
  });
});

describe("probeStatusEndpoint", () => {
  it("parses a dashboard's status payload", async () => {
    const { port } = await startFakeDashboard(PROJECT_B);
    const payload = await probeStatusEndpoint(port);
    expect(payload.projectDir).toBe(PROJECT_B);
  });

  it("returns null when nothing is listening", async () => {
    // Bind and release to get a port that is almost certainly free.
    const { server, port } = await startServer(() => {});
    await new Promise((res) => server.close(() => res()));
    expect(await probeStatusEndpoint(port, 500)).toBeNull();
  });

  it("returns null for a non-200 response", async () => {
    const { port } = await startServer((_req, res) => {
      res.writeHead(500);
      res.end("boom");
    });
    expect(await probeStatusEndpoint(port)).toBeNull();
  });

  it("returns null for a non-JSON body", async () => {
    const { port } = await startServer((_req, res) => {
      res.writeHead(200, { "content-type": "text/html" });
      res.end("<html>some other dev server</html>");
    });
    expect(await probeStatusEndpoint(port)).toBeNull();
  });

  it("returns null instead of hanging when the occupant never responds", async () => {
    const { port } = await startServer(() => {
      // Accept the connection and stall — a wedged server must not stall
      // `ndx start` behind it.
    });
    const started = Date.now();
    expect(await probeStatusEndpoint(port, 300)).toBeNull();
    expect(Date.now() - started).toBeLessThan(3_000);
  });
});

describe("probeTokenProtectedNdx", () => {
  it("recognises the 401 a token-protected n-dx server answers", async () => {
    const { port } = await startTokenProtectedNdx();
    expect(await probeTokenProtectedNdx(port)).toBe(true);
  });

  it("does not claim a 401 from another service's realm", async () => {
    const { port } = await startServer((_req, res) => {
      res.writeHead(401, { "www-authenticate": 'Basic realm="router"' });
      res.end();
    });
    expect(await probeTokenProtectedNdx(port)).toBe(false);
  });

  it("does not claim an open server", async () => {
    const { port } = await startFakeDashboard(PROJECT_B);
    expect(await probeTokenProtectedNdx(port)).toBe(false);
  });

  it("returns false when nothing is listening", async () => {
    const { server, port } = await startServer(() => {});
    await new Promise((res) => server.close(() => res()));
    expect(await probeTokenProtectedNdx(port, 500)).toBe(false);
  });
});

describe("servedDirFromCommandLine", () => {
  it("reads the directory runWeb passed to serve", () => {
    expect(servedDirFromCommandLine("node /x/web.js serve --port=3117 /p/a")).toBe("/p/a");
  });

  it("keeps spaces in the directory and drops the trailing flags", () => {
    expect(
      servedDirFromCommandLine("node /x/web.js serve --port=3117 /p/my project --token-file=/h/a b/auth.token --debug"),
    ).toBe("/p/my project");
  });

  it("does not read a preview or a non-serve command line", () => {
    expect(servedDirFromCommandLine("node /x/web.js preview --port=3118 /p/a")).toBeNull();
    expect(servedDirFromCommandLine("node /x/cli.js start --here --port=3117 /p/a")).toBeNull();
  });
});

describe("the probe decision, end to end", () => {
  it("classifies a live dashboard for another directory as a peer", async () => {
    const { port } = await startFakeDashboard(PROJECT_B);
    const occupant = classifyPortOccupant(await probeStatusEndpoint(port), PROJECT_A);
    expect(occupant).toEqual({ kind: "peer", projectDir: PROJECT_B });
  });

  it("classifies a live dashboard for this directory as self", async () => {
    const { port } = await startFakeDashboard(PROJECT_A);
    const occupant = classifyPortOccupant(await probeStatusEndpoint(port), PROJECT_A);
    expect(occupant.kind).toBe("self");
  });

  it("classifies a live non-n-dx occupant as unknown", async () => {
    const { port } = await startServer((_req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ status: "ok" }));
    });
    const occupant = classifyPortOccupant(await probeStatusEndpoint(port), PROJECT_A);
    expect(occupant).toEqual({ kind: "unknown" });
  });
});

describe("listenerPidsOnPort", () => {
  it("names the listener and never a client connected to the same port", async (ctx) => {
    // The defect this guards: `lsof -ti tcp:<port>` lists every process holding
    // a socket on the port, clients included, and the caller took the first pid.
    // A browser tab, a curl, or a polling test worker was therefore a candidate
    // victim — and being spawned earlier put it first in line.
    const { port, listener, client } = await startListenerWithClient();

    const pids = listenerPidsOnPort(port);

    if (pids.length === 0) {
      // No usable lsof/netstat here. The query degrades to "nobody", which makes
      // killPortOccupant refuse rather than guess, so there is no whom-to-kill
      // decision left to assert.
      ctx.skip();
      return;
    }
    expect(pids).toContain(listener.pid);
    expect(pids).not.toContain(client.pid);
    expect(pids).toEqual([listener.pid]);
  }, 20_000);
});

describe("selectKillTarget", () => {
  it("names the sole listener", () => {
    expect(selectKillTarget([4242], 99)).toEqual({ pid: 4242 });
  });

  it("refuses when the query found nobody", () => {
    expect(selectKillTarget([], 99)).toEqual({ refuse: "none" });
  });

  it("refuses when this process is the listener", () => {
    expect(selectKillTarget([99], 99)).toEqual({ refuse: "self" });
  });

  it("refuses when this process is one of several listeners", () => {
    // Self-preservation outranks ambiguity: whichever pid we picked, sending a
    // signal here risks SIGKILLing the process making the decision.
    expect(selectKillTarget([4242, 99], 99)).toEqual({ refuse: "self" });
  });

  it("refuses to guess between two listeners", () => {
    // SO_REUSEPORT and pre-fork servers both produce several listening pids.
    // Killing the first is the arbitrary choice that caused this bug; a loud
    // failure leaves the operator a port flag instead of a dead process.
    expect(selectKillTarget([4242, 4243], 99)).toEqual({
      refuse: "ambiguous",
      pids: [4242, 4243],
    });
  });
});

describe("killPortOccupant", () => {
  it("kills the listener and leaves a client connected to the port alive", async () => {
    const { port, listener, client } = await startListenerWithClient();

    expect(await killPortOccupant(port)).toBe(true);

    expect(await waitForExit(listener)).toBe(true);
    expect(client.exitCode).toBeNull();
    expect(client.signalCode).toBeNull();
  }, 30_000);

  it("refuses to signal this process", async () => {
    // lsof/netstat name whoever owns the listening socket. Every in-process
    // test of the peer path binds its fake dashboard HERE, so that owner is
    // the test runner: without the guard, this call SIGKILLs the process
    // executing it and the peer test below stops being able to fail cleanly.
    //
    // If this test ever starts killing the runner, the guard was removed —
    // that is the regression it exists to catch, and it cannot be asserted
    // any more gently than by surviving the call.
    const { server, port } = await startServer(() => {});

    expect(await killPortOccupant(port)).toBe(false);
    expect(server.listening).toBe(true);
  }, 20_000);
});

describe("runWeb, on a busy port", () => {
  /**
   * Run `runWeb` in foreground mode with the spawn stubbed out, and return the
   * `serve` argv it would have handed to @n-dx/web.
   *
   * The SIGINT/SIGTERM handlers runWeb installs are removed afterwards so
   * repeated calls do not pile up listeners on the shared test process.
   *
   * `--here` because port occupancy is the single-project server's problem:
   * since 0.7.0 the default registers with the hub, whose children bind
   * ephemeral ports and never contend for 3117.
   *
   * `NDX_HOME` is pointed at a temp directory for the duration: `ndx start`
   * creates the per-user token before spawning, and a unit test must not write
   * one into the developer's real home — nor read the token they already have,
   * which would put a machine-specific path in the argv asserted below.
   */
  async function captureServeArgs(dir, rest) {
    const before = {
      SIGINT: process.listeners("SIGINT"),
      SIGTERM: process.listeners("SIGTERM"),
    };
    const homeBefore = process.env.NDX_HOME;
    process.env.NDX_HOME = await mkdtemp(join(tmpdir(), "ndx-start-home-"));
    let serveArgs = null;
    try {
      const code = await runWeb(dir, ["--quiet", "--here", ...rest], {
        exit: (c) => { throw new Error(`unexpected exit(${c})`); },
        flushExit: async () => {},
        run: async (_tool, args) => { serveArgs = args; return 0; },
        tools: { web: "web.js" },
        __dir: dir,
        commandName: "start",
      });
      return { code, serveArgs, ndxHome: process.env.NDX_HOME };
    } finally {
      for (const signal of ["SIGINT", "SIGTERM"]) {
        for (const fn of process.listeners(signal)) {
          if (!before[signal].includes(fn)) process.removeListener(signal, fn);
        }
      }
      await removeTempDir(process.env.NDX_HOME);
      if (homeBefore === undefined) delete process.env.NDX_HOME;
      else process.env.NDX_HOME = homeBefore;
    }
  }

  async function findFreeBlockedPort() {
    for (const port of BROWSER_BLOCKED_PORTS) {
      if (port > 1023 && !(await isPortInUse(port))) return port;
    }
    throw new Error("Every browser-blocked port above 1023 is in use");
  }

  let dir;
  afterEach(async () => {
    if (dir) await removeTempDir(dir);
    dir = null;
  });

  it("relocates instead of killing when a peer dashboard holds the port", async () => {
    dir = await mkdtemp(join(tmpdir(), "ndx-start-peer-"));
    const peer = await startFakeDashboard(join(tmpdir(), "some-other-project"));

    const { code, serveArgs } = await captureServeArgs(dir, [`--port=${peer.port}`]);

    expect(code).toBe(0);
    // The peer is untouched…
    expect(peer.server.listening).toBe(true);
    // …and this invocation was relocated to the peer's own neighbourhood
    // (requested port + 1 upward), not dropped into 3117–3200 — the peer's
    // port here is an OS-assigned ephemeral port, so it sits far outside that
    // range, and an operator-chosen port outside 3117–3200 must be honoured
    // the same way.
    const served = Number(serveArgs[1].replace("--port=", ""));
    expect(served).not.toBe(peer.port);
    expect(served).toBe(peer.port + 1);
  }, 20_000);

  it("uses a free port the user asked for even when browsers block it", async () => {
    dir = await mkdtemp(join(tmpdir(), "ndx-start-blocked-"));
    const port = await findFreeBlockedPort();

    const { code, serveArgs } = await captureServeArgs(dir, [`--port=${port}`]);

    expect(code).toBe(0);
    expect(serveArgs[1]).toBe(`--port=${port}`);
  }, 20_000);

  it("relocates instead of killing when a token-protected n-dx server holds the port", async () => {
    // Without the token every probe gets 401, so the occupant cannot be
    // attributed — but it is an n-dx server (another project's dashboard, or a
    // hub on another home's token) and must not be SIGKILLed.
    dir = await mkdtemp(join(tmpdir(), "ndx-start-protected-"));
    const seen = [];
    const occupant = await startTokenProtectedNdx(seen);

    const { code, serveArgs } = await captureServeArgs(dir, [`--port=${occupant.port}`]);

    expect(code).toBe(0);
    expect(occupant.server.listening).toBe(true);
    // An unidentified occupant is never handed the per-user token.
    expect(seen.length).toBeGreaterThan(0);
    for (const headers of seen) {
      expect(headers).not.toHaveProperty("x-ndx-token");
      expect(headers).not.toHaveProperty("authorization");
      expect(headers).not.toHaveProperty("cookie");
    }
    expect(Number(serveArgs[1].replace("--port=", ""))).toBe(occupant.port + 1);
  }, 20_000);

  it("restarts this directory's own token-protected server when its PID file is gone", async (ctx) => {
    // `git clean -fdx` removes .n-dx-web.pid while the server keeps running.
    // Relocating here would leave two dashboards on one directory, the old one
    // unreachable by `ndx start stop`.
    dir = await mkdtemp(join(tmpdir(), "ndx-start-own-protected-"));
    const { child, port } = await startProtectedServeProcess(dir);
    if (!findOwnDashboardOnPort(port, dir)) {
      // No lsof/ps here (or Windows): unidentified, which relocates — the
      // safe answer, covered by the next test.
      ctx.skip();
      return;
    }

    const { code, serveArgs } = await captureServeArgs(dir, [`--port=${port}`]);

    expect(code).toBe(0);
    expect(await waitForExit(child)).toBe(true);
    expect(serveArgs[1]).toBe(`--port=${port}`);
  }, 30_000);

  it("leaves a token-protected server for another directory running", async () => {
    dir = await mkdtemp(join(tmpdir(), "ndx-start-other-protected-"));
    const { child, port } = await startProtectedServeProcess(join(tmpdir(), "some-other-project"));

    const { code, serveArgs } = await captureServeArgs(dir, [`--port=${port}`]);

    expect(code).toBe(0);
    expect(child.exitCode).toBeNull();
    expect(child.signalCode).toBeNull();
    expect(Number(serveArgs[1].replace("--port=", ""))).toBe(port + 1);
  }, 30_000);

  it("passes the requested port straight through when it is free", async () => {
    dir = await mkdtemp(join(tmpdir(), "ndx-start-free-"));
    // Bind and release to get a port that is almost certainly free.
    const { server, port } = await startServer(() => {});
    await new Promise((res) => server.close(() => res()));

    const { code, serveArgs, ndxHome } = await captureServeArgs(dir, [`--port=${port}`]);

    expect(code).toBe(0);
    // The single-project server takes the same per-user token the hub would,
    // so `--token-file` naming this user's token is part of the contract, not
    // noise to be matched loosely.
    expect(serveArgs).toEqual([
      "serve",
      `--port=${port}`,
      dir,
      `--token-file=${join(ndxHome, "auth.token")}`,
    ]);
  }, 20_000);

  it("omits --token-file under --no-auth, and creates no token", async () => {
    dir = await mkdtemp(join(tmpdir(), "ndx-start-noauth-"));
    const { server, port } = await startServer(() => {});
    await new Promise((res) => server.close(() => res()));

    const { code, serveArgs, ndxHome } = await captureServeArgs(dir, [`--port=${port}`, "--no-auth"]);

    expect(code).toBe(0);
    expect(serveArgs).toEqual(["serve", `--port=${port}`, dir]);
    // Not merely unused — never written. A token file left behind would be
    // sent by the next command's hub probes.
    expect(existsSync(join(ndxHome, "auth.token"))).toBe(false);
  }, 20_000);
});

describe("waitForPortFile", () => {
  const PORT_FILES = (dir) => ({ port: join(dir, ".n-dx-web.port") });
  let portDir;
  afterEach(async () => {
    if (portDir) await removeTempDir(portDir);
    portDir = null;
  });

  it("returns the port once a live server writes it", async () => {
    portDir = await mkdtemp(join(tmpdir(), "ndx-port-wait-"));
    setTimeout(() => writeFile(PORT_FILES(portDir).port, "4321\n"), 100);
    expect(await waitForPortFile(portDir, 2_000, 10, PORT_FILES, () => true)).toBe(4321);
  });

  it("gives up as soon as the server is gone instead of running out the clock", async () => {
    portDir = await mkdtemp(join(tmpdir(), "ndx-port-wait-"));
    const started = Date.now();
    expect(await waitForPortFile(portDir, 10_000, 10, PORT_FILES, () => false)).toBeNull();
    expect(Date.now() - started).toBeLessThan(2_000);
  });
});

describe("findFreePortInRange", () => {
  it("skips the excluded port and returns the next free one", async () => {
    const { port } = await startServer(() => {});
    // Scan a two-port window whose first entry is the busy port.
    expect(await findFreePortInRange(0, port, port + 1)).toBe(port + 1);
    // …and one whose only entry is excluded.
    expect(await findFreePortInRange(port, port, port)).toBeNull();
  });

  it("returns null when every port in the range is taken", async () => {
    const { port } = await startServer(() => {});
    expect(await findFreePortInRange(0, port, port)).toBeNull();
  });
});

describe("findRelocationPort", () => {
  // Mirrors the constants in packages/core/web.js — not exported, since the
  // orchestration tier avoids exposing more surface than callers need.
  const PORT_RANGE_START = 3117;
  const PORT_RANGE_END = 3200;
  it("selects the immediate free successor of an explicit port outside the default range", async () => {
    const port = 34001;
    const probe = vi.fn(async (candidate) => candidate !== port + 1);

    const relocated = await findRelocationPort(port, undefined, probe);

    expect(relocated).toBe(port + 1);
    expect(probe).toHaveBeenCalledTimes(1);
    expect(probe).toHaveBeenCalledWith(port + 1);
    // A free near port must win over the default fallback range.
    expect(relocated < PORT_RANGE_START || relocated > PORT_RANGE_END).toBe(true);
  });

  it("keeps today's behaviour for the default port: 3118, 3119, … within 3117–3200", async () => {
    // The near window for the default port (3118–3200) is exactly the
    // default fallback range, so this must land inside it just as before
    // this function existed.
    const relocated = await findRelocationPort(
      PORT_RANGE_START,
      undefined,
      async (candidate) => candidate !== PORT_RANGE_START + 1,
    );
    expect(relocated).toBe(PORT_RANGE_START + 1);
  });

  it("falls back to the default range once the near window is exhausted", async () => {
    // A zero-width near window (end < start) never finds anything, forcing
    // the fallback deterministically without binding a real socket.
    const probe = vi.fn(async (candidate) => candidate !== PORT_RANGE_START);
    const relocated = await findRelocationPort(
      34001,
      0,
      probe,
    );
    expect(relocated).toBe(PORT_RANGE_START);
    // This must use the injected probe for the fallback too. Otherwise the
    // result depends on a real listener on 3117 and silently reintroduces the
    // CI allocation race this suite is meant to avoid.
    expect(probe).toHaveBeenCalledTimes(1);
    expect(probe).toHaveBeenCalledWith(PORT_RANGE_START);
  });

  it.each([
    [5999, 6001],
    [5059, 5062],
    [3658, 3660],
    [10079, 10081],
  ])("moves from a taken %i past the ports browsers block, to %i", async (requested, expected) => {
    expect(await findRelocationPort(requested, undefined, async () => false)).toBe(expected);
  });

  it("clamps the near window at 65535 instead of scanning past it", async () => {
    // requestedPort + 1 (65536) is already out of range, so the near window
    // is empty and this must fall straight through to the 3117–3200 fallback
    // instead of throwing ERR_SOCKET_BAD_PORT.
    const relocated = await findRelocationPort(
      65535,
      undefined,
      async (candidate) => candidate !== PORT_RANGE_START,
    );
    expect(relocated).toBe(PORT_RANGE_START);
  });

  it("scans up to but never past 65535 for a near-boundary port", async () => {
    // The near window would naturally extend to 65500 + 83 = 65583; it must
    // be clamped so no candidate above 65535 is ever probed.
    const probe = vi.fn(async (candidate) => candidate !== PORT_RANGE_START);
    const relocated = await findRelocationPort(
      65500,
      undefined,
      probe,
    );
    expect(relocated).toBe(PORT_RANGE_START);
    expect(probe).toHaveBeenCalledWith(65501);
    expect(probe).toHaveBeenCalledWith(65535);
    expect(probe).not.toHaveBeenCalledWith(65536);
  });
});

describe("isPortInUse", () => {
  it("treats an out-of-range port as in use instead of throwing", async () => {
    // net.createConnection throws ERR_SOCKET_BAD_PORT synchronously for a
    // port outside 0–65535; the guard must intercept it before that call.
    await expect(isPortInUse(65536)).resolves.toBe(true);
    await expect(isPortInUse(70000)).resolves.toBe(true);
    await expect(isPortInUse(-1)).resolves.toBe(true);
    await expect(isPortInUse(3117.5)).resolves.toBe(true);
  });

  it("still probes a valid port normally", async () => {
    const { server, port } = await startServer(() => {});
    await expect(isPortInUse(port)).resolves.toBe(true);
    await new Promise((res) => server.close(() => res()));
  });
});

/**
 * The hub must never be the process a port-clearing run kills.
 *
 * It supervises one server per registered project, so SIGKILLing it to free
 * 3117 for a single-project `ndx start --here` orphans every child it was
 * running — other repositories, other worktrees. And `/api/status` cannot tell
 * you it is the hub: with one project registered the hub *aliases* the root to
 * that project, so the status probe answers with that project's payload.
 */
describe("probeHubEndpoint", () => {
  it("identifies a hub by its own health endpoint", async () => {
    const { port } = await startFakeHub({ pid: 9001, projects: 3 });
    expect(await probeHubEndpoint(port)).toEqual({ pid: 9001, projects: 3 });
  });

  it("is null for a project dashboard, which has no such endpoint", async () => {
    const { port } = await startFakeDashboard(PROJECT_A);
    expect(await probeHubEndpoint(port)).toBeNull();
  });

  it("is null when nothing is listening", async () => {
    const { port, server } = await startFakeDashboard(PROJECT_A);
    await new Promise((res) => server.close(() => res()));
    expect(await probeHubEndpoint(port)).toBeNull();
  });

  it("is null for an unrelated service that happens to answer ok:true", async () => {
    const { port } = await startServer((req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true }));
    });
    expect(await probeHubEndpoint(port)).toBeNull();
  });

  it("answers for a hub the status probe alone would send to the kill path", async () => {
    const aliased = await startFakeHub({ aliasTo: PROJECT_A });
    expect(await probeHubEndpoint(aliased.port)).not.toBeNull();
    const conflicted = await startFakeHub();
    expect(await probeHubEndpoint(conflicted.port)).not.toBeNull();
  });
});

/**
 * Why the extra probe exists at all — a characterization test of what
 * `/api/status` says about a hub. Both outcomes below are branches that go on
 * to clear the port, which for a hub means SIGKILLing a daemon that is
 * supervising other projects' servers.
 */
describe("a hub through the status probe alone", () => {
  it("reads as `self` when its sole registered project is this directory", async () => {
    // The hub aliases the root to that project, so the status probe is
    // answered by the project's server and looks like an ordinary dashboard.
    const aliased = await startFakeHub({ aliasTo: PROJECT_A });
    expect(classifyPortOccupant(await probeStatusEndpoint(aliased.port), PROJECT_A).kind).toBe("self");
  });

  it("reads as `unknown` when several projects are registered", async () => {
    // Root API calls answer 409 with the ids, which is not a status payload.
    const conflicted = await startFakeHub();
    expect(classifyPortOccupant(await probeStatusEndpoint(conflicted.port), PROJECT_A).kind).toBe("unknown");
  });
});
