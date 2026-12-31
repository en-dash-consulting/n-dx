/**
 * The credential store across real processes, against the built package.
 *
 * - Two writers in separate processes, each setting its own entries in a
 *   tight loop, lose no update: the cross-process lock serializes their
 *   read-modify-write. Without it the second writer's read predates the
 *   first one's rename and its write drops that entry.
 * - Ten writers racing to take over a dead holder's lock lose no update and
 *   leave no lock or guard file behind.
 * - `dist/cli/credentials.js`, the file core spawns, takes the value on stdin
 *   and never prints it.
 *
 * Runs `dist/`; rebuild llm-client after changing its source.
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { hermeticEnv } from "../../../../tests/hermetic-harness.mjs";
import { removeTempDirSync } from "../../../../tests/temp-dir.mjs";

const DIST = join(import.meta.dirname, "../../dist");
const PUBLIC_URL = pathToFileURL(join(DIST, "public.js")).href;
const CLI = join(DIST, "cli/credentials.js");
const PER_WRITER = 25;
/**
 * The lost-update race on a dead holder's lock showed in 19 of 30 runs of 10
 * writers before takeover was guarded; 10 runs miss it with odds near 1e-5.
 */
const TAKEOVER_RUNS = 10;
const TAKEOVER_WRITERS = 10;
/**
 * The dead holder's PID. Not a child that has exited: Windows recycles a freed
 * PID quickly, and this test spawns over a hundred processes (writers, and an
 * icacls behind each write) while the same "dead" PID sits in every round's
 * lock. Once a live process holds it, the lock reads as live and every writer
 * waits out the lock timeout. That failed two dozen Windows runs (43466965164
 * among them), always after the first round and never in it. No process
 * holds this PID: it is above Linux's pid_max ceiling (2^22), macOS's 99999,
 * and any PID Windows hands out.
 */
const DEAD_PID = 2 ** 30;

let home: string;
beforeEach(() => { home = mkdtempSync(join(tmpdir(), "ndx-cred-e2e-")); });
afterEach(() => { removeTempDirSync(home); });

/**
 * The harness's environment with the ndx home at the temp directory. The
 * harness drops ambient credentials, TYPESAFE_API_KEY among them, so the CLI
 * reads only the file store.
 */
function childEnv(): Record<string, string> {
  return hermeticEnv({ ...process.env, NDX_HOME: home });
}

/**
 * How long each writer waits for the lock. These tests are about lost updates,
 * not lock latency, and the lock is not fair: a writer looping on its own
 * entries re-takes it the moment it lets go, so its rival can wait out all 25
 * of them. With an icacls spawn behind every Windows write, that passed the
 * 10 s default on a loaded runner (CI run 42107705391). The takeover test's
 * writers get it too, since startWriter is shared: ten writers queue on one
 * lock, each behind an icacls spawn, and a round took about 7 s on a loaded
 * Windows host, close to that default. A takeover that never happens still
 * fails, as a lock timeout; a slow one within 45 s does not. Below
 * WRITERS_TIMEOUT_MS, so a wedged lock still fails as a lock timeout, not a
 * test timeout.
 */
const WRITER_LOCK_TIMEOUT_MS = 45_000;

/** How a writer process ended, and what it printed on stderr. */
interface WriterExit {
  label: string;
  code: number | null;
  signal: NodeJS.Signals | null;
  stderr: string;
}

/**
 * One line naming the writer, its exit and its stderr. A writer killed from
 * outside prints nothing: on Windows TerminateProcess leaves exit code 1, on
 * POSIX a null code and a signal. A kill another test aimed at a recorded PID
 * that Windows had already handed to a writer looked exactly like that (CI jobs
 * 145477423673 and 150315381843), so the empty case says so.
 */
function describeExit({ label, code, signal, stderr }: WriterExit): string {
  const text = stderr.trim() || "(empty: a writer stopped from outside, as by a kill aimed at a reused PID, ends like this)";
  return `${label}: exit code ${code}, signal ${signal}, stderr: ${text}`;
}

interface Writer {
  /** Settles when the writer reports ready; rejects at once if it exits first. */
  ready: Promise<void>;
  go: () => void;
  exit: Promise<WriterExit>;
  /** Closes stdin, so a writer still waiting for `go` exits on its own. */
  release: () => void;
}

/**
 * Spawn a writer script with its stderr captured. `ready` rejects when the
 * process exits before printing anything: a writer that died there used to
 * leave `ready` pending until the test's own 120 s timeout.
 */
function spawnWriter(label: string, script: string): Writer {
  const child = spawn(process.execPath, ["--input-type=module", "-e", script], { env: childEnv(), stdio: ["pipe", "pipe", "pipe"] });
  let stderr = "";
  child.stderr!.setEncoding("utf-8");
  child.stderr!.on("data", (chunk: string) => { stderr += chunk; });
  const exit = new Promise<WriterExit>((resolve, reject) => {
    child.on("error", reject);
    child.on("close", (code, signal) => resolve({ label, code, signal, stderr }));
  });
  const ready = new Promise<void>((resolve, reject) => {
    child.stdout!.once("data", () => resolve());
    exit.then((ended) => reject(new Error(`${describeExit(ended)}, before it was ready`)), reject);
  });
  const running = () => child.exitCode === null && child.signalCode === null;
  return {
    ready,
    exit,
    go: () => { if (running()) child.stdin!.write("go\n"); },
    release: () => { if (running()) child.stdin!.end(); },
  };
}

/**
 * Start a writer that loads the module, reports ready, then writes its
 * entries once it reads a line on stdin. The barrier makes the two loops
 * overlap; without it one process's startup can outlast the other's writes.
 */
function startWriter(
  id: string,
  { count = PER_WRITER, ndxHome = home, label = `writer ${id}` }: { count?: number; ndxHome?: string; label?: string } = {},
): Writer {
  return spawnWriter(label, `
    const { setCredential } = await import(${JSON.stringify(PUBLIC_URL)});
    process.stdout.write("ready\\n");
    process.stdin.once("data", () => {
      for (let i = 0; i < ${count}; i++) {
        setCredential("connection:${id}-" + i, "placeholder-${id}-" + i, { ndxHome: ${JSON.stringify(ndxHome)}, lockTimeoutMs: ${WRITER_LOCK_TIMEOUT_MS} });
      }
      process.exit(0);
    });
  `);
}

/**
 * Wait for every writer to be ready, start them together, and return a line
 * for each one that failed. Writers still waiting are released and awaited on
 * every way out, so a failed round leaves no process behind.
 */
async function runWriters(writers: Writer[]): Promise<string[]> {
  try {
    await Promise.all(writers.map((w) => w.ready));
    for (const w of writers) w.go();
    const exits = await Promise.all(writers.map((w) => w.exit));
    return exits.filter((e) => e.code !== 0).map(describeExit);
  } finally {
    for (const w of writers) w.release();
    await Promise.allSettled(writers.map((w) => w.exit));
  }
}

/**
 * The writers' 50 updates run one at a time under the lock, and on Windows
 * each one also spawns icacls for the owner-only ACL: a few hundred
 * milliseconds a write on a CI runner, well past vitest's 5 s default.
 */
const WRITERS_TIMEOUT_MS = 60_000;

describe("credential store across processes", () => {
  it("two concurrent writers lose no update", { timeout: WRITERS_TIMEOUT_MS }, async () => {
    expect(await runWriters([startWriter("a"), startWriter("b")])).toEqual([]);

    const store = JSON.parse(readFileSync(join(home, "credentials.json"), "utf-8"));
    const names = Object.keys(store.entries).sort();
    const expected = ["a", "b"].flatMap((id) => Array.from({ length: PER_WRITER }, (_, i) => `connection:${id}-${i}`)).sort();
    expect(names).toEqual(expected);
  });

  it("writers racing to take over a dead holder's lock lose no update", { timeout: WRITERS_TIMEOUT_MS * 2 }, async () => {
    for (let run = 0; run < TAKEOVER_RUNS; run++) {
      const runHome = join(home, `run-${run}`);
      mkdirSync(runHome);
      writeFileSync(join(runHome, "credentials.json.lock"), JSON.stringify({ pid: DEAD_PID, token: "dead", since: "2026-01-01T00:00:00.000Z" }));
      const ids = Array.from({ length: TAKEOVER_WRITERS }, (_, i) => `w${i}`);
      const writers = ids.map((id) => startWriter(id, { count: 1, ndxHome: runHome, label: `round ${run}, writer ${id}` }));
      expect(await runWriters(writers)).toEqual([]);

      const store = JSON.parse(readFileSync(join(runHome, "credentials.json"), "utf-8"));
      expect(Object.keys(store.entries).sort(), `run ${run}`).toEqual(ids.map((id) => `connection:${id}-0`).sort());
      expect(readdirSync(runHome).filter((f) => f !== "credentials.json"), `run ${run}`).toEqual([]);
    }
  });

  it("a writer that exits before it is ready fails at once, naming its exit and stderr", async () => {
    // Within vitest's 5 s default: a writer that died before ready used to hold
    // the takeover test until its 120 s timeout.
    const loud = spawnWriter("round 3, writer w7", `process.stderr.write("lock timed out\\n"); process.exit(3);`);
    await expect(loud.ready).rejects.toThrow("round 3, writer w7: exit code 3, signal null, stderr: lock timed out");
    const quiet = spawnWriter("round 4, writer w2", "process.exit(1);");
    await expect(quiet.ready).rejects.toThrow(/round 4, writer w2: exit code 1, signal null, stderr: \(empty: a writer stopped from outside/);
  });

  it("the spawnable CLI stores a value from stdin and never prints it", () => {
    const value = "placeholder-spawned-key";
    const set = spawnSync(process.execPath, [CLI, "set", "typesafe"], { env: childEnv(), input: `${value}\n`, encoding: "utf-8" });
    expect(set.status).toBe(0);
    expect(set.stdout + set.stderr).not.toContain(value);
    // The test's NDX_HOME reached the child: the entry is in this home's store.
    expect(Object.keys(JSON.parse(readFileSync(join(home, "credentials.json"), "utf-8")).entries)).toContain("typesafe");

    const status = spawnSync(process.execPath, [CLI, "status", "--json"], { env: childEnv(), encoding: "utf-8" });
    expect(status.status).toBe(0);
    expect(status.stdout).not.toContain(value);
    expect(JSON.parse(status.stdout)[0]).toMatchObject({ name: "typesafe", source: "file", backend: "file" });

    const argv = spawnSync(process.execPath, [CLI, "set", "typesafe", value], { env: childEnv(), input: "", encoding: "utf-8" });
    expect(argv.status).toBe(2);
    expect(argv.stdout + argv.stderr).not.toContain(value);
  });
});
