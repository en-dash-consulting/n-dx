/**
 * A hub signals only a process it can still prove is the server it adopted.
 *
 * Main CI run 49965754009: hub-tracker-sync recorded the Vitest worker's own
 * pid as an adopted server, a probe in flight at `close()` failed once the
 * test closed its stand-ins, and the closed hub SIGTERMed its own worker. The
 * same path SIGTERMs, then SIGKILLs, an unrelated process that reused an
 * adopted server's pid. These cases pin the three guards:
 *
 * - after `close()` resolves, no supervisor signals or spawns anything;
 * - a recorded pid that is no longer the adopted process is never signalled;
 * - the hub never signals its own pid.
 *
 * Every decoy is a process this file spawned and kills through its own handle.
 */

import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ProjectSupervisor, registryPath, startHub } from "../../src/hub/index.js";
import type { HubHandle } from "../../src/hub/index.js";
import { readProcessIdentity } from "../../src/hub/process-identity.js";

/**
 * Set to answer `readProcessIdentity` for the supervisor; null reads the real
 * identity. Lets a case change a live pid's identity on every platform — a
 * chdir would change it only on macOS, where lsof reports the directory.
 */
const identityStub = vi.hoisted(() => ({ read: null as null | ((pid: number) => Promise<string | null>) }));

vi.mock("../../src/hub/process-identity.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/hub/process-identity.js")>();
  return {
    ...actual,
    readProcessIdentity: (pid: number) => (identityStub.read ? identityStub.read(pid) : actual.readProcessIdentity(pid)),
  };
});

/** Record every non-probe signal; deliver it only when `deliver` is set. */
function recordSignals(deliver: boolean): Array<[number, string | number | undefined]> {
  const realKill = process.kill.bind(process);
  const sent: Array<[number, string | number | undefined]> = [];
  vi.spyOn(process, "kill").mockImplementation((pid: number, signal?: string | number) => {
    if (signal === 0) return realKill(pid, 0);
    sent.push([pid, signal]);
    return deliver ? realKill(pid, signal) : true;
  });
  return sent;
}

/** How long a decoy is watched for a signal that must not come. See the wall-clock inventory. */
const ABSENCE_WINDOW_MS = 1_000;
const STOP_GRACE_MS = 200;

interface Decoy {
  child: ChildProcess;
  pid: number;
  /** Signals the decoy reported receiving. It survives SIGTERM to report it. */
  signals: string[];
}

/** A long-lived process that reports a SIGTERM instead of dying of it. */
async function startDecoy(cwd: string): Promise<Decoy> {
  const script = `
    process.on("SIGTERM", () => process.stdout.write("SIGTERM\\n"));
    setInterval(() => {}, 1e9);
    process.stdout.write("ready\\n");
  `;
  const child = spawn(process.execPath, ["-e", script], { cwd, stdio: ["ignore", "pipe", "inherit"] });
  const signals: string[] = [];
  await new Promise<void>((resolve, reject) => {
    child.stdout!.on("data", (chunk: Buffer) => {
      for (const line of chunk.toString().split("\n")) {
        if (line === "ready") resolve();
        else if (line) signals.push(line);
      }
    });
    child.once("exit", () => reject(new Error("decoy exited before it was ready")));
  });
  return { child, pid: child.pid!, signals };
}

function decoyUntouched(decoy: Decoy): { signals: string[]; exitCode: number | null; signalCode: string | null } {
  return { signals: decoy.signals, exitCode: decoy.child.exitCode, signalCode: decoy.child.signalCode };
}

interface StandIn {
  server: Server;
  port: number;
  /** "ok" answers `/api/status`; "hold" keeps the request open until {@link failHeld}. */
  mode: "ok" | "hold";
  /** Resolves when the first held probe arrives. */
  held: Promise<void>;
  /** Destroy every held probe's socket, so the probe fails. */
  failHeld(): void;
}

/** A project server stand-in answering for `dir`, whose probes the test can hold and then fail. */
async function startStandIn(dir: string): Promise<StandIn> {
  const heldRequests: IncomingMessage[] = [];
  let notifyHeld: () => void = () => {};
  const standIn: StandIn = {
    server: null as unknown as Server,
    port: 0,
    mode: "ok",
    held: new Promise<void>((resolve) => {
      notifyHeld = resolve;
    }),
    failHeld() {
      for (const req of heldRequests.splice(0)) req.socket.destroy();
    },
  };
  standIn.server = createServer((req: IncomingMessage, res: ServerResponse) => {
    if (standIn.mode === "hold") {
      heldRequests.push(req);
      notifyHeld();
      return;
    }
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ projectDir: dir }));
  });
  standIn.port = await new Promise<number>((resolve) => {
    standIn.server.listen(0, "127.0.0.1", () => {
      const addr = standIn.server.address();
      resolve(typeof addr === "object" && addr ? addr.port : 0);
    });
  });
  return standIn;
}

function adoptedRecord(id: string, dir: string, pid: number, port: number) {
  return { id, name: id, repoRoot: dir, worktrees: [dir], port, pid, lastSeen: null };
}

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  vi.restoreAllMocks();
  identityStub.read = null;
  while (cleanups.length) await cleanups.pop()!();
});

function scratchDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

async function decoyIn(dir: string): Promise<Decoy> {
  const decoy = await startDecoy(dir);
  cleanups.push(() => {
    if (decoy.child.exitCode === null && decoy.child.signalCode === null) decoy.child.kill("SIGKILL");
  });
  return decoy;
}

async function standInFor(dir: string): Promise<StandIn> {
  const standIn = await startStandIn(dir);
  cleanups.push(
    () =>
      new Promise<void>((resolve) => {
        standIn.failHeld();
        standIn.server.closeAllConnections();
        standIn.server.close(() => resolve());
      }),
  );
  return standIn;
}

describe("hub adopted-pid guard", () => {
  it("does not signal an adopted pid when a probe in flight at close() fails after it", async () => {
    const home = scratchDir("hub-pid-guard-home-");
    const repo = scratchDir("hub-pid-guard-repo-");
    const decoy = await decoyIn(repo);
    const standIn = await standInFor(repo);
    writeFileSync(registryPath(home), JSON.stringify({
      version: 1,
      projects: { decoy: adoptedRecord("decoy", repo, decoy.pid, standIn.port) },
    }));

    const hub: HubHandle = await startHub({
      port: 0, homeDir: home, healthIntervalMs: 50,
      supervisor: { stopGraceMs: STOP_GRACE_MS },
    });
    let closed = false;
    cleanups.push(async () => {
      if (!closed) await hub.close({ stopChildren: false });
    });

    // The next health tick's probe stays open: it is in flight when close() is called.
    standIn.mode = "hold";
    await standIn.held;
    const closing = hub.close({ stopChildren: false });
    standIn.failHeld();
    await closing;
    closed = true;

    // Proving an absence: a closed hub that still acted on the failed probe
    // would SIGTERM the decoy within milliseconds of the socket closing.
    await new Promise((resolve) => setTimeout(resolve, ABSENCE_WINDOW_MS));
    expect(decoyUntouched(decoy)).toEqual({ signals: [], exitCode: null, signalCode: null });
  });

  it("does not signal a recorded pid that is no longer the process it adopted", async () => {
    const repo = scratchDir("hub-pid-guard-repo-");
    const elsewhere = scratchDir("hub-pid-guard-other-");
    const adopted = await decoyIn(repo);
    // Spawned in another directory, so its identity differs on every platform's reader.
    const reused = await decoyIn(elsewhere);
    const standIn = await standInFor(repo);

    const sup = new ProjectSupervisor(adoptedRecord("decoy", repo, adopted.pid, standIn.port), {
      stopGraceMs: STOP_GRACE_MS,
    });
    await sup.attach();
    expect(sup.status()).toMatchObject({ state: "healthy", attached: true, pid: adopted.pid });

    // The record now names a pid that is some other process: what a reused pid looks like.
    sup.record.pid = reused.pid;
    standIn.mode = "hold";
    const tick = sup.healthCheck();
    await standIn.held;
    standIn.failHeld();
    await tick;

    expect(sup.status()).toMatchObject({ state: "stopped", pid: null });
    await new Promise((resolve) => setTimeout(resolve, ABSENCE_WINDOW_MS));
    expect(decoyUntouched(reused)).toEqual({ signals: [], exitCode: null, signalCode: null });
    expect(decoyUntouched(adopted)).toEqual({ signals: [], exitCode: null, signalCode: null });
  });

  /** Attach to `decoy` as identity "adopted", then fail one health probe with the identity now `identityAtStop`. */
  async function failProbeWithIdentity(repo: string, decoy: Decoy, standIn: StandIn, identityAtStop: string) {
    let identity = "adopted";
    identityStub.read = async (pid) => (pid === decoy.pid ? identity : null);
    const sup = new ProjectSupervisor(adoptedRecord("decoy", repo, decoy.pid, standIn.port), {
      stopGraceMs: STOP_GRACE_MS,
    });
    await sup.attach();
    expect(sup.status()).toMatchObject({ state: "healthy", attached: true, pid: decoy.pid });

    identity = identityAtStop;
    standIn.mode = "hold";
    const tick = sup.healthCheck();
    await standIn.held;
    standIn.failHeld();
    await tick;
    return sup;
  }

  it("does not signal the adopted pid once its identity has changed", async () => {
    const repo = scratchDir("hub-pid-guard-repo-");
    const decoy = await decoyIn(repo);
    const standIn = await standInFor(repo);
    const sent = recordSignals(false);

    const sup = await failProbeWithIdentity(repo, decoy, standIn, "someone else");

    expect(sup.status()).toMatchObject({ state: "stopped", pid: null });
    expect(sent.filter(([pid]) => pid === decoy.pid)).toEqual([]);
  });

  it("stops the adopted pid while its identity is unchanged", async () => {
    const repo = scratchDir("hub-pid-guard-repo-");
    const decoy = await decoyIn(repo);
    const standIn = await standInFor(repo);
    const sent = recordSignals(true);
    const exited = new Promise((resolve) => decoy.child.once("exit", (_code, signal) => resolve(signal)));

    const sup = await failProbeWithIdentity(repo, decoy, standIn, "adopted");

    expect(sup.status()).toMatchObject({ state: "stopped", pid: null });
    expect(sent.filter(([pid]) => pid === decoy.pid).map(([, signal]) => signal)[0]).toBe("SIGTERM");
    await exited;
  });

  it("never signals its own pid, whatever the record says", async () => {
    const repo = scratchDir("hub-pid-guard-repo-");
    const standIn = await standInFor(repo);
    const realKill = process.kill.bind(process);
    const sent: Array<[number, string | number | undefined]> = [];
    // Probes (signal 0) pass through; anything else is recorded, never delivered,
    // so a regression fails this test instead of killing the worker running it.
    vi.spyOn(process, "kill").mockImplementation((pid: number, signal?: string | number) => {
      if (signal === 0) return realKill(pid, 0);
      sent.push([pid, signal]);
      return true;
    });

    const sup = new ProjectSupervisor(adoptedRecord("self", repo, process.pid, standIn.port), {
      stopGraceMs: STOP_GRACE_MS,
    });
    await sup.attach();
    expect(sup.status()).toMatchObject({ state: "healthy", attached: true });

    standIn.mode = "hold";
    const tick = sup.healthCheck();
    await standIn.held;
    standIn.failHeld();
    await tick;

    expect(sent.filter(([pid]) => pid === process.pid)).toEqual([]);
  });
});

describe("readProcessIdentity", () => {
  it("reads the same identity twice for one process and different ones for two", async () => {
    const one = await decoyIn(scratchDir("hub-pid-identity-a-"));
    const two = await decoyIn(scratchDir("hub-pid-identity-b-"));
    const first = await readProcessIdentity(one.pid);
    expect(first).not.toBeNull();
    expect(await readProcessIdentity(one.pid)).toBe(first);
    expect(await readProcessIdentity(two.pid)).not.toBe(first);
  });

  it("reads none for a process that has exited", async () => {
    const decoy = await decoyIn(scratchDir("hub-pid-identity-gone-"));
    const exited = new Promise((resolve) => decoy.child.once("exit", resolve));
    decoy.child.kill("SIGKILL");
    await exited;
    expect(await readProcessIdentity(decoy.pid)).toBeNull();
  });
});
