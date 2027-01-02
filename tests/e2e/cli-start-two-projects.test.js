/**
 * Two project directories can each run `ndx start` and both dashboards survive.
 *
 * `runWeb` only knows about the pid file inside the directory it was given, so a
 * second project on a busy port used to read the occupant as a stranger squatting
 * on 3117 and SIGKILL it via lsof — taking a working dashboard down with it. The
 * peer probe (`probeStatusEndpoint` + `classifyPortOccupant` in
 * packages/core/web.js) now asks who is there first and relocates instead.
 *
 * Driven through the real CLI against two real background servers: the unit tests
 * in tests/unit/web-port-occupant.test.js classify an injected payload, which
 * proves the branching but not that a live peer is actually left alive, nor that
 * `start stop` reaches only the server for the directory it was given.
 *
 * @see packages/core/web.js — runWeb's peer-detection and relocation path
 * @see tests/e2e/cli-start.test.js — single-project start lifecycle
 * @see tests/e2e/mcp-transport.test.js — the spawn/poll shape this follows
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createConnection, createServer } from "node:net";
import { get as httpGet } from "node:http";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { realpathSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { terminateTreeByPid } from "../../packages/core/child-lifecycle.js";
import {
  CLI_PATH,
  DEFAULT_TIMEOUT,
  createTmpDir,
  removeTmpDir,
  setupRexDir,
  setupSourcevisionDir,
  withHarnessEnv,
} from "./e2e-helpers.js";

const LOOPBACK_HOST = "127.0.0.1";
const PID_FILE = ".n-dx-web.pid";
const PORT_FILE = ".n-dx-web.port";
// Mirrors packages/core/web.js's PORT_RANGE_START/END and the near window's
// width (PORT_RANGE_END - PORT_RANGE_START). See the relocation assertion
// below for why the window's exact width matters here.
const PORT_RANGE_START = 3117;
const PORT_RANGE_END = 3200;
const NEAR_WINDOW_SIZE = PORT_RANGE_END - PORT_RANGE_START;

/** Servers started by this file, reaped in afterAll whether or not the test passed. */
const startedPids = new Set();

// `--here` on every invocation: since 0.7.0 `ndx start` registers with the
// per-user hub by default, and this suite is about the single-project server
// that owns the port — the hub's own behaviour is covered by
// tests/e2e/cli-start-hub.test.js, which redirects $N_DX_HOME.
function runStart(args) {
  try {
    const stdout = execFileSync("node", [CLI_PATH, "start", "--here", "--no-auth", ...args], {
      encoding: "utf-8",
      timeout: DEFAULT_TIMEOUT,
      stdio: "pipe",
      ...withHarnessEnv(),
    });
    return { stdout, stderr: "", code: 0 };
  } catch (err) {
    return { stdout: err.stdout ?? "", stderr: err.stderr ?? "", code: err.status ?? 1 };
  }
}

/** A port nothing is listening on, obtained by binding and releasing it. */
function findAvailablePort() {
  return new Promise((resolvePromise, reject) => {
    const srv = createServer();
    srv.listen(0, LOOPBACK_HOST, () => {
      const { port } = srv.address();
      srv.close(() => resolvePromise(port));
    });
    srv.on("error", reject);
  });
}

function isListenPermissionError(error) {
  return Boolean(error && typeof error === "object" && error.code === "EPERM");
}

/** Signal 0 delivers nothing; it just runs the kernel's existence check. */
function isProcessAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function readJsonFile(path) {
  try {
    return JSON.parse(await readFile(path, "utf-8"));
  } catch {
    return null;
  }
}

/** The port the server actually bound to, which may differ from the requested one. */
async function readBoundPort(dir) {
  try {
    const port = Number.parseInt((await readFile(join(dir, PORT_FILE), "utf-8")).trim(), 10);
    return Number.isInteger(port) ? port : null;
  } catch {
    return null;
  }
}

/**
 * Poll `read` until it yields a value, rather than reading once.
 *
 * The port file is the one that races. `ndx start --background` waits up to 5s
 * for the detached server to write it (`waitForPortFile` in packages/core/web.js);
 * on a loaded machine the server is slower than that, so the parent takes its
 * fallback branch, writes the pid file itself and exits 0 while the port file is
 * still to come. Reading it once at that moment lost inside the full root suite
 * (twice, while the same file passed alone): `readBoundPort` returned null, and
 * every later assertion blamed the product for a file not yet written —
 * `expected null to be type of 'number'`, then `No dashboard answered on :null`.
 *
 * The pid file does not race — the parent writes it before every exit-0 path —
 * so polling it costs one read. It goes through the same helper anyway so a
 * missing one fails here, by name, instead of as a null pid further down.
 */
async function waitForWrittenValue(read, what, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await read();
    if (value !== null) return value;
    if (Date.now() >= deadline) {
      throw new Error(`${what} was not written within ${timeoutMs}ms`);
    }
    await new Promise((r) => setTimeout(r, 100));
  }
}

/**
 * Record a started server's pid so afterAll can reap it. Returns the pid, or
 * null when the pid file is missing — the caller asserts on that separately.
 */
async function capturePid(dir) {
  const info = await readJsonFile(join(dir, PID_FILE));
  if (!info || typeof info.pid !== "number") return null;
  startedPids.add(info.pid);
  return info.pid;
}

/**
 * GET /api/status once, parsed. Resolves null for anything that is not a 200
 * with a JSON body.
 *
 * Raw `http.get` with `agent: false`, and an explicit `req.destroy()` once the
 * body is in, rather than `fetch`. This poll used to be load-bearing:
 * `killPortOccupant` picked its victim from `lsof -ti tcp:<port>`, which lists
 * every process holding a socket on the port — CLIENTS included — so a poller
 * leaving a pooled keep-alive socket (fetch) or an undestroyed CLOSE_WAIT socket
 * (observed: 50 ms was enough) put THIS process in line to be SIGKILLed, and the
 * suite reported a dead worker instead of the assertion that named the regression.
 *
 * The query is now restricted to listeners (`listenerPidsOnPort` in
 * packages/core/web.js), so a client socket is no longer a candidate victim.
 * The hygiene stays: it costs nothing and keeps a red run legible.
 */
function getStatus(port, timeoutMs = 2_000) {
  return new Promise((res) => {
    let settled = false;
    const done = (value) => {
      if (settled) return;
      settled = true;
      res(value);
    };
    const req = httpGet(
      { host: LOOPBACK_HOST, port, path: "/api/status", timeout: timeoutMs, agent: false },
      (response) => {
        if (response.statusCode !== 200) {
          response.resume();
          done(null);
          return;
        }
        let body = "";
        response.setEncoding("utf-8");
        response.on("data", (chunk) => { body += chunk; });
        response.on("end", () => {
          req.destroy();
          try {
            done(JSON.parse(body));
          } catch {
            done(null);
          }
        });
        response.on("error", () => { req.destroy(); done(null); });
      },
    );
    req.on("timeout", () => { req.destroy(); done(null); });
    req.on("error", () => done(null));
  });
}

/** Poll /api/status until it answers with a parsed body, or the deadline passes. */
async function waitForStatus(port, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const status = await getStatus(port);
    if (status) return status;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`No dashboard answered on :${port} within ${timeoutMs}ms`);
}

/** Whether anything accepts a TCP connection on the port. */
function isPortInUse(port) {
  return new Promise((res) => {
    const conn = createConnection({ port, host: LOOPBACK_HOST });
    conn.once("connect", () => {
      conn.destroy();
      res(true);
    });
    conn.once("error", () => res(false));
  });
}

/** Poll until nothing answers on the port. Returns false if it is still up. */
async function waitForPortClosed(port, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!(await isPortInUse(port))) return true;
    await new Promise((r) => setTimeout(r, 200));
  }
  return false;
}

/**
 * Realpath both sides before comparing: mkdtemp hands back /var/folders/... on
 * macOS while the server canonicalizes to /private/var/folders/..., and the two
 * are the same directory.
 */
function canonical(path) {
  try {
    return realpathSync.native(path);
  } catch {
    return path;
  }
}

describe("two projects start dashboards concurrently", { timeout: 120_000 }, () => {
  let dirA;
  let dirB;
  let requestedPort;
  let portB;
  let pidA;
  let pidB;
  let startB;
  let canBindPorts = true;

  beforeAll(async () => {
    try {
      requestedPort = await findAvailablePort();
    } catch (error) {
      if (isListenPermissionError(error)) {
        canBindPorts = false;
        return;
      }
      throw error;
    }

    dirA = await createTmpDir("ndx-two-projects-a-");
    dirB = await createTmpDir("ndx-two-projects-b-");
    await Promise.all([
      setupRexDir(dirA, { project: "project-a" }),
      setupSourcevisionDir(dirA),
      setupRexDir(dirB, { project: "project-b" }),
      setupSourcevisionDir(dirB),
    ]);

    // Project A claims the port first.
    const startA = runStart([`--port=${requestedPort}`, "--background", dirA]);
    expect(startA.code, startA.stderr).toBe(0);
    pidA = await waitForWrittenValue(() => capturePid(dirA), `project A's ${PID_FILE}`);
    await waitForStatus(requestedPort);

    // Project B asks for the same port. It must relocate, not kill.
    startB = runStart([`--port=${requestedPort}`, "--background", dirB]);
    expect(startB.code, startB.stderr).toBe(0);
    pidB = await waitForWrittenValue(() => capturePid(dirB), `project B's ${PID_FILE}`);
    portB = await waitForWrittenValue(() => readBoundPort(dirB), `project B's ${PORT_FILE}`);
  }, 90_000);

  afterAll(async () => {
    // Reap through the tree primitive rather than a bare signal: the servers are
    // detached, so a pid-only kill leaves their children behind. Runs even when an
    // assertion above threw, which is the point.
    for (const pid of startedPids) {
      await terminateTreeByPid(pid, { forceKillTimeoutMs: 2_000 }).catch(() => {});
    }
    startedPids.clear();
    if (dirA) await removeTmpDir(dirA);
    if (dirB) await removeTmpDir(dirB);
  });

  it("leaves the first project's dashboard running", async (ctx) => {
    if (!canBindPorts) {
      ctx.skip();
      return;
    }
    expect(pidA).toBeTypeOf("number");
    expect(isProcessAlive(pidA)).toBe(true);

    const status = await waitForStatus(requestedPort);
    expect(canonical(status.projectDir)).toBe(canonical(dirA));
  });

  it("starts the second project near the requested port, not inside 3117–3200", async (ctx) => {
    if (!canBindPorts) {
      ctx.skip();
      return;
    }
    expect(portB).toBeTypeOf("number");
    // requestedPort is an OS-assigned ephemeral port, far outside 3117–3200.
    // Relocation must land in its own neighbourhood (requestedPort + 1
    // upward) rather than jumping into the default fallback range — that is
    // the contract this suite exists to pin down.
    //
    // Asserting portB === requestedPort + 1 exactly is stronger than the
    // contract findRelocationPort actually promises ("the first free port at
    // or above requestedPort + 1, within the near window") and is
    // environment-fragile: ephemeral ports are handed out from a small, busy
    // range, so requestedPort + 1 is often already held by an unrelated
    // process, which correctly pushes relocation to +2 and fails this test
    // for a reason unrelated to the behaviour under test. Do not tighten this
    // back to an exact-port equality — assert the neighbourhood instead.
    expect(portB).toBeGreaterThan(requestedPort);
    expect(portB).toBeLessThanOrEqual(requestedPort + NEAR_WINDOW_SIZE);
    expect(portB < PORT_RANGE_START || portB > PORT_RANGE_END).toBe(true);

    const status = await waitForStatus(portB);
    expect(canonical(status.projectDir)).toBe(canonical(dirB));
  });

  it("names the peer and the fallback port on stdout", (ctx) => {
    if (!canBindPorts) {
      ctx.skip();
      return;
    }
    expect(startB.stdout).toContain(canonical(dirA));
    expect(startB.stdout).toContain(`already on :${requestedPort}`);
    expect(startB.stdout).toContain(`starting this one on :${portB}`);
  });

  // Ordered last on purpose: it tears down what the assertions above observe.
  it("stops only the server for the directory it is given", async (ctx) => {
    if (!canBindPorts) {
      ctx.skip();
      return;
    }

    const stopA = runStart(["stop", dirA]);
    expect(stopA.code, stopA.stderr).toBe(0);
    expect(stopA.stdout).toContain("Stopped");
    expect(await waitForPortClosed(requestedPort)).toBe(true);
    expect(isProcessAlive(pidA)).toBe(false);

    // B is untouched: same pid, still serving its own project.
    expect(isProcessAlive(pidB)).toBe(true);
    const status = await waitForStatus(portB);
    expect(canonical(status.projectDir)).toBe(canonical(dirB));

    const stopB = runStart(["stop", dirB]);
    expect(stopB.code, stopB.stderr).toBe(0);
    expect(await waitForPortClosed(portB)).toBe(true);
    expect(isProcessAlive(pidB)).toBe(false);
  });
});

const PORT_THIEF = pathToFileURL(join(import.meta.dirname, "../fixtures/port-thief/preload.mjs")).href;

/**
 * `ndx start --here --background` whose server finds its port already taken.
 * `lostPort` is the port the preload recorded taking, null if it never ran.
 * Keeps stderr on success too, which {@link runStart} drops.
 */
async function startLosingPort(port, dir, extraEnv = {}) {
  const thiefLog = join(dir, "port-thief.log");
  const result = spawnSync("node", [CLI_PATH, "start", "--here", "--no-auth", `--port=${port}`, "--background", dir], {
    encoding: "utf-8",
    timeout: DEFAULT_TIMEOUT,
    stdio: "pipe",
    ...withHarnessEnv({
      env: {
        ...process.env,
        NODE_OPTIONS: `--import=${PORT_THIEF}`,
        NDX_TEST_PORT_THIEF_LOG: thiefLog,
        ...extraEnv,
      },
    }),
  });
  const lostPort = await readJsonFile(thiefLog);
  if (typeof lostPort === "string") throw new Error(lostPort);
  return { stdout: result.stdout, stderr: result.stderr, code: result.status, lostPort };
}

/** Every port stdout says the server is starting on, in order. */
function announcedPorts(stdout) {
  return [...stdout.matchAll(/starting this one on :(\d+)/g)].map((m) => Number(m[1]));
}

describe("the chosen port is taken before the server binds it", { timeout: 120_000 }, () => {
  const dirs = [];
  let dirA;
  let requestedPort;
  let canBindPorts = true;

  async function createProject(name) {
    const dir = await createTmpDir(`ndx-lost-port-${name}-`);
    dirs.push(dir);
    await Promise.all([setupRexDir(dir, { project: name }), setupSourcevisionDir(dir)]);
    return dir;
  }

  beforeAll(async () => {
    try {
      requestedPort = await findAvailablePort();
    } catch (error) {
      if (isListenPermissionError(error)) {
        canBindPorts = false;
        return;
      }
      throw error;
    }
    dirA = await createProject("a");
    const startA = runStart([`--port=${requestedPort}`, "--background", dirA]);
    expect(startA.code, startA.stderr).toBe(0);
    await waitForWrittenValue(() => capturePid(dirA), `project A's ${PID_FILE}`);
    await waitForStatus(requestedPort);
  }, 90_000);

  afterAll(async () => {
    for (const pid of startedPids) {
      await terminateTreeByPid(pid, { forceKillTimeoutMs: 2_000 }).catch(() => {});
    }
    startedPids.clear();
    for (const dir of dirs) await removeTmpDir(dir);
  });

  it("names the port the server really bound when the fallback port is lost", async (ctx) => {
    if (!canBindPorts) {
      ctx.skip();
      return;
    }
    const dirB = await createProject("b");
    const startB = await startLosingPort(requestedPort, dirB);
    await capturePid(dirB);
    expect(startB.code, startB.stderr).toBe(0);
    const portB = await waitForWrittenValue(() => readBoundPort(dirB), `project B's ${PORT_FILE}`);

    // The loss really happened, and to the port n-dx chose.
    expect(startB.lostPort).toBeTypeOf("number");
    expect(startB.lostPort).not.toBe(requestedPort);
    expect(portB).not.toBe(startB.lostPort);
    const status = await waitForStatus(portB);
    expect(canonical(status.projectDir)).toBe(canonical(dirB));

    expect(startB.stdout).toContain(canonical(dirA));
    expect(startB.stdout).toContain(`already on :${requestedPort}`);
    expect(announcedPorts(startB.stdout)).toEqual([portB]);
    expect(startB.stdout).not.toContain(`:${startB.lostPort}`);

    // Nobody asked for the lost port, so the warning must not say so.
    expect(startB.stderr).toContain(`port ${startB.lostPort}`);
    expect(startB.stderr).toContain(`server bound to ${portB}`);
    expect(startB.stderr).not.toContain("requested port");
  });

  it("still calls the user's own port the requested one when that is lost", async (ctx) => {
    if (!canBindPorts) {
      ctx.skip();
      return;
    }
    const dirC = await createProject("c");
    const ownPort = await findAvailablePort();
    const startC = await startLosingPort(ownPort, dirC);
    await capturePid(dirC);
    expect(startC.code, startC.stderr).toBe(0);
    const portC = await waitForWrittenValue(() => readBoundPort(dirC), `project C's ${PORT_FILE}`);

    expect(startC.lostPort).toBe(ownPort);
    expect(startC.stderr).toContain(`Warning: requested port ${ownPort} was taken; server bound to ${portC}.`);
    expect(announcedPorts(startC.stdout)).toEqual([]);
  });

  it("says why it moved when the server then fails to start", async (ctx) => {
    if (!canBindPorts) {
      ctx.skip();
      return;
    }
    const dirD = await createProject("d");
    const startD = await startLosingPort(requestedPort, dirD, { NDX_TEST_PORT_THIEF_EXIT: "1" });
    await capturePid(dirD);

    expect(startD.lostPort).toBeTypeOf("number");
    expect(startD.code).toBe(1);
    expect(startD.stderr).toContain("failed to start");
    expect(startD.stdout).toContain(canonical(dirA));
    expect(startD.stdout).toContain(`already on :${requestedPort}`);
    expect(announcedPorts(startD.stdout)).toEqual([]);
  });

  it("says where the server runs when its PID file cannot be written", async (ctx) => {
    if (!canBindPorts) {
      ctx.skip();
      return;
    }
    const dirE = await createProject("e");
    await mkdir(join(dirE, PID_FILE));
    const startE = runStart([`--port=${requestedPort}`, "--background", dirE]);
    const portE = await waitForWrittenValue(() => readBoundPort(dirE), `project E's ${PORT_FILE}`);
    const { pid } = (await waitForStatus(portE)).server;
    expect(pid).toBeTypeOf("number");
    startedPids.add(pid);

    expect(startE.code).toBe(1);
    expect(startE.stdout).toContain(canonical(dirA));
    expect(startE.stdout).toContain(`already on :${requestedPort}`);
    expect(announcedPorts(startE.stdout)).toEqual([portE]);
    expect(startE.stderr).toContain(`is running on :${portE} (PID ${pid})`);
    expect(startE.stderr).toMatch(/EISDIR|EPERM|EACCES/);
  });

  it("has a port thief that waits for a port another process holds briefly", async (ctx) => {
    if (!canBindPorts) {
      ctx.skip();
      return;
    }
    const dir = await createTmpDir("ndx-port-thief-");
    dirs.push(dir);
    const script = join(dir, "server.mjs");
    const thiefLog = join(dir, "port-thief.log");
    await writeFile(script, "");
    const holder = createServer();
    const port = await new Promise((done, reject) => {
      holder.once("error", reject);
      holder.listen(0, LOOPBACK_HOST, () => done(holder.address().port));
    });

    const child = spawn("node", [`--import=${PORT_THIEF}`, script, "serve", `--port=${port}`], {
      stdio: ["ignore", "ignore", "pipe"],
      ...withHarnessEnv({ env: { ...process.env, NDX_TEST_PORT_THIEF_LOG: thiefLog } }),
    });
    const closed = new Promise((done) => child.once("close", done));
    let stderr = "";
    child.stderr.setEncoding("utf-8");
    // Released only once the thief has found the port taken.
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
      if (holder.listening && stderr.includes(`waiting for port ${port}`)) holder.close();
    });
    const code = await closed;
    if (holder.listening) holder.close();

    expect(stderr).toContain(`waiting for port ${port}`);
    expect(code, stderr).toBe(0);
    expect(await readJsonFile(thiefLog)).toBe(port);
  });
});
