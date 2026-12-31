/**
 * A quiet-moment update across a real hub and real project server: a
 * dashboard loop stops for the hold, a task queues behind it, the hub hands
 * over and stops with its project server, and the next hub brings both back
 * and runs them in order — the loop first, unpinned, then the queued task.
 *
 * The project server is the compiled `dist/cli/index.js serve` (see
 * built-server-guard.ts). The `ndx work` it spawns is a fake (`NDX_CLI_PATH`)
 * that logs its arguments; the first one waits for the hold file, as hench
 * does between tasks, and records the held-for-update outcome in the outcome
 * file its server named.
 *
 * @see packages/web/src/hub/hub.ts — Hub.handOver, Hub.restoreHandedOver
 */

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { serializeDocument } from "@n-dx/rex";
import { assertFreshServerBuild } from "../helpers/built-server-guard.js";
import { startHub } from "../../src/hub/index.js";
import type { HubHandle } from "../../src/hub/index.js";
import { removeTempDir } from "../helpers/temp-dir.js";

const WEB_PKG = resolve(fileURLToPath(import.meta.url), "../../..");
const NDX_BIN = join(WEB_PKG, "dist/cli/index.js");

/** `ndx work`, as far as this test needs: log the arguments; the first loop waits for the hold. */
const FAKE_NDX = `
const { appendFileSync, existsSync, mkdirSync, writeFileSync } = require("node:fs");
const { dirname } = require("node:path");
const args = process.argv.slice(2);
appendFileSync(process.env.FAKE_NDX_LOG, JSON.stringify(args) + "\\n");
if (!args.some((a) => a.startsWith("--task=held-"))) process.exit(0);
const holdFile = process.env.NDX_UPDATE_HOLD_FILE;
const outcomeFile = process.env.NDX_RUN_OUTCOME_FILE;
// Runs until the hold appears; the test's own waits and teardown bound it.
const wait = () => {
  if (holdFile && existsSync(holdFile)) {
    console.log("worked one task");
    mkdirSync(dirname(outcomeFile), { recursive: true });
    writeFileSync(outcomeFile, JSON.stringify({ outcome: "held-for-update", remaining: null }));
    process.exit(0);
  }
  setTimeout(wait, 100);
};
wait();
`;

const PRD = {
  schema: "rex/v1",
  title: "Update restart",
  items: [
    {
      id: "epic-1",
      title: "Epic",
      status: "pending",
      level: "epic",
      children: [
        { id: "held-loop", title: "Loop start", status: "pending", level: "task" },
        { id: "queued-task", title: "Queued task", status: "pending", level: "task" },
        { id: "held-stopped", title: "Loop stopped while paused", status: "pending", level: "task" },
      ],
    },
  ],
};

function freePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const addr = probe.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      probe.close(() => resolvePort(port));
    });
  });
}

/**
 * Waits for the event itself; vi.waitFor's timeout is only a hang guardrail,
 * named by `what`. When it runs out, `lastSeen` says what the wait last saw,
 * so a stuck hub is named rather than only timed. The limits are not scaled:
 * these waits normally finish in seconds, and the one CI failure (job
 * 158039153242) looked stuck, not slow.
 */
async function waitFor(
  check: () => boolean | Promise<boolean>,
  what: string,
  lastSeen: () => string,
  timeoutMs = 30_000,
): Promise<void> {
  try {
    await vi.waitFor(async () => expect(await check(), `waiting for ${what}`).toBe(true), { timeout: timeoutMs, interval: 100 });
  } catch (error) {
    throw new Error(`${(error as Error).message}\n${lastSeen()}`, { cause: error });
  }
}

describe("hub restart for an update, with a real project server", () => {
  let dir: string;
  let home: string;
  let repo: string;
  let log: string;
  let tokenFile: string;
  const hubs: HubHandle[] = [];
  const env: Record<string, string | undefined> = {};

  beforeAll(() => {
    assertFreshServerBuild();
    dir = mkdtempSync(join(tmpdir(), "ndx-hub-update-restart-"));
    home = join(dir, "home");
    repo = join(dir, "repo");
    log = join(dir, "ndx-work.log");
    tokenFile = join(home, "auth.token");
    mkdirSync(home, { recursive: true });
    mkdirSync(join(repo, ".rex"), { recursive: true });
    mkdirSync(join(repo, ".hench", "runs"), { recursive: true });
    writeFileSync(join(repo, ".rex", "prd.md"), serializeDocument(PRD as never));
    const fake = join(dir, "fake-ndx.cjs");
    writeFileSync(fake, FAKE_NDX);
    writeFileSync(log, "");
    // Inherited by the hub's project servers and the runs they spawn. No OS
    // sandbox is needed for a fake run, and CI machines may have none.
    for (const [key, value] of Object.entries({ NDX_HOME: home, NDX_CLI_PATH: fake, FAKE_NDX_LOG: log, NDX_SANDBOX: "off" })) {
      env[key] = process.env[key];
      process.env[key] = value;
    }
  });

  afterAll(async () => {
    while (hubs.length) await hubs.pop()!.close({ stopChildren: true });
    for (const [key, value] of Object.entries(env)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await removeTempDir(dir);
  });

  /** Every line this test's hubs logged, oldest first; printed when a wait runs out. */
  const hubLog: string[] = [];
  /** The last answer (or fetch error) per `METHOD path`, for a wait that runs out. */
  const lastAnswer = new Map<string, unknown>();

  /** What a wait last saw: the named endpoints' last answers, the fake loop's log and the hub's. */
  function lastSeen(...requests: string[]): () => string {
    return () => [
      ...requests.map((request) => `last ${request}: ${lastAnswer.has(request) ? JSON.stringify(lastAnswer.get(request)) : "never answered"}`),
      `fake ndx work log:\n${readFileSync(log, "utf-8") || "(empty)"}`,
      `hub log:\n${hubLog.join("\n") || "(empty)"}`,
    ].join("\n");
  }

  async function hub(port: number, onLog?: (message: string) => void): Promise<HubHandle> {
    const handle = await startHub({
      port,
      log: (message) => {
        hubLog.push(message);
        onLog?.(message);
      },
      homeDir: home,
      tokenFile,
      selfBin: NDX_BIN,
      keepAlive: true,
      healthIntervalMs: 60_000,
      ndxCli: null,
      limits: { maxSessions: 4, memoryFloorBytes: 0 },
      freeMemory: () => 8 * 1024 ** 3,
      drainIntervalMs: 200,
      supervisor: { portFileTimeoutMs: 30_000, stopGraceMs: 3_000 },
    });
    hubs.push(handle);
    return handle;
  }

  async function call(port: number, method: string, path: string, body?: unknown) {
    const request = `${method} ${path}`;
    try {
      const res = await fetch(`http://127.0.0.1:${port}${path}`, {
        method,
        headers: { "Content-Type": "application/json", "X-Ndx-Token": readFileSync(tokenFile, "utf-8").trim(), Connection: "close" },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
      const text = await res.text();
      const answer = { status: res.status, body: text ? JSON.parse(text) : null };
      lastAnswer.set(request, answer);
      return answer;
    } catch (error) {
      lastAnswer.set(request, { error: (error as Error).message });
      throw error;
    }
  }

  const runs = (): string[][] => readFileSync(log, "utf-8").split("\n").filter(Boolean).map((line) => JSON.parse(line) as string[]);

  it("brings back a held loop and a queued task, and runs both in order", async () => {
    const port = await freePort();
    const first = await hub(port);
    const registered = await call(port, "POST", "/api/hub/projects", { id: "app", repoRoot: repo });
    expect(registered.body.project.status.state, JSON.stringify(registered.body)).toBe("healthy");

    // A queue run's loop starts, and stops after its current task once the hold is taken.
    const started = await call(port, "POST", "/p/app/api/hench/execute", { taskId: "held-loop", mode: "loop", queueOnly: true });
    expect(started.status, JSON.stringify(started.body)).toBe(202);
    await waitFor(() => runs().length === 1, "the loop to start", lastSeen());
    expect((await call(port, "POST", "/api/hub/hold", { holder: "desktop", ttlMs: 120_000 })).status).toBe(200);
    const queued = await call(port, "POST", "/p/app/api/hench/execute", { taskId: "queued-task" });
    expect(queued.body).toMatchObject({ queued: true, reason: "held" });

    // Quiet only once the loop has stopped and reached the hub's queue.
    await waitFor(async () => (await call(port, "GET", "/api/hub/live-work")).body.quiet === true, "quiet", lastSeen("GET /api/hub/live-work"));
    const granted = await call(port, "POST", "/api/hub/handover", { forUpdate: true, holder: "desktop" });
    expect(granted.status, JSON.stringify(granted.body)).toBe(200);
    expect(granted.body.queued).toBe(2);
    expect(existsSync(join(home, "hub-sessions.handover.json"))).toBe(true);

    // The hub stops with its project server, as `ndx hub stop` stops it.
    await first.close({ stopChildren: true });
    hubs.splice(hubs.indexOf(first), 1);
    expect(runs()).toHaveLength(1);

    // The hub starts queued runs one at a time, each once its server has spawned
    // it; its log is that order. The children both run at once, so the order
    // they reach FAKE_NDX_LOG is a race between two process startups.
    const dispatched: string[] = [];
    const next = await hub(port, (message) => {
      const started = /^\[hub\] admission: started queued (\S+)$/.exec(message);
      if (started) dispatched.push(started[1]);
    });
    await waitFor(
      () => dispatched.length === 2 && runs().length === 3,
      "both runs to start after the restart",
      () => `dispatched: ${JSON.stringify(dispatched)}\n${lastSeen()()}`,
      60_000,
    );
    // The loop first, then the queued task.
    expect(dispatched).toEqual(["app/held-loop", "app/queued-task"]);
    const restarted = runs().slice(1);
    const queuedRuns = restarted.filter((args) => args.includes("--task=queued-task"));
    const resumedRuns = restarted.filter((args) => !args.includes("--task=queued-task"));
    expect(queuedRuns, JSON.stringify(restarted)).toHaveLength(1);
    expect(resumedRuns, JSON.stringify(restarted)).toHaveLength(1);
    const [resumed] = resumedRuns;
    const [queuedRun] = queuedRuns;
    // The loop unpinned, still a loop and still confined to the queue; the queued task pinned.
    expect(resumed).toContain("--loop");
    expect(resumed).toContain("--queue-only");
    expect(resumed.some((a) => a.startsWith("--task="))).toBe(false);
    expect(queuedRun).toContain("--task=queued-task");
    expect(queuedRun).not.toContain("--queue-only");
    expect((await call(next.port, "GET", "/api/hub/queue")).body).toMatchObject({ entries: [], dropped: [] });
    await next.close({ stopChildren: true });
    hubs.splice(hubs.indexOf(next), 1);
  }, 180_000);

  it("does not resume a loop stopped after the hub queued it, once the hub restarts", async () => {
    writeFileSync(log, "");
    hubLog.length = 0;
    lastAnswer.clear();
    const port = await freePort();
    const first = await hub(port);
    await waitFor(async () => (await call(port, "GET", "/api/hub/projects")).body.projects?.[0]?.status?.state === "healthy", "the project server", lastSeen("GET /api/hub/projects"));

    expect((await call(port, "POST", "/p/app/api/hench/execute", { taskId: "held-stopped", mode: "loop" })).status).toBe(202);
    await waitFor(() => runs().length === 1, "the loop to start", lastSeen());
    expect((await call(port, "POST", "/api/hub/hold", { holder: "desktop", ttlMs: 120_000 })).status).toBe(200);
    // Quiet once the hub has swept the paused loop into its queue and its server has the acknowledgment.
    await waitFor(async () => (await call(port, "GET", "/api/hub/live-work")).body.quiet === true, "quiet", lastSeen("GET /api/hub/live-work"));
    expect((await call(port, "GET", "/api/hub/queue")).body.entries).toEqual([expect.objectContaining({ taskId: "held-stopped", resume: true })]);

    // Stop, after the sweep and before the restart.
    const stopped = await call(port, "POST", "/p/app/api/hench/execute/held-stopped/terminate");
    expect(stopped.body, JSON.stringify(stopped.body)).toMatchObject({ method: "held-removed" });

    const granted = await call(port, "POST", "/api/hub/handover", { forUpdate: true, holder: "desktop" });
    expect(granted.status, JSON.stringify(granted.body)).toBe(200);
    expect(granted.body.queued).toBe(0);
    await first.close({ stopChildren: true });
    hubs.splice(hubs.indexOf(first), 1);

    const next = await hub(port);
    await waitFor(async () => (await call(port, "GET", "/api/hub/projects")).body.projects?.[0]?.status?.state === "healthy", "the project server after the restart", lastSeen("GET /api/hub/projects"));
    expect((await call(next.port, "GET", "/p/app/api/hench/execute/status")).body.executions).toEqual([]);
    expect((await call(next.port, "GET", "/api/hub/queue")).body).toMatchObject({ entries: [], dropped: [] });
    expect(runs()).toHaveLength(1);
  }, 180_000);
});
