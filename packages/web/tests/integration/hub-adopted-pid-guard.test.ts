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
import { createServer as createNetServer } from "node:net";
import type { Server as NetServer, Socket } from "node:net";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isPidAlive, NO_NDX_BIN, ProjectSupervisor, registryPath, startHub } from "../../src/hub/index.js";
import type { HubHandle } from "../../src/hub/index.js";
import { readProcessIdentity } from "../../src/hub/process-identity.js";
import { psExecRefused } from "../helpers/ps-refused.js";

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

/**
 * Set to answer `ps -o lstart=` with a fixed start time, for a case that needs
 * a real macOS identity where the sandbox refuses to run `ps`
 * ({@link psExecRefused}). lsof stays real, but for {@link mappedFileStub}.
 */
const startTimeStub = vi.hoisted(() => ({ value: null as string | null }));

/**
 * Set to a pid to add one mapped file to lsof's answer for it, when the reader
 * asks for mapped files (`txt`). A loopback fetch maps new files only under
 * some settings (NODE_USE_SYSTEM_CA=1, say), so a case about them cannot rely
 * on the real list changing. Any other lsof answer is passed on untouched.
 */
const mappedFileStub = vi.hoisted(() => ({ pid: null as number | null }));

vi.mock("../../src/hub/exec-gateway.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/hub/exec-gateway.js")>();
  const exec: typeof actual.exec = async (cmd, args, opts) => {
    if (cmd === "/bin/ps" && startTimeStub.value !== null) {
      return { stdout: startTimeStub.value, stderr: "", exitCode: 0, error: null, launched: true };
    }
    const result = await actual.exec(cmd, args, opts);
    const asksForMappedFiles =
      cmd === "/usr/sbin/lsof" &&
      args[args.indexOf("-p") + 1] === String(mappedFileStub.pid) &&
      args[args.indexOf("-d") + 1]?.split(",").includes("txt");
    if (!asksForMappedFiles || result.exitCode !== 0 || result.error) return result;
    return { ...result, stdout: `${result.stdout.trimEnd()}\nftxt\nn/synthetic/mapped-by-first-fetch.dat\n` };
  };
  return { ...actual, exec };
});

/**
 * Record every non-probe signal; deliver it only when `deliver` is set, or
 * answers true for that signal. On Windows a delivered SIGTERM ends the
 * process at once (it has no signal to handle), so a case that needs the
 * process alive after SIGTERM delivers only SIGKILL.
 */
function recordSignals(
  deliver: boolean | ((signal: string | number | undefined) => boolean),
): Array<[number, string | number | undefined]> {
  const realKill = process.kill.bind(process);
  const sent: Array<[number, string | number | undefined]> = [];
  vi.spyOn(process, "kill").mockImplementation((pid: number, signal?: string | number) => {
    if (signal === 0) return realKill(pid, 0);
    sent.push([pid, signal]);
    return (typeof deliver === "function" ? deliver(signal) : deliver) ? realKill(pid, signal) : true;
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
  /** "ok" answers `/api/status`; "hold" keeps the request open until {@link failHeld}; "down" answers 503. */
  mode: "ok" | "hold" | "down";
  /** The directory and pid (`server.pid`) it answers with; a case may change them between probes. */
  dir: string;
  serverPid: number | undefined;
  /** The path of every request it has received, in order. */
  hits: string[];
  /** Resolves when the first held probe arrives. */
  held: Promise<void>;
  /** Destroy every held probe's socket, so the probe fails. */
  failHeld(): void;
}

/**
 * A project server stand-in answering for `dir`, whose probes the test can
 * hold and then fail. `serverPid` is the pid it reports as its own
 * (`server.pid`); without it, it reports none, so the hub never signals it.
 */
async function startStandIn(dir: string, serverPid?: number): Promise<StandIn> {
  const heldRequests: IncomingMessage[] = [];
  let notifyHeld: () => void = () => {};
  const standIn: StandIn = {
    server: null as unknown as Server,
    port: 0,
    mode: "ok",
    dir,
    serverPid,
    hits: [],
    held: new Promise<void>((resolve) => {
      notifyHeld = resolve;
    }),
    failHeld() {
      for (const req of heldRequests.splice(0)) req.socket.destroy();
    },
  };
  standIn.server = createServer((req: IncomingMessage, res: ServerResponse) => {
    standIn.hits.push(req.url ?? "");
    if (standIn.mode === "hold") {
      heldRequests.push(req);
      notifyHeld();
      return;
    }
    if (standIn.mode === "down") {
      res.writeHead(503).end();
      return;
    }
    res.writeHead(200, { "Content-Type": "application/json" });
    const pid = standIn.serverPid;
    res.end(JSON.stringify({ projectDir: standIn.dir, ...(pid === undefined ? {} : { server: { pid } }) }));
  });
  standIn.port = await listenOnLoopback(standIn.server);
  return standIn;
}

/** Listen on an ephemeral loopback port; rejects at once when listening fails (loopback denied, say). */
function listenOnLoopback(server: NetServer): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      const addr = server.address();
      resolve(typeof addr === "object" && addr ? addr.port : 0);
    });
  });
}

function adoptedRecord(id: string, dir: string, pid: number, port: number) {
  return { id, name: id, repoRoot: dir, worktrees: [dir], port, pid, lastSeen: null };
}

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  vi.restoreAllMocks();
  identityStub.read = null;
  startTimeStub.value = null;
  mappedFileStub.pid = null;
  while (cleanups.length) await cleanups.pop()!();
});

function scratchDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  // Windows holds a just-exited process's handles a moment longer; see tests/helpers/temp-dir.ts.
  cleanups.push(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  return dir;
}

async function decoyIn(dir: string): Promise<Decoy> {
  const decoy = await startDecoy(dir);
  cleanups.push(() => killAndWait(decoy.child));
  return decoy;
}

/**
 * SIGKILL `child` and resolve once it has exited, at once if it already has.
 * Windows refuses to remove a live process's working directory, so the scratch
 * directory cleanup popped next must not run before the exit.
 */
function killAndWait(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise<void>((resolve) => {
    child.once("exit", () => resolve());
    child.kill("SIGKILL");
  });
}

async function standInFor(dir: string, serverPid?: number): Promise<StandIn> {
  const standIn = await startStandIn(dir, serverPid);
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
    const standIn = await standInFor(repo, decoy.pid);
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

  it("never signals a record pid the supervisor did not adopt", async () => {
    const repo = scratchDir("hub-pid-guard-repo-");
    const elsewhere = scratchDir("hub-pid-guard-other-");
    const adopted = await decoyIn(repo);
    // A live process the supervisor never adopted. The stop takes the
    // pid-mismatch branch and reads no identity; the identity comparison is
    // pinned by "does not signal the adopted pid once its identity has changed".
    const reused = await decoyIn(elsewhere);
    const standIn = await standInFor(repo, adopted.pid);

    const sup = new ProjectSupervisor(adoptedRecord("decoy", repo, adopted.pid, standIn.port), {
      stopGraceMs: STOP_GRACE_MS,
    });
    await sup.attach();
    expect(sup.status()).toMatchObject({ state: "healthy", attached: true, pid: adopted.pid });

    // The record now names a pid other than the adopted one.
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
    const standIn = await standInFor(repo, decoy.pid);
    const sent = recordSignals(false);

    const sup = await failProbeWithIdentity(repo, decoy, standIn, "someone else");

    expect(sup.status()).toMatchObject({ state: "stopped", pid: null });
    expect(sent.filter(([pid]) => pid === decoy.pid)).toEqual([]);
  });

  it("stops the adopted pid while its identity is unchanged", async () => {
    const repo = scratchDir("hub-pid-guard-repo-");
    const decoy = await decoyIn(repo);
    const standIn = await standInFor(repo, decoy.pid);
    const sent = recordSignals(true);
    const exited = new Promise((resolve) => decoy.child.once("exit", (_code, signal) => resolve(signal)));

    const sup = await failProbeWithIdentity(repo, decoy, standIn, "adopted");

    expect(sup.status()).toMatchObject({ state: "stopped", pid: null });
    expect(sent.filter(([pid]) => pid === decoy.pid).map(([, signal]) => signal)[0]).toBe("SIGTERM");
    await exited;
  });

  it("never signals its own pid, whatever the record says", async () => {
    const repo = scratchDir("hub-pid-guard-repo-");
    // It even reports the hub's pid as its own, so only the own-pid guard stands in the way.
    const standIn = await standInFor(repo, process.pid);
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

describe("hub adopted pid whose identity could not be read at attach", () => {
  /** The first `failures` identity reads for `decoy` answer null, the rest "adopted"; `failForever` keeps them null. */
  function flakyIdentity(decoy: Decoy, failures: number) {
    let left = failures;
    identityStub.read = async (pid) => {
      if (pid !== decoy.pid) return null;
      if (left > 0) {
        left--;
        return null;
      }
      return "adopted";
    };
    return { failForever: () => (left = Number.POSITIVE_INFINITY) };
  }

  it("reads it again once the server has answered, and close({stopChildren}) then stops the server", async () => {
    const repo = scratchDir("hub-pid-guard-repo-");
    const decoy = await decoyIn(repo);
    const standIn = await standInFor(repo, decoy.pid);
    flakyIdentity(decoy, 1);
    const sent = recordSignals(true);
    const exited = new Promise((resolve) => decoy.child.once("exit", resolve));

    const sup = new ProjectSupervisor(adoptedRecord("decoy", repo, decoy.pid, standIn.port), { stopGraceMs: STOP_GRACE_MS });
    await sup.attach();
    await sup.close({ stopChildren: true });

    expect(sent.filter(([pid]) => pid === decoy.pid).map(([, signal]) => signal)[0]).toBe("SIGTERM");
    expect(sup.status()).toMatchObject({ state: "stopped", pid: null });
    await exited;
  });

  it("identifies it on a later healthy check, so a later stop signals it", async () => {
    const repo = scratchDir("hub-pid-guard-repo-");
    const decoy = await decoyIn(repo);
    const standIn = await standInFor(repo, decoy.pid);
    // Both attach reads fail; the first health tick's read succeeds.
    flakyIdentity(decoy, 2);
    const sent = recordSignals(true);
    const exited = new Promise((resolve) => decoy.child.once("exit", resolve));

    const sup = new ProjectSupervisor(adoptedRecord("decoy", repo, decoy.pid, standIn.port), { stopGraceMs: STOP_GRACE_MS });
    await sup.attach();
    await sup.healthCheck();
    // The server goes quiet before the stop, so only the identity from the tick can prove it.
    standIn.mode = "down";
    await sup.stop();

    expect(sent.filter(([pid]) => pid === decoy.pid).map(([, signal]) => signal)[0]).toBe("SIGTERM");
    await exited;
  });

  it("keeps a server it can never identify on the record, unsignalled, and starts no second one", async () => {
    const repo = scratchDir("hub-pid-guard-repo-");
    const decoy = await decoyIn(repo);
    const standIn = await standInFor(repo, decoy.pid);
    flakyIdentity(decoy, 0).failForever();
    const sent = recordSignals(false);

    const sup = new ProjectSupervisor(adoptedRecord("decoy", repo, decoy.pid, standIn.port), { stopGraceMs: STOP_GRACE_MS });
    await sup.attach();

    // A failed health check would respawn: the server stays, and nothing is spawned beside it.
    standIn.mode = "down";
    await sup.healthCheck();
    expect(sup.status().state).not.toBe("stopped");
    expect(sup.status()).toMatchObject({ pid: decoy.pid, port: standIn.port });
    expect(sup.status().lastError).toMatch(/still running but could not be identified/);

    // A closing hub that stops its servers leaves this one on the record for the next hub.
    await sup.close({ stopChildren: true });
    expect(sup.record).toMatchObject({ pid: decoy.pid, port: standIn.port });
    expect(sent.filter(([pid]) => pid === decoy.pid)).toEqual([]);
    expect(decoyUntouched(decoy)).toEqual({ signals: [], exitCode: null, signalCode: null });
  });
});

describe("hub adopted pid whose identity cannot be read just before a signal", () => {
  /** Identity reads for `decoy` answer `reads` in order, then `then` for every later read. */
  function identitySequence(decoy: Decoy, reads: Array<string | null>, then: string) {
    const left = [...reads];
    identityStub.read = async (pid) => (pid !== decoy.pid ? null : left.length ? left.shift()! : then);
  }

  it("keeps a live identified server, unsignalled, when the read before SIGTERM fails, and stops it once it reads the same", async () => {
    const repo = scratchDir("hub-pid-guard-repo-");
    const decoy = await decoyIn(repo);
    const standIn = await standInFor(repo, decoy.pid);
    // Attach: both reads fail. Health tick: identified as "adopted". Failed tick's stop: unreadable.
    identitySequence(decoy, [null, null, "adopted", null], "adopted");
    const sent = recordSignals(true);

    const sup = new ProjectSupervisor(adoptedRecord("decoy", repo, decoy.pid, standIn.port), { stopGraceMs: STOP_GRACE_MS });
    await sup.attach();
    await sup.healthCheck();
    // A failed health check would respawn: the server stays, and nothing is spawned beside it.
    standIn.mode = "down";
    await sup.healthCheck();

    expect(sent.filter(([pid]) => pid === decoy.pid)).toEqual([]);
    expect(sup.status().state).not.toBe("stopped");
    expect(sup.status()).toMatchObject({ pid: decoy.pid, port: standIn.port });
    // A spawn attempt would have replaced this with NO_NDX_BIN.
    expect(sup.status().lastError).toMatch(/still running but could not be identified/);

    // The identity reads the same again: a later stop signals it.
    const exited = new Promise((resolve) => decoy.child.once("exit", resolve));
    await sup.stop();
    expect(sent.filter(([pid]) => pid === decoy.pid).map(([, signal]) => signal)[0]).toBe("SIGTERM");
    expect(sup.status()).toMatchObject({ state: "stopped", pid: null });
    await exited;
  });

  it("does not spend the one respawn on a stop it refused, so a later failed check stops the server", async () => {
    const repo = scratchDir("hub-pid-guard-repo-");
    const decoy = await decoyIn(repo);
    const standIn = await standInFor(repo, decoy.pid);
    // Attach: identified. First failed tick's stop: unreadable. From then on: the same again.
    identitySequence(decoy, ["adopted", null], "adopted");
    const sent = recordSignals(true);

    const sup = new ProjectSupervisor(adoptedRecord("decoy", repo, decoy.pid, standIn.port), { stopGraceMs: STOP_GRACE_MS });
    await sup.attach();
    standIn.mode = "down";
    await sup.healthCheck();

    expect(sent.filter(([pid]) => pid === decoy.pid)).toEqual([]);
    expect(sup.status()).toMatchObject({ state: "unreachable", pid: decoy.pid, port: standIn.port, respawns: 0 });
    expect(sup.status().lastError).toMatch(/still running but could not be identified/);

    // Still not answering: the next tick is not out of budget, reads the identity again and stops it.
    const exited = new Promise((resolve) => decoy.child.once("exit", resolve));
    await sup.healthCheck();
    expect(sent.filter(([pid]) => pid === decoy.pid).map(([, signal]) => signal)[0]).toBe("SIGTERM");
    await exited;
    // The stop went through, so this tick is the one respawn (with no binary here, it starts nothing).
    expect(sup.status()).toMatchObject({ state: "stopped", pid: null, port: null, respawns: 1, lastError: NO_NDX_BIN });
  });

  it("sends no SIGKILL, and keeps the server, when its identity cannot be read after SIGTERM", async () => {
    const repo = scratchDir("hub-pid-guard-repo-");
    const decoy = await decoyIn(repo);
    const standIn = await standInFor(repo, decoy.pid);
    // Attach: identified. Stop: same before SIGTERM, unreadable before SIGKILL.
    identitySequence(decoy, ["adopted", "adopted", null], "adopted");
    // SIGTERM is recorded, not delivered: Windows would end the decoy with it.
    const sent = recordSignals((signal) => signal === "SIGKILL");

    const sup = new ProjectSupervisor(adoptedRecord("decoy", repo, decoy.pid, standIn.port), { stopGraceMs: STOP_GRACE_MS });
    await sup.attach();
    // The decoy is still alive after SIGTERM, so the stop reaches the check before SIGKILL.
    await sup.stop();

    expect(sent.filter(([pid]) => pid === decoy.pid).map(([, signal]) => signal)).toEqual(["SIGTERM"]);
    expect(sup.status()).toMatchObject({ pid: decoy.pid, port: standIn.port });
    expect(sup.status().lastError).toMatch(/still running but could not be identified/);
    expect(decoy.child.exitCode).toBeNull();
    expect(decoy.child.signalCode).toBeNull();

    const exited = new Promise((resolve) => decoy.child.once("exit", resolve));
    await sup.stop();
    expect(sent.filter(([pid]) => pid === decoy.pid).map(([, signal]) => signal)).toEqual(["SIGTERM", "SIGTERM", "SIGKILL"]);
    expect(sup.status()).toMatchObject({ state: "stopped", pid: null });
    await exited;
  });
});

describe("hub adopted pid identified only after the server confirms it again", () => {
  /**
   * The attach's first read fails; the retry after the server's answer runs
   * `onRetry` (which changes what the server answers next) and reads `identity`,
   * as does every later read.
   */
  function retryReads(decoy: Decoy, identity: string, onRetry: () => void) {
    let reads = 0;
    identityStub.read = async (pid) => {
      if (pid !== decoy.pid) return null;
      reads++;
      if (reads === 1) return null;
      if (reads === 2) onRetry();
      return identity;
    };
  }

  it("stores no identity, and sends no SIGTERM or SIGKILL, when the server stops answering before the retry is confirmed", async () => {
    const repo = scratchDir("hub-pid-guard-repo-");
    const decoy = await decoyIn(repo);
    const standIn = await standInFor(repo, decoy.pid);
    // The server exits after answering and its pid now names another process, stably.
    retryReads(decoy, "replacement", () => (standIn.mode = "down"));
    const sent = recordSignals(false);

    const sup = new ProjectSupervisor(adoptedRecord("decoy", repo, decoy.pid, standIn.port), { stopGraceMs: STOP_GRACE_MS });
    await sup.attach();
    await sup.healthCheck();
    await sup.stop();

    expect(sent.filter(([pid]) => pid === decoy.pid)).toEqual([]);
    expect(sup.status()).toMatchObject({ pid: decoy.pid, port: standIn.port });
    expect(sup.status().lastError).toMatch(/still running but could not be identified/);
  });

  it.each([
    ["another pid", "pid"],
    ["another project", "dir"],
  ])("stores no identity when the fresh answer names %s", async (_label, change) => {
    const repo = scratchDir("hub-pid-guard-repo-");
    const elsewhere = scratchDir("hub-pid-guard-other-");
    const decoy = await decoyIn(repo);
    const other = await decoyIn(repo);
    const standIn = await standInFor(repo, decoy.pid);
    retryReads(decoy, "adopted", () => {
      if (change === "pid") standIn.serverPid = other.pid;
      else standIn.dir = elsewhere;
    });
    const sent = recordSignals(false);

    const sup = new ProjectSupervisor(adoptedRecord("decoy", repo, decoy.pid, standIn.port), { stopGraceMs: STOP_GRACE_MS });
    await sup.attach();
    // A stored identity would let this stop signal the pid.
    await sup.stop();

    expect(sent.filter(([pid]) => pid === decoy.pid || pid === other.pid)).toEqual([]);
    expect(sup.status()).toMatchObject({ pid: decoy.pid, port: standIn.port });
    expect(sup.status().lastError).toMatch(/still running but could not be identified/);
  });
});

describe("removing a project whose adopted server could not be stopped", () => {
  /** A hub that adopted `decoy` (answering through `standIn`) as project "decoy", the only one registered. */
  async function hubAdopting(repo: string, decoy: Decoy, standIn: StandIn): Promise<HubHandle> {
    const home = scratchDir("hub-pid-guard-home-");
    writeFileSync(registryPath(home), JSON.stringify({
      version: 1,
      projects: { decoy: adoptedRecord("decoy", repo, decoy.pid, standIn.port) },
    }));
    const hub = await startHub({
      port: 0, homeDir: home, healthIntervalMs: 60_000,
      supervisor: { stopGraceMs: STOP_GRACE_MS },
    });
    cleanups.push(() => hub.close({ stopChildren: false }));
    return hub;
  }

  async function del(hub: HubHandle, path: string): Promise<{ status: number; body: any }> {
    const res = await fetch(`http://127.0.0.1:${hub.port}${path}`, { method: "DELETE" });
    return { status: res.status, body: await res.json() };
  }

  /** The hub still answers: it did not take a refused removal as its cue to exit. */
  async function stillServing(hub: HubHandle): Promise<number> {
    return (await fetch(`http://127.0.0.1:${hub.port}/api/hub/health`)).status;
  }

  function expectStillRunning(body: any, pid: number, port: number): void {
    expect(body.error).toContain(`pid ${pid}`);
    expect(body.error).toMatch(/still running/);
    expect(body.error).toMatch(/stays registered/);
    expect(body.error).toMatch(new RegExp(`Check that pid ${pid} is this project's n-dx server`));
    expect(body.pid).toBe(pid);
    expect(body.project).toMatchObject({ id: "decoy", pid, port });
  }

  it("keeps the project, its last worktree, pid and port when that worktree is removed while identity reads are unavailable", async () => {
    const repo = scratchDir("hub-pid-guard-repo-");
    const decoy = await decoyIn(repo);
    const standIn = await standInFor(repo, decoy.pid);
    identityStub.read = async () => null;
    const hub = await hubAdopting(repo, decoy, standIn);
    const path = `/api/hub/projects/decoy/worktrees/${encodeURIComponent(repo)}`;

    const refused = await del(hub, path);
    expect(refused.status).toBe(409);
    expectStillRunning(refused.body, decoy.pid, standIn.port);
    expect(refused.body).toMatchObject({ projectRemoved: false, hubExiting: false, remaining: [repo] });
    expect(await stillServing(hub)).toBe(200);
    expect(decoyUntouched(decoy)).toEqual({ signals: [], exitCode: null, signalCode: null });
    const saved = JSON.parse(readFileSync(registryPath(hub.hubHome), "utf-8"));
    expect(saved.projects.decoy).toMatchObject({ pid: decoy.pid, port: standIn.port, worktrees: [repo] });

    // Its identity reads the same again: the same request now stops it and removes the project.
    identityStub.read = async (pid) => (pid === decoy.pid ? "adopted" : null);
    const exited = new Promise((resolve) => decoy.child.once("exit", resolve));
    const removed = await del(hub, path);
    expect(removed.status).toBe(200);
    expect(removed.body).toMatchObject({ projectRemoved: true, remaining: [] });
    await exited;
  });

  it("answers 409 to removing the project while its server cannot be stopped, and removes it once the server has exited", async () => {
    const repo = scratchDir("hub-pid-guard-repo-");
    const decoy = await decoyIn(repo);
    const standIn = await standInFor(repo, decoy.pid);
    identityStub.read = async () => null;
    const hub = await hubAdopting(repo, decoy, standIn);

    const refused = await del(hub, "/api/hub/projects/decoy");
    expect(refused.status).toBe(409);
    expectStillRunning(refused.body, decoy.pid, standIn.port);
    expect(await stillServing(hub)).toBe(200);
    expect(decoyUntouched(decoy)).toEqual({ signals: [], exitCode: null, signalCode: null });
    const saved = JSON.parse(readFileSync(registryPath(hub.hubHome), "utf-8"));
    expect(saved.projects.decoy).toMatchObject({ pid: decoy.pid, port: standIn.port, worktrees: [repo] });

    await killAndWait(decoy.child);
    const removed = await del(hub, "/api/hub/projects/decoy");
    expect(removed.status).toBe(200);
    expect(removed.body).toMatchObject({ removed: "decoy" });
  });
});

describe("hub adopted-pid confirmation", () => {
  it("sends no signal to a recorded pid whose probe failed, when no server could be started either", async () => {
    const repo = scratchDir("hub-pid-guard-repo-");
    const decoy = await decoyIn(repo);
    const standIn = await standInFor(repo, decoy.pid);
    standIn.mode = "down";
    const sent = recordSignals(false);

    // No binary: after the failed probe the spawn returns at once, leaving the recorded pid.
    const sup = new ProjectSupervisor(adoptedRecord("decoy", repo, decoy.pid, standIn.port), {
      stopGraceMs: STOP_GRACE_MS,
    });
    await sup.attach();
    expect(sup.status()).toMatchObject({ state: "stopped", attached: false, pid: decoy.pid, lastError: NO_NDX_BIN });

    await sup.stop();
    expect(sup.status()).toMatchObject({ state: "stopped", pid: null });
    expect(sent.filter(([pid]) => pid === decoy.pid)).toEqual([]);
  });

  it("does not adopt, or signal, a server on the recorded port that answers for another directory", async () => {
    const repo = scratchDir("hub-pid-guard-repo-");
    const elsewhere = scratchDir("hub-pid-guard-other-");
    const decoy = await decoyIn(repo);
    const standIn = await standInFor(elsewhere, decoy.pid);
    const sent = recordSignals(false);

    const sup = new ProjectSupervisor(adoptedRecord("decoy", repo, decoy.pid, standIn.port), {
      stopGraceMs: STOP_GRACE_MS,
    });
    await sup.attach();
    expect(sup.status()).toMatchObject({ state: "stopped", attached: false, pid: decoy.pid, lastError: NO_NDX_BIN });

    await sup.stop();
    expect(sent.filter(([pid]) => pid === decoy.pid)).toEqual([]);
  });

  it("adopts a server that names the record's directory by another path to it", async () => {
    const repo = scratchDir("hub-pid-guard-repo-");
    const decoy = await decoyIn(repo);
    // macOS: /var/… against /private/var/…; Windows: a short 8.3 temp path against the long one.
    const standIn = await standInFor(realpathSync.native(repo), decoy.pid);

    const sup = new ProjectSupervisor(adoptedRecord("decoy", repo, decoy.pid, standIn.port), {
      stopGraceMs: STOP_GRACE_MS,
    });
    await sup.attach();
    expect(sup.status()).toMatchObject({ state: "healthy", attached: true, pid: decoy.pid });
  });

  it.each([
    ["no pid", false],
    ["another pid", true],
  ])("adopts a server for the project that reports %s as its own, but never signals the recorded pid", async (_label, reportsOther) => {
    const repo = scratchDir("hub-pid-guard-repo-");
    const decoy = await decoyIn(repo);
    const other = reportsOther ? await decoyIn(repo) : null;
    const standIn = await standInFor(repo, other?.pid);
    const sent = recordSignals(false);
    const logs: string[] = [];

    const sup = new ProjectSupervisor(adoptedRecord("decoy", repo, decoy.pid, standIn.port), {
      stopGraceMs: STOP_GRACE_MS,
      log: (message) => logs.push(message),
    });
    await sup.attach();
    expect(sup.status()).toMatchObject({ state: "healthy", attached: true, pid: decoy.pid });
    expect(logs.filter((line) => line.includes("will not signal"))).toHaveLength(1);

    standIn.mode = "hold";
    const tick = sup.healthCheck();
    await standIn.held;
    standIn.failHeld();
    await tick;

    expect(sup.status()).toMatchObject({ state: "stopped", pid: null });
    expect(sent.filter(([pid]) => pid === decoy.pid || pid === other?.pid)).toEqual([]);
  });
});

/** Written beside the {@link serveScript} stand-ins to make every one of them exit. */
const STOP_FILE = "stop";

/**
 * A stand-in for `serve`: it reports its pid to `beaconPort` once running, on
 * a connection it holds open until it exits, then, with `publish`, serves
 * `/api/status` and writes the port marker the supervisor waits for; without
 * it, it never does. It exits once {@link STOP_FILE} appears in `dir`.
 */
function serveScript(dir: string, beaconPort: number, publish: boolean): string {
  const path = join(dir, publish ? "serve-ready.mjs" : "serve-stuck.mjs");
  writeFileSync(path, `
    import { createServer } from "node:http";
    import { connect } from "node:net";
    import { existsSync, renameSync, writeFileSync } from "node:fs";
    import { join } from "node:path";
    const repoRoot = process.argv[4]; // <script> serve --port=0 <repoRoot>
    setInterval(() => { if (existsSync(join(import.meta.dirname, ${JSON.stringify(STOP_FILE)}))) process.exit(0); }, 25);
    await new Promise((resolve, reject) => {
      const beacon = connect(${beaconPort}, "127.0.0.1", () => beacon.write(process.pid + "\\n", resolve));
      beacon.on("error", reject);
    });
    if (${publish}) {
      const server = createServer((req, res) => {
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ projectDir: repoRoot, server: { pid: process.pid } }));
      });
      server.listen(0, "127.0.0.1", () => {
        const marker = join(repoRoot, ".n-dx-web.port");
        writeFileSync(marker + ".tmp", String(server.address().port));
        renameSync(marker + ".tmp", marker);
      });
    }
  `);
  return path;
}

/**
 * A loopback server the {@link serveScript} stand-ins in `scripts` report their
 * pids to. Each holds its connection open while it runs, so a closed
 * connection is that stand-in's exit, whoever ended it, and no recorded pid is
 * signalled: on cleanup the stop file ends every stand-in still connected.
 */
async function serveBeacon(scripts: string): Promise<{ port: number; started: number[]; onStart: (fn: (pid: number) => void) => void }> {
  const started: number[] = [];
  const running = new Map<Socket, number | undefined>();
  let notify: (pid: number) => void = () => {};
  const beacon = createNetServer((socket) => {
    running.set(socket, undefined);
    let line = "";
    socket.setEncoding("utf-8");
    socket.on("data", (chunk: string) => {
      line += chunk;
      if (running.get(socket) !== undefined || !line.includes("\n")) return;
      const pid = Number(line.slice(0, line.indexOf("\n")));
      running.set(socket, pid);
      started.push(pid);
      notify(pid);
    });
    socket.on("close", () => running.delete(socket));
    socket.on("error", () => socket.destroy());
  });
  const port = await listenOnLoopback(beacon);
  // The serve stand-ins run with their cwd in the repository: gone before it is removed.
  cleanups.push(async () => {
    writeFileSync(join(scripts, STOP_FILE), "");
    const deadline = Date.now() + 10_000;
    while (running.size > 0 && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 25));
    const left = [...running.values()];
    await new Promise<void>((resolve) => {
      for (const socket of running.keys()) socket.destroy();
      beacon.close(() => resolve());
    });
    if (left.length > 0) throw new Error(`serve stand-ins still running 10 s after their stop file: ${left.join(", ")}`);
  });
  return { port, started, onStart: (fn) => { notify = fn; } };
}

describe("a withheld record attached while the hub has no binary", () => {
  /** A live recorded pid whose port does not answer, on a record marked for replacement, attached with no binary. */
  async function attachWithoutBinary() {
    const scripts = scratchDir("hub-pid-guard-serve-");
    const repo = scratchDir("hub-pid-guard-repo-");
    const decoy = await decoyIn(repo);
    const standIn = await standInFor(repo, decoy.pid);
    standIn.mode = "down";
    const beacon = await serveBeacon(scripts);
    const sent = recordSignals(true);
    const bin = { path: "" };
    const record = { ...adoptedRecord("withheld", repo, decoy.pid, standIn.port), pendingReplacement: true as const };
    const sup = new ProjectSupervisor(record, {
      ndxBinOf: () => bin.path,
      portFileTimeoutMs: 30_000,
      stopGraceMs: STOP_GRACE_MS,
    });
    cleanups.push(() => sup.close({ stopChildren: true }));
    await sup.attach();
    expect(sup.withheld()).toBe(true);
    expect(sup.status()).toMatchObject({ state: "unreachable", pid: decoy.pid, port: null });
    expect(sup.status().lastError).toContain("has not answered for this project");
    return { sup, record, decoy, standIn, beacon, sent, bin, ready: () => serveScript(scripts, beacon.port, true) };
  }

  it("is replaced from the hub's own entry on a health check once the binary is there, with the marker cleared", async () => {
    const { sup, record, decoy, beacon, sent, bin, ready } = await attachWithoutBinary();

    // Still no binary: the tick leaves it withheld, and signals and starts nothing.
    await sup.healthCheck();
    expect(sup.withheld()).toBe(true);
    expect(beacon.started).toEqual([]);

    bin.path = ready();
    await sup.healthCheck();
    expect(beacon.started).toHaveLength(1);
    expect(sup.status()).toMatchObject({ state: "healthy", attached: false, pid: beacon.started[0] });
    expect(record.pendingReplacement).toBeUndefined();
    // Never adopted (its port did not answer), so the old pid is forgotten, not signalled.
    expect(sent.filter(([pid]) => pid === decoy.pid)).toEqual([]);
    expect(decoyUntouched(decoy)).toEqual({ signals: [], exitCode: null, signalCode: null });
  });

  it("stops a recorded server that answers again before the binary is back, instead of spawning beside it", async () => {
    const { sup, record, decoy, standIn, beacon, sent, bin, ready } = await attachWithoutBinary();
    identityStub.read = async (pid) => (pid === decoy.pid ? "recorded" : null);
    const exited = new Promise((resolve) => decoy.child.once("exit", resolve));

    // The 503 clears while the hub still has no binary: confirmed, so its work is the hub's to manage again.
    expect(sup.workPort()).toBeNull();
    standIn.mode = "ok";
    await sup.healthCheck();
    expect(sup.withheld()).toBe(true);
    expect(sup.workPort()).toBe(standIn.port);
    expect(sup.status().lastError).toContain("has not been replaced");
    expect(sent.filter(([pid]) => pid === decoy.pid)).toEqual([]);

    bin.path = ready();
    await sup.healthCheck();
    // Stopped under the identity guard before its replacement was spawned.
    expect(sent.filter(([pid]) => pid === decoy.pid).map(([, signal]) => signal)[0]).toBe("SIGTERM");
    await exited;
    expect(beacon.started).toHaveLength(1);
    expect(sup.status()).toMatchObject({ state: "healthy", attached: false, pid: beacon.started[0] });
    expect(record.pendingReplacement).toBeUndefined();
  });

  it("keeps a recorded server that answers again but cannot be identified, and spawns nothing beside it", async () => {
    const { sup, record, decoy, standIn, beacon, sent, bin, ready } = await attachWithoutBinary();
    identityStub.read = async () => null;

    standIn.mode = "ok";
    bin.path = ready();
    await sup.healthCheck();

    expect(beacon.started).toEqual([]);
    expect(sup.withheld()).toBe(true);
    expect(sup.status()).toMatchObject({ state: "unreachable", pid: decoy.pid, port: null });
    expect(record).toMatchObject({ pid: decoy.pid, port: standIn.port, pendingReplacement: true });
    expect(sent.filter(([pid]) => pid === decoy.pid)).toEqual([]);
    expect(decoyUntouched(decoy)).toEqual({ signals: [], exitCode: null, signalCode: null });
  });

  it("is not started again by a health check once stopped on request", async () => {
    const { sup, decoy, beacon, sent, bin, ready } = await attachWithoutBinary();

    expect(await sup.stop()).toEqual({ stopped: true });
    expect(sup.withheld()).toBe(false);
    bin.path = ready();
    await sup.healthCheck();
    expect(sup.status()).toMatchObject({ state: "stopped", pid: null, port: null });
    expect(beacon.started).toEqual([]);
    expect(sent.filter(([pid]) => pid === decoy.pid)).toEqual([]);
  });
});

describe("a withheld record whose port answers for another project", () => {
  it("is asked for no work, imports and acknowledges none, and stays unchecked, while the hub has no binary", async () => {
    const repo = scratchDir("hub-pid-guard-repo-");
    const elsewhere = scratchDir("hub-pid-guard-other-");
    const decoy = await decoyIn(repo);
    const other = await decoyIn(elsewhere);
    // Project B's server now holds the saved port, under its own pid.
    const standIn = await standInFor(elsewhere, other.pid);
    const sent = recordSignals(false);
    const home = scratchDir("hub-pid-guard-home-");
    writeFileSync(registryPath(home), JSON.stringify({
      version: 1,
      projects: { a: { ...adoptedRecord("a", repo, decoy.pid, standIn.port), pendingReplacement: true } },
    }));
    const tokenFile = join(home, "auth.token");
    // No selfBin: under Vitest the hub finds no binary.
    const hub = await startHub({
      port: 0, homeDir: home, tokenFile, healthIntervalMs: 60_000,
      supervisor: { stopGraceMs: STOP_GRACE_MS },
    });
    cleanups.push(() => hub.close({ stopChildren: false }));
    const headers = { "X-Ndx-Token": readFileSync(tokenFile, "utf-8").trim(), "Content-Type": "application/json" };
    const base = `http://127.0.0.1:${hub.port}`;

    const project = ((await (await fetch(`${base}/api/hub/projects/a`, { headers })).json()) as { project: any }).project;
    expect(project.status).toMatchObject({ state: "unreachable", port: null });
    expect(project.status.lastError).toContain("has not answered for this project");
    const live = (await (await fetch(`${base}/api/hub/live-work`, { headers })).json()) as { quiet: boolean; unchecked: string[] };
    expect(live).toMatchObject({ quiet: false, unchecked: ["a"] });

    // The hand-over sweeps held runs (resume, take, acknowledge) and exports paused epic runs.
    const handover = await fetch(`${base}/api/hub/handover`, { method: "POST", headers, body: "{}" });
    expect(handover.status).toBe(200);
    expect(await handover.json()).toMatchObject({ epicRuns: 0, queued: 0 });

    // B's server was only ever asked who it is: no resume, take, acknowledge, export or count.
    expect([...new Set(standIn.hits)]).toEqual(["/api/status"]);
    expect(sent.filter(([pid]) => pid === decoy.pid || pid === other.pid)).toEqual([]);
  });
});

describe("hub handover of a child still starting", () => {
  it("stops, on a close that leaves servers running, a child that has not published its port", async () => {
    const scripts = scratchDir("hub-pid-guard-serve-");
    const repo = scratchDir("hub-pid-guard-repo-");
    const beacon = await serveBeacon(scripts);
    const { started } = beacon;
    const beaconPort = beacon.port;
    let onStart: (pid: number) => void = () => {};
    beacon.onStart((pid) => onStart(pid));

    const record = { id: "handover", name: "handover", repoRoot: repo, worktrees: [repo], port: null, pid: null, lastSeen: null };
    const first = new ProjectSupervisor(record, {
      ndxBin: serveScript(scripts, beaconPort, false),
      portFileTimeoutMs: 30_000,
      stopGraceMs: STOP_GRACE_MS,
    });
    const stuckStarted = new Promise<number>((resolve) => {
      onStart = resolve;
    });
    const starting = first.start();
    const stuck = await stuckStarted;
    expect(first.status()).toMatchObject({ state: "starting", pid: stuck, port: null });

    await first.close({ stopChildren: false });
    await starting;
    expect(isPidAlive(stuck)).toBe(false);

    // The next hub, from the record as the registry would have saved it.
    const persisted = JSON.parse(JSON.stringify(first.record)) as typeof record;
    const second = new ProjectSupervisor(persisted, {
      ndxBin: serveScript(scripts, beaconPort, true),
      portFileTimeoutMs: 30_000,
      stopGraceMs: STOP_GRACE_MS,
    });
    cleanups.push(() => second.close({ stopChildren: true }));
    await second.attach();

    const serving = second.status().pid;
    expect(second.status()).toMatchObject({ state: "healthy", attached: false });
    expect(started.filter((pid) => isPidAlive(pid))).toEqual([serving]);
  });
});

interface FetchingServer {
  pid: number;
  port: number;
  /**
   * Make the process's first outgoing fetch (to itself, on loopback); resolves
   * once it has been answered. From then on lsof lists one more mapped file
   * for the process ({@link mappedFileStub}).
   */
  fetchOnce(): Promise<void>;
  /**
   * Whether the process has exited, by its own child handle: its pid may
   * already name another process. The exit event can trail the hub's stop, so
   * this waits up to `ms` for it, then answers false.
   */
  exitsWithin(ms: number): Promise<boolean>;
}

/** A real project server stand-in, in its own process, that answers `/api/status` for `dir` and fetches on request. */
async function fetchingServerIn(dir: string): Promise<FetchingServer> {
  const script = `
    const server = require("node:http").createServer((req, res) => {
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ projectDir: ${JSON.stringify(dir)}, server: { pid: process.pid } }));
    });
    server.listen(0, "127.0.0.1", () => process.stdout.write(server.address().port + "\\n"));
    process.stdin.once("data", async () => {
      await (await fetch("http://127.0.0.1:" + server.address().port)).text();
      process.stdout.write("fetched\\n");
    });
  `;
  const child = spawn(process.execPath, ["-e", script], { cwd: dir, stdio: ["pipe", "pipe", "inherit"] });
  cleanups.push(() => killAndWait(child));
  const exited = new Promise<true>((resolve) => child.once("exit", () => resolve(true)));
  const nextLine = () =>
    new Promise<string>((resolve, reject) => {
      const onExit = () => reject(new Error("fetching server exited early"));
      child.once("exit", onExit);
      child.stdout!.once("data", (chunk: Buffer) => {
        child.off("exit", onExit);
        resolve(chunk.toString().trim());
      });
    });
  const port = Number(await nextLine());
  return {
    pid: child.pid!,
    port,
    async fetchOnce() {
      const answered = nextLine();
      child.stdin!.write("fetch\n");
      expect(await answered).toBe("fetched");
      mappedFileStub.pid = child.pid!;
    },
    async exitsWithin(ms) {
      let timer: NodeJS.Timeout | undefined;
      const limit = new Promise<false>((resolve) => {
        timer = setTimeout(() => resolve(false), ms);
      });
      try {
        return await Promise.race([exited, limit]);
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

// On macOS a process can map more files (ICU data, system caches) on its first
// outgoing fetch, which once changed its identity: the hub then reported a
// running server stopped, and a later start could run a second one beside it.
describe("a process that loads more files while it runs", () => {
  beforeEach(() => {
    if (psExecRefused()) startTimeStub.value = "Thu Dec 31 05:00:01 2026";
  });

  it("keeps its identity across its first outgoing fetch", async () => {
    const server = await fetchingServerIn(scratchDir("hub-pid-identity-fetch-"));
    const before = await readProcessIdentity(server.pid);
    expect(before).not.toBeNull();
    await server.fetchOnce();
    expect(await readProcessIdentity(server.pid)).toBe(before);
  });

  it("is stopped, not forgotten, when it was adopted before that fetch", async () => {
    const repo = scratchDir("hub-pid-guard-repo-");
    const server = await fetchingServerIn(repo);
    const sup = new ProjectSupervisor(adoptedRecord("fetching", repo, server.pid, server.port), {});
    await sup.attach();
    expect(sup.status()).toMatchObject({ state: "healthy", attached: true, pid: server.pid });

    await server.fetchOnce();

    expect(await sup.stop()).toEqual({ stopped: true });
    expect(await server.exitsWithin(5_000)).toBe(true);
    expect(sup.status()).toMatchObject({ state: "stopped", pid: null, port: null });
  });
});

describe("readProcessIdentity", () => {
  // A sandbox that refuses to exec the setuid `ps` (macOS Seatbelt) leaves no
  // identity to read. Only that refusal picks the second case: where `ps` can
  // run, a null read fails the first.
  const refused = psExecRefused();

  it.runIf(!refused)("reads the same identity twice for one process and different ones for two", async () => {
    const one = await decoyIn(scratchDir("hub-pid-identity-a-"));
    const two = await decoyIn(scratchDir("hub-pid-identity-b-"));
    const first = await readProcessIdentity(one.pid);
    expect(first).not.toBeNull();
    expect(await readProcessIdentity(one.pid)).toBe(first);
    expect(await readProcessIdentity(two.pid)).not.toBe(first);
  });

  it.runIf(refused)("reads none for a live process where the sandbox refuses to run ps, so the hub signals nothing", async () => {
    const decoy = await decoyIn(scratchDir("hub-pid-identity-refused-"));
    expect(isPidAlive(decoy.pid)).toBe(true);
    expect(await readProcessIdentity(decoy.pid)).toBeNull();
  });

  it("reads none for a process that has exited", async () => {
    const decoy = await decoyIn(scratchDir("hub-pid-identity-gone-"));
    const exited = new Promise((resolve) => decoy.child.once("exit", resolve));
    decoy.child.kill("SIGKILL");
    await exited;
    expect(await readProcessIdentity(decoy.pid)).toBeNull();
  });
});
