/**
 * The server's port is taken between choosing it and listening on it.
 *
 * `findAvailablePort` checks a port and lets go of it; `startServer` listens
 * only after migrating, starting watchers and writing the PRD cache. Another
 * process, often a second dashboard falling back at the same moment, can take
 * the port in between.
 *
 * The loss is forced, not raced: the child wraps `http.Server.prototype.listen`
 * so a plain net server takes the port first and the real listen then fails.
 *
 * @see packages/web/tests/integration/port-zero-reporting.test.ts — same driver pattern
 */

import { describe, it, expect, beforeAll, afterEach } from "vitest";
import { fork } from "node:child_process";
import { mkdtemp, writeFile } from "node:fs/promises";
import type { AddressInfo, Server } from "node:net";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { assertFreshServerBuild } from "../../helpers/built-server-guard.js";
import { holdPort, occupyPairBelowEphemeral } from "../../helpers/ports.js";
import { removeTempDir } from "../../helpers/temp-dir.js";

const WEB_PKG = resolve(fileURLToPath(import.meta.url), "../../../..");
const SERVER_ENTRY_URL = pathToFileURL(join(WEB_PKG, "dist/server/start.js")).href;
const MAX_ATTEMPTS = 10;
const TEST_TIMEOUT = 90_000;

interface DriverOptions {
  requestedPort: number;
  /** How many listens lose their port to another server first. */
  lose?: number;
  /** Fail every listen with this code instead. */
  failWith?: string;
  /**
   * Hold the first listen until the parent sends a message, then send it to
   * this port, which the parent holds, instead of the chosen one.
   */
  loseFirstTo?: number;
}

interface Report {
  /** The port each listen really tried, in order. */
  listens: number[];
  error: string | null;
  port: number | null;
  isFallback: boolean | null;
  portFile: string | null;
  portFileWrites: number;
  statusPort: number | null;
  sigtermHandlers: number;
}

type Result = Report & { stdout: string };

/** Runs in the child. It reports over IPC and serves until it is stopped. */
function driverScript(projectDir: string, options: DriverOptions): string {
  return `
import http from "node:http";
import net from "node:net";
import fsp from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";

const projectDir = ${JSON.stringify(projectDir)};
const portFilePath = ${JSON.stringify(join(projectDir, ".n-dx-web.port"))};
const { requestedPort, lose = 0, failWith, loseFirstTo } = ${JSON.stringify(options)};
const listens = [];
let portFileWrites = 0;

const realWriteFile = fsp.writeFile;
fsp.writeFile = (path, ...rest) => {
  if (path === portFilePath) portFileWrites++;
  return realWriteFile(path, ...rest);
};
syncBuiltinESMExports();

const realListen = http.Server.prototype.listen;
http.Server.prototype.listen = function (chosenPort, ...rest) {
  const held = loseFirstTo !== undefined && listens.length === 0;
  const port = held ? loseFirstTo : chosenPort;
  listens.push(port);
  const listen = () => realListen.call(this, port, ...rest);
  if (failWith) {
    process.nextTick(() => this.emit("error", Object.assign(new Error("forced " + failWith), { code: failWith })));
  } else if (listens.length <= lose) {
    // An error here means somebody else holds the port: lost all the same.
    net.createServer().once("error", listen).listen(port, "127.0.0.1", listen);
  } else if (held) {
    process.once("message", listen);
    process.send({ holding: true });
  } else {
    listen();
  }
  return this;
};

const { startServer } = await import(${JSON.stringify(SERVER_ENTRY_URL)});
const sigtermBefore = process.listenerCount("SIGTERM");
let result = null;
let error = null;
try {
  result = await startServer(projectDir, requestedPort, {});
} catch (err) {
  error = err.message;
}

const status = result && await (await fetch("http://127.0.0.1:" + result.port + "/api/status")).json();
process.send({ report: {
  listens,
  error,
  port: result?.port ?? null,
  isFallback: result?.isFallback ?? null,
  portFile: result && (await fsp.readFile(portFilePath, "utf-8")).trim(),
  portFileWrites,
  statusPort: status?.server?.port ?? null,
  sigtermHandlers: process.listenerCount("SIGTERM") - sigtermBefore,
} });
// Keeps the channel, and so a child whose start failed, alive until stopped.
process.on("message", () => {});
`;
}

interface Driver {
  /** The child's next message; rejects with its output if it exits first. */
  next: <T>() => Promise<T>;
  release: () => void;
  /** Ends the child and returns everything it printed. */
  stop: () => Promise<string>;
}

async function startDriver(projectDir: string, options: DriverOptions): Promise<Driver> {
  const scriptPath = join(projectDir, "driver.mjs");
  await writeFile(scriptPath, driverScript(projectDir, options), "utf-8");
  // cwd is never projectDir: Windows locks a process's working directory.
  const child = fork(scriptPath, [], { cwd: WEB_PKG, silent: true });
  let stdout = "";
  let stderr = "";
  child.stdout?.on("data", (chunk: Buffer) => { stdout += chunk.toString(); });
  child.stderr?.on("data", (chunk: Buffer) => { stderr += chunk.toString(); });
  const closed = new Promise<void>((done) => child.once("close", () => done()));

  return {
    next: <T>() => Promise.race([
      new Promise<T>((done) => child.once("message", (message) => done(message as T))),
      closed.then((): never => { throw new Error(`driver exited early:\n${stdout}\n${stderr}`); }),
    ]),
    release: () => { child.send("go"); },
    stop: async () => {
      child.kill("SIGKILL");
      await closed;
      return stdout;
    },
  };
}

const closeServer = (server: Server): Promise<void> => new Promise((done) => server.close(() => done()));

/** Bind an ephemeral port and hold it. */
async function occupyPort(): Promise<{ port: number; release: () => Promise<void> }> {
  const server = await holdPort();
  return { port: (server.address() as AddressInfo).port, release: () => closeServer(server) };
}

async function freePort(): Promise<number> {
  const { port, release } = await occupyPort();
  await release();
  return port;
}

const count = (text: string, pattern: RegExp): number => [...text.matchAll(pattern)].length;

/** Every place that names the port names the bound one, and startup ran once. */
function expectStartedOnce(result: Result): void {
  expect(result.error).toBeNull();
  expect(result.port).toBe(result.listens.at(-1));
  expect(Number(result.portFile)).toBe(result.port);
  expect(result.statusPort).toBe(result.port);
  expect(result.portFileWrites).toBe(1);
  expect(result.sigtermHandlers).toBe(1);
  expect(count(result.stdout, /dashboard running at/g)).toBe(1);
  expect(result.stdout).toContain(`dashboard running at http://127.0.0.1:${result.port}`);
  for (const lost of result.listens.slice(0, -1)) {
    // Another server's port check can take a port for a moment; the next try then gets it.
    if (lost === result.port) continue;
    expect(result.stdout).not.toContain(`127.0.0.1:${lost}`);
  }
}

describe("the port is taken just before the server listens", () => {
  const cleanups: Array<() => Promise<unknown>> = [];

  // A stale build would read as the behaviour under test failing.
  beforeAll(() => {
    assertFreshServerBuild();
  });

  afterEach(async () => {
    // Newest first: a child is gone before its directory is removed.
    for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  });

  async function drive(options: DriverOptions): Promise<Driver> {
    const dir = await mkdtemp(join(tmpdir(), "ndx-port-lost-"));
    cleanups.push(() => removeTempDir(dir));
    const driver = await startDriver(dir, options);
    cleanups.push(driver.stop);
    return driver;
  }

  async function boot(options: DriverOptions): Promise<Result> {
    const driver = await drive(options);
    const { report } = await driver.next<{ report: Report }>();
    return { ...report, stdout: await driver.stop() };
  }

  async function takenPort(): Promise<number> {
    const { port, release } = await occupyPort();
    cleanups.push(release);
    return port;
  }

  it("starts on another port when the requested one is lost", async () => {
    const requestedPort = await freePort();
    const result = await boot({ requestedPort, lose: 1 });

    expectStartedOnce(result);
    expect(result.listens).toHaveLength(2);
    expect(result.listens[0]).toBe(requestedPort);
    expect(result.port).not.toBe(requestedPort);
    expect(result.isFallback).toBe(true);
    expect(count(result.stdout, /is in use/g)).toBe(1);
    expect(result.stdout).toContain(`Port ${requestedPort} is in use — using port ${result.port} instead.`);
  }, TEST_TIMEOUT);

  it("names only the bound port when fallback ports are lost too", async () => {
    const requestedPort = await takenPort();
    const result = await boot({ requestedPort, lose: 3 });

    expectStartedOnce(result);
    expect(result.listens).toHaveLength(4);
    expect(result.isFallback).toBe(true);
    expect(count(result.stdout, /is in use/g)).toBe(1);
    expect(result.stdout).toContain(`Port ${requestedPort} is in use — using port ${result.port} instead.`);
  }, TEST_TIMEOUT);

  it("gives up with a clear error after a fixed number of attempts", async () => {
    const result = await boot({ requestedPort: await freePort(), lose: 1_000 });

    expect(result.listens).toHaveLength(MAX_ATTEMPTS);
    expect(result.error).toContain(`Port ${result.listens.at(-1)} became unavailable during startup`);
    expect(result.error).toContain(`${MAX_ATTEMPTS} attempts`);
    expect(result.portFileWrites).toBe(0);
    expect(result.stdout).not.toMatch(/is in use|running at/);
  }, TEST_TIMEOUT);

  it.each([
    ["EADDRNOTAVAIL", "forced EADDRNOTAVAIL"],
    ["EACCES", "Permission denied for port"],
  ])("fails at once on %s", async (failWith, message) => {
    const result = await boot({ requestedPort: await freePort(), failWith });

    expect(result.listens).toHaveLength(1);
    expect(result.error).toContain(message);
  }, TEST_TIMEOUT);

  it("gets another ephemeral port, and reports no fallback, when 0 was requested", async () => {
    const result = await boot({ requestedPort: 0, lose: 1 });

    expectStartedOnce(result);
    expect(result.listens).toHaveLength(2);
    expect(result.port).not.toBe(result.listens[0]);
    expect(result.isFallback).toBe(false);
    expect(result.stdout).not.toMatch(/is in use/);
  }, TEST_TIMEOUT);

  it("gives servers that lost the same port one each", async () => {
    const servers: Server[] = [];
    cleanups.push(() => Promise.all(servers.map(closeServer)));
    const requestedPort = await occupyPairBelowEphemeral(servers);
    const heldPort = requestedPort + 1;

    const drivers: Driver[] = [];
    for (let i = 0; i < 3; i++) {
      const driver = await drive({ requestedPort, loseFirstTo: heldPort });
      await driver.next<{ holding: true }>();
      drivers.push(driver);
    }

    const pending = drivers.map((driver) => driver.next<{ report: Report }>());
    for (const driver of drivers) driver.release();
    // All are still listening when the last one reports.
    const reports = await Promise.all(pending);
    const results: Result[] = await Promise.all(
      reports.map(async ({ report }, i) => ({ ...report, stdout: await drivers[i].stop() })),
    );

    for (const result of results) {
      expectStartedOnce(result);
      expect(result.listens[0]).toBe(heldPort);
      expect(result.listens.length).toBeGreaterThan(1);
      expect(result.isFallback).toBe(true);
    }
    expect(new Set(results.map((result) => result.port)).size).toBe(3);
  }, TEST_TIMEOUT);
});
