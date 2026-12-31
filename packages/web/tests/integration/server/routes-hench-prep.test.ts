/**
 * GET /api/hench/prep/:taskId, POST /api/hench/prep/:taskId/preview and
 * GET /api/hench/ready: the reads behind the Prepare task modal and the
 * Ready to run list. `ndx` itself is faked (exec is mocked); what is pinned is
 * what the routes spawn, where, and what they add to or do with its output.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtemp, mkdir, writeFile, rm, readFile } from "node:fs/promises";
import { existsSync, realpathSync } from "node:fs";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { request as httpRequest, type Server } from "node:http";

const { execMock } = vi.hoisted(() => ({ execMock: vi.fn() }));
vi.mock("@n-dx/llm-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@n-dx/llm-client")>();
  // Only the `ndx work …` and `ndx hench runs diagnose …` spawns are faked; git
  // (worktree list) and the CLI version probes behind the catalog still run for real.
  const exec: typeof actual.exec = (cmd, args, opts) =>
    args.includes("work") || args.includes("diagnose") ? execMock(cmd, args, opts) : actual.exec(cmd, args, opts);
  return { ...actual, exec };
});

vi.mock("../../../src/server/rex-gateway.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../src/server/rex-gateway.js")>();
  return {
    ...actual,
    findNextTask: vi.fn(actual.findNextTask),
    findActionableTasks: vi.fn(actual.findActionableTasks),
  };
});

vi.mock("../../../src/server/stuck-tasks.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../src/server/stuck-tasks.js")>();
  return { ...actual, loadStuckTaskIds: vi.fn(actual.loadStuckTaskIds) };
});

import { REVIEW_MODELS, TIER_MODELS } from "@n-dx/llm-client";
import { collectCompletedIds, findActionableTasks, findNextTask } from "../../../src/server/rex-gateway.js";
import { loadStuckTaskIds } from "../../../src/server/stuck-tasks.js";
import type { ServerContext } from "../../../src/server/types.js";
import { resetHenchRouteStateForTests } from "../../../src/server/routes-hench.js";
import {
  handleHenchPrepRoute,
  PREP_MAX_IN_FLIGHT,
  PREP_PREVIEW_TIMEOUT_MS,
  PREP_RESOLVE_TIMEOUT_MS,
  READY_DESCRIPTION_MAX,
  diagnoseTaskRun,
  previewTaskRun,
  resolveTaskRun,
} from "../../../src/server/routes-hench-prep.js";
import { renderWorkPreview, workOptions } from "../../../src/server/sidecar/carry-out.js";
import { HUB_ADMISSION_HEADER, formatHubAdmissionHeader } from "../../../src/shared/index.js";
import { startRouteTestServer, closeRouteTestServer } from "../../helpers/server-route-test-support.js";
import { RM_RETRY, removeTempDir } from "../../../../../tests/temp-dir.mjs";

const CLAUDE_MODEL = TIER_MODELS.claude.standard;

const RESOLVE_JSON = {
  task: { id: "task-1", title: "Prep me", status: "pending", level: "task", blockedBy: [], claimedBy: null },
  workspace: { root: "ignored", branch: "from-hench", dirty: true },
  resolved: { vendor: { value: "claude", source: "llm.vendor" } },
  options: [],
  refusals: [],
  command: "ndx work --task=task-1 --auto .",
};

function git(cwd: string, ...args: string[]): string {
  return execFileSync(
    "git",
    ["-c", "user.email=test@example.com", "-c", "user.name=Test", "-c", "commit.gpgsign=false", ...args],
    { cwd, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] },
  );
}

interface Served {
  ctx: ServerContext;
  server: Server;
  port: number;
}

async function serve(ctx: ServerContext): Promise<Served> {
  const started = await startRouteTestServer((req, res) => handleHenchPrepRoute(req, res, ctx));
  return { ctx, server: started.server, port: started.port };
}

async function seedWorkspace(dir: string): Promise<ServerContext> {
  const rexDir = join(dir, ".rex");
  await mkdir(join(rexDir, ".cache"), { recursive: true });
  await mkdir(join(dir, ".hench", "runs"), { recursive: true });
  await writeFile(join(dir, ".n-dx.json"), JSON.stringify({ llm: { vendor: "claude" } }));
  return { projectDir: dir, svDir: join(dir, ".sourcevision"), rexDir, dev: false };
}

async function writeTasks(ctx: ServerContext, items: Array<Record<string, unknown>>): Promise<void> {
  await writeFile(join(ctx.rexDir, ".cache", "prd.json"), JSON.stringify({ schema: "rex/v1", title: "prep", items }));
}

describe("hench prep routes", () => {
  let tmpDir: string;
  let ctx: ServerContext;
  let served: Served[];

  async function open(c: ServerContext): Promise<number> {
    const s = await serve(c);
    served.push(s);
    return s.port;
  }

  beforeEach(async () => {
    resetHenchRouteStateForTests();
    execMock.mockReset();
    execMock.mockResolvedValue({ stdout: JSON.stringify(RESOLVE_JSON), stderr: "", exitCode: 0, error: null, started: true });
    served = [];
    tmpDir = realpathSync.native(await mkdtemp(join(tmpdir(), "hench-prep-")));
    ctx = await seedWorkspace(tmpDir);
  });

  afterEach(async () => {
    for (const s of served) await closeRouteTestServer(s.server);
    await removeTempDir(tmpDir);
  });

  describe("in-process reads (Sidecar Describe)", () => {
    it("hand the caller's AbortSignal to the ndx spawn, so a stop kills it", async () => {
      const signals: Array<AbortSignal | undefined> = [];
      execMock.mockImplementation((_cmd: string, _args: string[], opts: { signal?: AbortSignal }) => {
        signals.push(opts.signal);
        return new Promise((resolve) => {
          opts.signal?.addEventListener("abort", () =>
            resolve({ stdout: "", stderr: "", exitCode: null, error: new Error("killed"), started: true }));
        });
      });
      const controller = new AbortController();
      const reads = Promise.all([
        resolveTaskRun(ctx, "task-1", {}, controller.signal),
        previewTaskRun(ctx, "task-1", {}, controller.signal),
      ]);
      for (let i = 0; i < 50 && signals.length < 2; i++) await new Promise((r) => setImmediate(r));
      expect(signals).toEqual([controller.signal, controller.signal]);

      controller.abort();
      const [resolved, previewed] = await reads;
      expect(resolved.ok).toBe(false);
      expect(previewed.ok).toBe(false);
    });

    it("resolve a Sidecar --fresh start with --fresh, so the work card's preview shows it", async () => {
      // hench prints the command its flags make; echo the spawned flags the same way.
      execMock.mockImplementation(async (_cmd: string, args: string[]) => ({
        stdout: JSON.stringify({ ...RESOLVE_JSON, command: `ndx work --task=task-1 --auto${args.includes("--fresh") ? " --fresh" : ""} .` }),
        stderr: "",
        exitCode: 0,
        error: null,
        started: true,
      }));
      const fresh = await resolveTaskRun(ctx, "task-1", workOptions({ taskId: "task-1", options: { fresh: true } }));
      expect(execMock.mock.calls[0]![1]).toContain("--fresh");
      expect(fresh.ok && renderWorkPreview(fresh.resolution).split("\n")[0]).toBe("ndx work --task=task-1 --auto --fresh .");

      const plain = await resolveTaskRun(ctx, "task-1", workOptions({ taskId: "task-1" }));
      expect(execMock.mock.calls[1]![1]).not.toContain("--fresh");
      expect(plain.ok && renderWorkPreview(plain.resolution)).not.toContain("--fresh");
    });
  });

  describe("in-process reads (Sidecar Diagnose run)", () => {
    const DIAGNOSIS = { verdict: "test-gate-failed", reason: "tests failed" };

    it("spawns `ndx hench runs diagnose <id> --format=json <dir>` in the run's worktree and returns the parsed object", async () => {
      execMock.mockResolvedValue({ stdout: JSON.stringify(DIAGNOSIS), stderr: "", exitCode: 0, error: null, started: true });
      const sibling = join(tmpDir, "sibling-worktree");
      const result = await diagnoseTaskRun(ctx, "run-1", sibling);
      expect(result).toEqual({ ok: true, diagnosis: DIAGNOSIS });
      expect(execMock).toHaveBeenCalledTimes(1);
      const [, args, opts] = execMock.mock.calls[0] as [string, string[], { cwd: string; timeout: number }];
      expect(args.slice(-6)).toEqual(["hench", "runs", "diagnose", "run-1", "--format=json", sibling]);
      expect(opts.timeout).toBe(PREP_RESOLVE_TIMEOUT_MS);
    });

    it("fails, naming the stderr tail, when ndx exits non-zero", async () => {
      execMock.mockResolvedValue({ stdout: "", stderr: "Run not found", exitCode: 1, error: null, started: true });
      const result = await diagnoseTaskRun(ctx, "run-1", tmpDir);
      expect(result.ok).toBe(false);
      expect(!result.ok && result.failure).toContain("Run not found");
    });

    it.each(["hello", "[1]", "null"])("fails when stdout is not a JSON object (%s)", async (stdout) => {
      execMock.mockResolvedValue({ stdout, stderr: "", exitCode: 0, error: null, started: true });
      expect(await diagnoseTaskRun(ctx, "run-1", tmpDir)).toEqual({ ok: false, failure: expect.any(String) });
    });

    it("refuses without spawning once the in-flight cap is reached", async () => {
      const controller = new AbortController();
      execMock.mockImplementation((_cmd: string, _args: string[], opts: { signal?: AbortSignal }) =>
        new Promise((resolve) => {
          opts.signal?.addEventListener("abort", () =>
            resolve({ stdout: "", stderr: "", exitCode: null, error: new Error("killed"), started: true }));
        }));
      const held = Array.from({ length: PREP_MAX_IN_FLIGHT }, (_, i) =>
        resolveTaskRun(ctx, `t${i}`, {}, controller.signal));
      for (let i = 0; i < 50 && execMock.mock.calls.length < PREP_MAX_IN_FLIGHT; i++) await new Promise((r) => setImmediate(r));
      expect(execMock).toHaveBeenCalledTimes(PREP_MAX_IN_FLIGHT);

      const over = await diagnoseTaskRun(ctx, "run-1", tmpDir);
      expect(over.ok).toBe(false);
      expect(!over.ok && over.failure).toContain("too many");
      expect(execMock).toHaveBeenCalledTimes(PREP_MAX_IN_FLIGHT);

      controller.abort();
      await Promise.all(held);
    });
  });

  describe("GET /api/hench/prep/:taskId", () => {
    it("returns the resolve JSON plus catalog, admission, workspace and recommendation:null", async () => {
      const port = await open(ctx);
      const res = await fetch(`http://127.0.0.1:${port}/api/hench/prep/task-1`);
      expect(res.status).toBe(200);
      const body = await res.json();

      expect(body.task).toEqual(RESOLVE_JSON.task);
      expect(body.command).toBe(RESOLVE_JSON.command);
      expect(body.resolved).toEqual(RESOLVE_JSON.resolved);
      expect(body.recommendation).toBeNull();
      expect(body.pairSupported).toBe(true);
      // The catalog entry of the vendor hench resolved, not every vendor's.
      expect(body.catalog.vendor).toBe("claude");
      expect(body.catalog.providers).toEqual(expect.arrayContaining(["cli"]));
      expect(body.catalog.models).toContain(CLAUDE_MODEL);
      expect(body.catalog.claude).toBeUndefined();
      // Not served through the hub: no admission state to report.
      expect(body.admission).toBeNull();
      // Outside a git repository the served directory is the only workspace.
      expect(body.workspace).toMatchObject({ root: tmpDir, branch: "from-hench", isAnchor: true, dirty: true, liveRun: false });
    });

    it("lists each pair reviewer vendor's models and review defaults, so the modal can follow the reviewer", async () => {
      await writeFile(join(tmpDir, ".n-dx.json"), JSON.stringify({
        llm: { vendor: "claude", codex: { reviewModel: "gpt-6-astra" } },
      }));
      const port = await open(ctx);
      const body = await (await fetch(`http://127.0.0.1:${port}/api/hench/prep/task-1`)).json();

      expect(Object.keys(body.reviewers).sort()).toEqual(["claude", "codex"]);
      expect(body.reviewers.claude.models).toContain(CLAUDE_MODEL);
      expect(body.reviewers.claude.vendorDefault).toBe(REVIEW_MODELS.claude);
      expect(body.reviewers.claude.projectDefault).toBe(REVIEW_MODELS.claude);
      // The reviewer's own vendor list, not the executor's.
      expect(body.reviewers.codex.models.every((m: string) => !m.startsWith("claude"))).toBe(true);
      expect(body.reviewers.codex.vendorDefault).toBe(REVIEW_MODELS.codex);
      expect(body.reviewers.codex.projectDefault).toBe("gpt-6-astra");
    });

    it("adds the run's directory and the item's header fields from the PRD", async () => {
      await writeTasks(ctx, [{
        id: "epic-1", title: "The epic", level: "epic", status: "pending", children: [{
          id: "task-1", title: "Prep me", level: "task", status: "pending", priority: "high",
          acceptanceCriteria: ["one", "two"],
        }],
      }]);
      const port = await open(ctx);
      const body = await (await fetch(`http://127.0.0.1:${port}/api/hench/prep/task-1`)).json();
      expect(body.dir).toBe(tmpDir);
      expect(body.detail).toEqual({ priority: "high", parentChain: ["The epic"], criteriaCount: 2 });
      // No saved block: "none" is a real version a PUT can send back.
      expect(body.savedVersion).toBe("none");
    });

    it("reports the version of the task's saved block, so a save can be made against it", async () => {
      await writeTasks(ctx, [{
        id: "task-1", title: "Prep me", level: "task", status: "pending",
        run: { tier: "heavy", review: true },
      }]);
      const port = await open(ctx);
      const body = await (await fetch(`http://127.0.0.1:${port}/api/hench/prep/task-1`)).json();

      expect(body.savedVersion).not.toBe("none");
      expect(body.savedVersion).toMatch(/^[0-9a-f]{12}$/);
    });

    it("answers detail:null for an id the PRD does not have", async () => {
      const port = await open(ctx);
      const body = await (await fetch(`http://127.0.0.1:${port}/api/hench/prep/task-1`)).json();
      expect(body.detail).toBeNull();
    });

    it("spawns `ndx work --task=<id> --resolve <dir>` in the workspace's directory with a 15 s timeout", async () => {
      const port = await open(ctx);
      await fetch(`http://127.0.0.1:${port}/api/hench/prep/task-1`);
      expect(execMock).toHaveBeenCalledTimes(1);
      const [, args, opts] = execMock.mock.calls[0] as [string, string[], { cwd: string; timeout: number }];
      expect(args.slice(-4)).toEqual(["work", "--task=task-1", "--resolve", tmpDir]);
      expect(opts.cwd).toBe(tmpDir);
      expect(opts.timeout).toBe(PREP_RESOLVE_TIMEOUT_MS);
      expect(PREP_RESOLVE_TIMEOUT_MS).toBe(15_000);
    });

    // Execute passes --reset-deferred for a deferred task; resolving without it
    // would report the run execute starts as refused (not-actionable).
    it("resolves a deferred task with --reset-deferred, the run execute starts", async () => {
      await writeTasks(ctx, [
        { id: "task-1", title: "Deferred", level: "task", status: "deferred" },
        { id: "task-2", title: "Pending", level: "task", status: "pending" },
      ]);
      const port = await open(ctx);
      await fetch(`http://127.0.0.1:${port}/api/hench/prep/task-1`);
      await fetch(`http://127.0.0.1:${port}/api/hench/prep/task-2`);
      const [deferred, pending] = execMock.mock.calls.map((c) => c[1] as string[]);
      expect(deferred!.slice(-5)).toEqual(["work", "--task=task-1", "--resolve", "--reset-deferred", tmpDir]);
      expect(pending).not.toContain("--reset-deferred");
    });

    it("keeps the task id one argv word", async () => {
      const port = await open(ctx);
      await fetch(`http://127.0.0.1:${port}/api/hench/prep/${encodeURIComponent("a b;--auto")}`);
      const [, args] = execMock.mock.calls[0] as [string, string[]];
      expect(args).toContain("--task=a b;--auto");
    });

    it("answers for the addressed worktree: its directory, its branch, not the anchor", async () => {
      git(tmpDir, "init", "--quiet", "-b", "main");
      await writeFile(join(tmpDir, "file.txt"), "x");
      git(tmpDir, "add", "file.txt");
      git(tmpDir, "commit", "--quiet", "-m", "init");
      const linked = join(realpathSync.native(await mkdtemp(join(tmpdir(), "hench-prep-wt-"))), "feature");
      git(tmpDir, "worktree", "add", "--quiet", "-b", "feature", linked);
      try {
        const featureCtx: ServerContext = { ...(await seedWorkspace(linked)), workspace: "feature" };
        const anchorPort = await open(ctx);
        const featurePort = await open(featureCtx);

        const anchor = await (await fetch(`http://127.0.0.1:${anchorPort}/api/hench/prep/task-1`)).json();
        expect(anchor.workspace).toMatchObject({ root: tmpDir, branch: "main", isAnchor: true });

        const feature = await (await fetch(`http://127.0.0.1:${featurePort}/api/hench/prep/task-1`)).json();
        expect(feature.workspace).toMatchObject({ key: "feature", root: linked, branch: "feature", isAnchor: false });

        const cwds = execMock.mock.calls.map((c) => (c[2] as { cwd: string }).cwd);
        expect(cwds).toEqual([tmpDir, linked]);
        const lastArgs = execMock.mock.calls[1]![1] as string[];
        expect(lastArgs[lastArgs.length - 1]).toBe(linked);
      } finally {
        await removeTempDir(join(linked, ".."));
      }
    });

    it("reports a live run in this worktree", async () => {
      await writeFile(join(tmpDir, ".hench", "runs", "run-live.json"), JSON.stringify({
        id: "run-live",
        taskId: "task-1",
        status: "running",
        startedAt: new Date().toISOString(),
        lastActivityAt: new Date().toISOString(),
        pid: process.pid,
      }));
      const port = await open(ctx);
      const body = await (await fetch(`http://127.0.0.1:${port}/api/hench/prep/task-1`)).json();
      expect(body.workspace.liveRun).toBe(true);
    });

    it("reports the hub's admission state when the proxy states it", async () => {
      const port = await open(ctx);
      const header = formatHubAdmissionHeader({
        running: 3,
        maxSessions: 4,
        queued: 2,
        availableBytes: 123456,
        pressure: "warn",
        memoryPaused: true,
        held: true,
      });
      const body = await (await fetch(`http://127.0.0.1:${port}/api/hench/prep/task-1`, {
        headers: { [HUB_ADMISSION_HEADER]: header },
      })).json();
      expect(body.admission).toEqual({
        running: 3, max: 4, queued: 2, availableBytes: 123456, pressure: "warn", memoryPaused: true, held: true,
      });
    });

    it("fills the memory fields for a hub that does not send them", async () => {
      const port = await open(ctx);
      const body = await (await fetch(`http://127.0.0.1:${port}/api/hench/prep/task-1`, {
        headers: { [HUB_ADMISSION_HEADER]: formatHubAdmissionHeader({ running: 1, maxSessions: 4, queued: 0 }) },
      })).json();
      expect(body.admission).toEqual({
        running: 1, max: 4, queued: 0, availableBytes: null, pressure: "unknown", memoryPaused: false, held: false,
      });
    });

    it("answers 502 with the stderr tail when the resolve fails", async () => {
      const stderr = `${"noise\n".repeat(400)}Error: --task is not in the PRD`;
      execMock.mockResolvedValue({ stdout: "", stderr, exitCode: 1, error: null, started: true });
      const port = await open(ctx);
      const res = await fetch(`http://127.0.0.1:${port}/api/hench/prep/task-1`);
      expect(res.status).toBe(502);
      const body = await res.json();
      expect(body.error).toContain("code 1");
      expect(body.stderr.endsWith("Error: --task is not in the PRD")).toBe(true);
      expect(body.stderr.length).toBeLessThanOrEqual(1000);
    });

    it("answers 502, not a hung request, when the resolve times out", async () => {
      execMock.mockResolvedValue({ stdout: "", stderr: "still thinking", exitCode: null, error: null, started: true });
      const port = await open(ctx);
      const res = await fetch(`http://127.0.0.1:${port}/api/hench/prep/task-1`);
      expect(res.status).toBe(502);
      const body = await res.json();
      expect(body.error).toContain("Timed out after 15s");
      expect(body.stderr).toBe("still thinking");
    });

    it("answers 502 when the resolve printed something that is not JSON", async () => {
      execMock.mockResolvedValue({ stdout: "hello", stderr: "warn", exitCode: 0, error: null, started: true });
      const port = await open(ctx);
      const res = await fetch(`http://127.0.0.1:${port}/api/hench/prep/task-1`);
      expect(res.status).toBe(502);
      expect((await res.json()).stderr).toBe("warn");
    });
  });

  describe("abuse resistance", () => {
    /** A GET with browser metadata headers; fetch cannot set Sec-Fetch-* itself. */
    function getWith(port: number, path: string, headers: Record<string, string>): Promise<number> {
      return new Promise((resolve, reject) => {
        const req = httpRequest({ host: "127.0.0.1", port, path, headers }, (res) => {
          res.resume();
          res.on("end", () => resolve(res.statusCode ?? 0));
        });
        req.on("error", reject);
        req.end();
      });
    }

    /** A promise and the function that resolves it. */
    function gate(): { promise: Promise<void>; open: () => void } {
      let open!: () => void;
      const promise = new Promise<void>((resolve) => { open = resolve; });
      return { promise, open };
    }

    /**
     * An exec fake that never finishes on its own. `spawned[n]` opens when the
     * n-th spawn starts and `aborted[n]` when its signal fires, so tests wait on
     * the event itself rather than on a clock.
     */
    function hangUntilAborted(count = 1) {
      const spawned = Array.from({ length: count }, gate);
      const aborted = Array.from({ length: count }, gate);
      let n = 0;
      execMock.mockImplementation((_cmd: string, _args: string[], opts: { signal?: AbortSignal }) => {
        const i = n++;
        spawned[i]?.open();
        return new Promise((resolve) => {
          opts.signal?.addEventListener("abort", () => {
            aborted[i]?.open();
            resolve({ stdout: "", stderr: "", exitCode: null, error: new Error("killed"), launched: true });
          });
        });
      });
      return { spawned: spawned.map((g) => g.promise), aborted: aborted.map((g) => g.promise) };
    }

    /**
     * Serve the prep routes, reporting each request's arrival (after the handler
     * has run its synchronous part, so it has joined any shared spawn) and the
     * close of its connection (after the handler's own close listener has run).
     */
    async function openObserved(c: ServerContext) {
      const arrived: Array<ReturnType<typeof gate>> = Array.from({ length: 8 }, gate);
      const closed: Array<ReturnType<typeof gate>> = Array.from({ length: 8 }, gate);
      let n = 0;
      const s = await startRouteTestServer((req, res) => {
        const i = n++;
        const handled = handleHenchPrepRoute(req, res, c);
        arrived[i]!.open();
        res.once("close", () => closed[i]!.open());
        return handled;
      });
      served.push({ ctx: c, server: s.server, port: s.port });
      return { port: s.port, arrived: arrived.map((g) => g.promise), closed: closed.map((g) => g.promise) };
    }

    it.each(["/api/hench/prep/task-1", "/api/hench/ready"])("%s answers 403 to a cross-site request and spawns nothing", async (path) => {
      const port = await open(ctx);
      expect(await getWith(port, path, { "Sec-Fetch-Site": "cross-site" })).toBe(403);
      expect(await getWith(port, path, { "Sec-Fetch-Site": "same-site" })).toBe(403);
      expect(await getWith(port, path, { Origin: "http://evil.example" })).toBe(403);
      expect(execMock).not.toHaveBeenCalled();
    });

    it("still answers same-origin, typed-URL and header-less requests", async () => {
      await writeTasks(ctx, [{ id: "task-1", title: "t", level: "task", status: "pending" }]);
      const port = await open(ctx);
      for (const path of ["/api/hench/prep/task-1", "/api/hench/ready"]) {
        expect(await getWith(port, path, {})).toBe(200);
        expect(await getWith(port, path, { "Sec-Fetch-Site": "same-origin", Origin: `http://127.0.0.1:${port}` })).toBe(200);
        expect(await getWith(port, path, { "Sec-Fetch-Site": "none" })).toBe(200);
      }
    });

    it("coalesces concurrent prep requests for one task into one spawn", async () => {
      let release!: () => void;
      execMock.mockImplementation(() => new Promise((resolve) => {
        release = () => resolve({ stdout: JSON.stringify(RESOLVE_JSON), stderr: "", exitCode: 0, error: null, launched: true });
      }));
      const { port, arrived } = await openObserved(ctx);
      const url = `http://127.0.0.1:${port}/api/hench/prep/task-1`;
      const replies = [fetch(url), fetch(url), fetch(url)];
      await Promise.all(arrived.slice(0, 3));
      release();
      expect((await Promise.all(replies)).map((r) => r.status)).toEqual([200, 200, 200]);
      expect(execMock).toHaveBeenCalledTimes(1);
    });

    it("refuses prep requests for new tasks beyond the in-flight cap", async () => {
      const { spawned } = hangUntilAborted(PREP_MAX_IN_FLIGHT);
      const port = await open(ctx);
      const controllers = Array.from({ length: PREP_MAX_IN_FLIGHT }, () => new AbortController());
      const held = controllers.map((c, i) =>
        fetch(`http://127.0.0.1:${port}/api/hench/prep/t${i}`, { signal: c.signal }).catch(() => null));
      await Promise.all(spawned);
      const over = await fetch(`http://127.0.0.1:${port}/api/hench/prep/one-too-many`);
      expect(over.status).toBe(429);
      expect(execMock).toHaveBeenCalledTimes(PREP_MAX_IN_FLIGHT);
      controllers.forEach((c) => c.abort());
      await Promise.all(held);
    });

    it("kills the resolve child when its only client disconnects", async () => {
      const { spawned, aborted } = hangUntilAborted();
      const port = await open(ctx);
      const controller = new AbortController();
      const reply = fetch(`http://127.0.0.1:${port}/api/hench/prep/task-1`, { signal: controller.signal }).catch(() => null);
      await spawned[0];
      controller.abort();
      await reply;
      await aborted[0];
    });

    it("keeps a shared resolve alive until every waiting client has gone", async () => {
      const { aborted } = hangUntilAborted();
      const { port, arrived, closed } = await openObserved(ctx);
      const url = `http://127.0.0.1:${port}/api/hench/prep/task-1`;
      const first = new AbortController();
      const second = new AbortController();
      const replies = [fetch(url, { signal: first.signal }), fetch(url, { signal: second.signal })].map((p) => p.catch(() => null));
      // Both requests are attached to the one spawn before the first leaves.
      await Promise.all(arrived.slice(0, 2));
      let killed = false;
      void aborted[0]!.then(() => { killed = true; });
      first.abort();
      // Which socket is request 0 is not fixed, so wait for either to close.
      await Promise.race(closed.slice(0, 2));
      await Promise.resolve();
      expect(killed).toBe(false);
      second.abort();
      await Promise.all(replies);
      await aborted[0];
    });

    it("kills the preview child when the client disconnects", async () => {
      const { spawned, aborted } = hangUntilAborted();
      const port = await open(ctx);
      const controller = new AbortController();
      const reply = fetch(`http://127.0.0.1:${port}/api/hench/prep/task-1/preview`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ options: {} }),
        signal: controller.signal,
      }).catch(() => null);
      await spawned[0];
      controller.abort();
      await reply;
      await aborted[0];
    });
  });

  describe("POST /api/hench/prep/:taskId/preview", () => {
    function preview(port: number, body: unknown, taskId = "task-1"): Promise<Response> {
      return fetch(`http://127.0.0.1:${port}/api/hench/prep/${taskId}/preview`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    }

    beforeEach(() => {
      execMock.mockResolvedValue({ stdout: "THE BRIEF", stderr: "", exitCode: 0, error: null, started: true });
    });

    it("returns the dry-run brief for the given options, as flags in the workspace's directory", async () => {
      const port = await open(ctx);
      const res = await preview(port, { options: { model: CLAUDE_MODEL, fresh: true, tokenBudget: 5000 } });
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ brief: "THE BRIEF" });

      const [, args, opts] = execMock.mock.calls[0] as [string, string[], { cwd: string; timeout: number }];
      const work = args.indexOf("work");
      expect(args.slice(work)).toEqual([
        "work", "--task=task-1", "--dry-run",
        `--model=${CLAUDE_MODEL}`, "--token-budget=5000", "--fresh",
        tmpDir,
      ]);
      expect(opts.cwd).toBe(tmpDir);
      expect(opts.timeout).toBe(PREP_PREVIEW_TIMEOUT_MS);
      expect(PREP_PREVIEW_TIMEOUT_MS).toBe(30_000);
    });

    it("accepts a body with no options", async () => {
      const port = await open(ctx);
      expect((await preview(port, {})).status).toBe(200);
      const [, args] = execMock.mock.calls[0] as [string, string[]];
      expect(args.slice(args.indexOf("work"))).toEqual(["work", "--task=task-1", "--dry-run", tmpDir]);
    });

    it("previews a deferred task with --reset-deferred, which a dry run reads as pending without writing", async () => {
      await writeTasks(ctx, [{ id: "task-1", title: "Deferred", level: "task", status: "deferred" }]);
      const port = await open(ctx);
      expect((await preview(port, { options: { fresh: true } })).status).toBe(200);
      const [, args] = execMock.mock.calls[0] as [string, string[]];
      expect(args.slice(args.indexOf("work"))).toEqual([
        "work", "--task=task-1", "--dry-run", "--fresh", "--reset-deferred", tmpDir,
      ]);
    });

    it("hands contextNotes over in a file that is gone when the answer is", async () => {
      let contextPath = "";
      let content = "";
      execMock.mockImplementation(async (_bin: string, args: string[]) => {
        const flag = args.find((a) => a.startsWith("--context-file="))!;
        contextPath = flag.slice("--context-file=".length);
        content = await readFile(contextPath, "utf-8");
        return { stdout: "B", stderr: "", exitCode: 0, error: null, started: true };
      });
      const port = await open(ctx);
      expect((await preview(port, { options: { contextNotes: "Use the helper." } })).status).toBe(200);
      expect(content).toBe("Use the helper.");
      expect(existsSync(contextPath)).toBe(false);
    });

    it.each([
      [{ options: { nope: true } }, "nope"],
      [{ options: { maxTurns: 0 } }, "maxTurns"],
      [{ options: { model: "gpt-5.4" } }, "model"],
      [{ options: ["--fresh"] }, "options"],
    ])("rejects invalid options %j with 400 naming the key, spawning nothing", async (body, key) => {
      const port = await open(ctx);
      const res = await preview(port, body);
      expect(res.status).toBe(400);
      expect((await res.json()).key).toBe(key);
      expect(execMock).not.toHaveBeenCalled();
    });

    it("rejects a body that is not JSON with 400", async () => {
      const port = await open(ctx);
      const res = await fetch(`http://127.0.0.1:${port}/api/hench/prep/task-1/preview`, { method: "POST", body: "{nope" });
      expect(res.status).toBe(400);
      expect(execMock).not.toHaveBeenCalled();
    });

    it("answers 502 with the stderr tail and any stdout when the dry run fails", async () => {
      execMock.mockResolvedValue({ stdout: "Refused: claimed elsewhere", stderr: "boom", exitCode: 1, error: null, started: true });
      const port = await open(ctx);
      const res = await preview(port, { options: {} });
      expect(res.status).toBe(502);
      expect(await res.json()).toMatchObject({ stderr: "boom", brief: "Refused: claimed elsewhere" });
    });

    it("answers 502 when the dry run times out", async () => {
      execMock.mockResolvedValue({ stdout: "", stderr: "", exitCode: null, error: null, started: true });
      const port = await open(ctx);
      const res = await preview(port, { options: {} });
      expect(res.status).toBe(502);
      expect((await res.json()).error).toContain("Timed out after 30s");
    });

    it("answers only POST", async () => {
      const port = await open(ctx);
      const res = await fetch(`http://127.0.0.1:${port}/api/hench/prep/task-1/preview`);
      expect(res.status).toBe(404);
    });
  });

  describe("GET /api/hench/ready", () => {
    function task(id: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
      return { id, title: `Task ${id}`, status: "pending", level: "task", priority: "medium", ...extra };
    }

    async function ready(port: number, query = ""): Promise<{ tasks: Array<Record<string, unknown>>; limit: number; offset: number; total: number; dir: string }> {
      const res = await fetch(`http://127.0.0.1:${port}/api/hench/ready${query}`);
      expect(res.status).toBe(200);
      return res.json();
    }

    it("lists tasks in the order findNextTask picks them, with their row fields", async () => {
      await writeTasks(ctx, [
        {
          id: "epic", title: "The epic", status: "in_progress", level: "epic", children: [
            {
              id: "feat", title: "The feature", status: "in_progress", level: "feature", children: [
                task("low", { priority: "low" }),
                task("crit", { priority: "critical", acceptanceCriteria: ["a", "b"], tags: ["web", "prep"] }),
                task("high", { priority: "high" }),
              ],
            },
          ],
        },
      ]);
      const port = await open(ctx);
      const { tasks, limit, dir } = await ready(port);
      expect(limit).toBe(10);
      expect(dir).toBe(ctx.projectDir);
      expect(tasks.map((t) => t.id)).toEqual(["crit", "high", "low"]);
      expect(tasks[0]).toEqual({
        id: "crit",
        title: "Task crit",
        status: "pending",
        priority: "critical",
        itemType: "task",
        parentChain: ["The epic", "The feature"],
        change: { id: "feat", title: "The feature" },
        criteriaCount: 2,
        tags: ["web", "prep"],
        resume: false,
        liveRun: false,
        assignee: null,
        tier: null,
        saved: false,
      });
      expect(tasks[1]).toMatchObject({ criteriaCount: 0, tags: [] });
    });

    it("carries the start of each description, collapsed and cut short, for the card under the title", async () => {
      await writeTasks(ctx, [
        task("short", { priority: "critical", description: "Two tests\n\n  fail   on CI." }),
        task("long", { priority: "high", description: "word ".repeat(100) }),
        task("none", { priority: "medium" }),
      ]);
      const port = await open(ctx);
      const { tasks } = await ready(port);
      const byId = Object.fromEntries(tasks.map((t) => [t.id, t]));

      expect(byId["short"]!.description).toBe("Two tests fail on CI.");
      const long = byId["long"]!.description as string;
      expect(long.length).toBeLessThanOrEqual(READY_DESCRIPTION_MAX);
      expect(long.endsWith("…")).toBe(true);
      expect(byId["none"]).not.toHaveProperty("description");
    });

    it("names who each row is assigned to, inheriting the nearest assigned ancestor, and its saved tier", async () => {
      // Work's Up next says who a task is for and what a run of it takes.
      await writeTasks(ctx, [
        {
          id: "feat", title: "The feature", status: "in_progress", level: "feature", assignee: "Ann <ann@x.io>", children: [
            task("own", { priority: "critical", assignee: "Bo <bo@x.io>", run: { tier: "heavy" } }),
            task("inherits", { priority: "high" }),
          ],
        },
      ]);
      const port = await open(ctx);
      const { tasks } = await ready(port);
      const byId = Object.fromEntries(tasks.map((t) => [t.id, t]));
      expect(byId["own"]).toMatchObject({ assignee: "Bo <bo@x.io>", tier: "heavy" });
      expect(byId["inherits"]).toMatchObject({ assignee: "Ann <ann@x.io>", tier: null });
    });

    it("marks the rows whose task carries its own run settings", async () => {
      // The list shows a dot beside a task that will not run on the project
      // defaults, so the reader can tell before opening the modal.
      await writeTasks(ctx, [
        task("plain", { priority: "high" }),
        task("saved", { priority: "critical", run: { tier: "heavy" } }),
        task("empty", { priority: "medium", run: {} }),
      ]);
      const port = await open(ctx);
      const { tasks } = await ready(port);

      expect(tasks.map((t) => [t.id, t.saved])).toEqual([
        ["saved", true],
        ["plain", false],
        // An empty block is the same as no block, here as everywhere else.
        ["empty", false],
      ]);
    });

    it("returns the order of repeated findNextTask picks, with dependencies and mixed priorities", async () => {
      const priorities = ["low", "medium", "high", "critical"];
      const items = [
        task("base", { priority: "low" }),
        task("needs-base", { priority: "critical", blockedBy: ["base"] }),
        task("started", { priority: "low", status: "in_progress" }),
        ...Array.from({ length: 12 }, (_, i) =>
          task(`m${String(i).padStart(2, "0")}`, { priority: priorities[i % 4], ...(i % 5 === 0 ? { blockedBy: ["base"] } : {}) })),
      ];
      await writeTasks(ctx, items);
      const expected: string[] = [];
      const completed = collectCompletedIds(items as never);
      const excludeIds = new Set<string>();
      for (;;) {
        const entry = findNextTask(items as never, completed, { excludeIds });
        if (!entry) break;
        excludeIds.add(entry.item.id);
        expected.push(entry.item.id);
      }
      expect(expected.length).toBeGreaterThan(5);
      const port = await open(ctx);
      expect((await ready(port, "?limit=50")).tasks.map((t) => t.id)).toEqual(expected.slice(0, 50));
    });

    it("orders a 2,000-item tree in one selection pass", async () => {
      const features = Array.from({ length: 40 }, (_, f) => ({
        id: `f${f}`, title: `Feature ${f}`, status: "pending", level: "feature", priority: "medium",
        children: Array.from({ length: 49 }, (_, t) =>
          task(`f${f}-t${t}`, {
            priority: ["low", "medium", "high", "critical"][(f + t) % 4],
            ...(t > 0 && t % 3 === 0 ? { blockedBy: [`f${f}-t${t - 1}`] } : {}),
          })),
      }));
      await writeTasks(ctx, features);
      const port = await open(ctx);
      vi.mocked(findNextTask).mockClear();
      vi.mocked(findActionableTasks).mockClear();
      const { tasks } = await ready(port, "?limit=50");
      expect(tasks).toHaveLength(50);
      // The per-row loop rebuilt the comparator on every call (~5 s on 1,800
      // items); counting calls pins the regression without a clock.
      expect(findActionableTasks).toHaveBeenCalledTimes(1);
      expect(findNextTask).not.toHaveBeenCalled();
    });

    it("pages through every actionable task, low priority included, and reports the total", async () => {
      await writeTasks(ctx, Array.from({ length: 120 }, (_, i) => task(`t${String(i).padStart(3, "0")}`, { priority: i % 2 ? "low" : "high" })));
      const port = await open(ctx);
      const ids: unknown[] = [];
      let total = 0;
      for (let offset = 0; offset < 120; offset += 50) {
        const page = await ready(port, `?limit=50&offset=${offset}`);
        total = page.total;
        ids.push(...page.tasks.map((t) => t.id));
      }
      expect(total).toBe(120);
      expect(new Set(ids).size).toBe(120);
      expect((await ready(port, "?offset=-3&limit=2")).tasks).toHaveLength(2);
      expect((await ready(port, "?offset=500")).tasks).toEqual([]);
    });

    it("?all=1 returns every actionable task from one selection and one runs scan", async () => {
      await writeTasks(ctx, Array.from({ length: 3000 }, (_, i) => task(`t${String(i).padStart(4, "0")}`, { priority: i % 2 ? "low" : "high" })));
      const port = await open(ctx);
      vi.mocked(findActionableTasks).mockClear();
      vi.mocked(loadStuckTaskIds).mockClear();
      const { tasks, total } = await ready(port, "?all=1");
      expect(tasks).toHaveLength(3000);
      expect(total).toBe(3000);
      expect(new Set(tasks.map((t) => t.id)).size).toBe(3000);
      expect(findActionableTasks).toHaveBeenCalledTimes(1);
      expect(loadStuckTaskIds).toHaveBeenCalledTimes(1);
    });

    it("on a v2 tree lists with rex's v2 selector: no Inbox change, a task-less change as one unit, a change's tasks", async () => {
      await mkdir(join(ctx.rexDir, "product"), { recursive: true });
      const change = (id: string, extra: Record<string, unknown> = {}) =>
        ({ id, title: `Change ${id}`, type: "change", status: "pending", priority: "medium", ...extra });
      const subtask = (id: string, extra: Record<string, unknown> = {}) =>
        ({ id, title: `Task ${id}`, type: "task", status: "pending", ...extra });
      await writeFile(join(ctx.rexDir, ".cache", "prd.json"), JSON.stringify({
        schema: "rex/v1",
        title: "v2",
        product: [{ id: "cap", type: "capability", title: "Cap", status: "pending" }],
        items: [
          change("inbox", { needsPlacement: true }),
          change("bare", { priority: "low" }),
          change("split", { children: [subtask("s1", { priority: "low" }), subtask("s2", { priority: "high" })] }),
        ],
      }));
      const port = await open(ctx);
      const { tasks, total } = await ready(port, "?limit=50");
      expect(tasks.map((t) => t.id).sort()).toEqual(["bare", "s1", "s2"]);
      expect(total).toBe(3);
      const byId = Object.fromEntries(tasks.map((t) => [t.id as string, t]));
      expect(byId["s1"]!.change).toEqual({ id: "split", title: "Change split" });
      expect(byId["bare"]!.change).toEqual({ id: "bare", title: "Change bare" });
    });

    it.each(["v1", "v2"])("keeps summaries and change identities across pages and all=1 on %s", async (layout) => {
      const children = Array.from({ length: 120 }, (_, i) => task(`t${String(i).padStart(3, "0")}`, {
        ...(layout === "v2" ? { type: "task" } : {}),
        summary: `Readable work ${i}`,
        priority: i % 2 ? "low" : "high",
        acceptanceCriteria: ["Done"],
        tags: ["web"],
        ...(i === 119 ? { run: { tier: "heavy" } } : {}),
      }));
      const parents = [0, 1].map((i) => ({
        id: `c${i}`, title: "Same change title", status: "pending", priority: "medium",
        ...(layout === "v2" ? { type: "change" } : { level: "feature" }),
        children: children.slice(i * 60, (i + 1) * 60),
      }));
      if (layout === "v2") {
        await mkdir(join(ctx.rexDir, "product"), { recursive: true });
        await writeFile(join(ctx.rexDir, ".cache", "prd.json"), JSON.stringify({
          schema: "rex/v1", title: "v2", product: [], items: parents,
        }));
      } else {
        await writeTasks(ctx, parents);
      }
      const port = await open(ctx);
      const first = await ready(port, "?limit=50&offset=0");
      const second = await ready(port, "?limit=50&offset=50");
      const last = await ready(port, "?limit=50&offset=100");
      // all=1 overrides both paging parameters and retains the same selector order and fields.
      const all = await ready(port, "?all=1&limit=1&offset=119");
      expect(all).toMatchObject({ total: 120, limit: 120, offset: 0, dir: ctx.projectDir });
      expect(first).toMatchObject({ total: 120, limit: 50, offset: 0 });
      expect(second).toMatchObject({ total: 120, limit: 50, offset: 50 });
      expect(last).toMatchObject({ total: 120, limit: 50, offset: 100 });
      expect(all.tasks).toEqual([...first.tasks, ...second.tasks, ...last.tasks]);
      expect(new Set(all.tasks.map((t) => t.id)).size).toBe(120);
      const byId = Object.fromEntries(all.tasks.map((t) => [t.id as string, t]));
      expect(byId.t000).toMatchObject({
        title: "Task t000", summary: "Readable work 0", itemType: "task",
        change: { id: "c0", title: "Same change title" }, saved: false,
      });
      expect(byId.t119).toMatchObject({
        title: "Task t119", summary: "Readable work 119", priority: "low", itemType: "task",
        change: { id: "c1", title: "Same change title" }, criteriaCount: 1, tags: ["web"], saved: true,
      });
    });

    it("honours ?limit=N, defaults to 10 and clamps to 1..50", async () => {
      await writeTasks(ctx, Array.from({ length: 60 }, (_, i) => task(`t${String(i).padStart(2, "0")}`)));
      const port = await open(ctx);
      expect((await ready(port)).tasks).toHaveLength(10);
      expect((await ready(port, "?limit=3")).tasks).toHaveLength(3);
      expect((await ready(port, "?limit=500")).tasks).toHaveLength(50);
      expect((await ready(port, "?limit=0")).tasks).toHaveLength(1);
      expect((await ready(port, "?limit=abc")).tasks).toHaveLength(10);
    });

    it("reads the whole limit value: 1e9 is the maximum, partial or fractional values the default, negatives 1", async () => {
      await writeTasks(ctx, Array.from({ length: 60 }, (_, i) => task(`t${String(i).padStart(2, "0")}`)));
      const port = await open(ctx);
      expect((await ready(port, "?limit=1e9")).tasks).toHaveLength(50);
      expect((await ready(port, "?limit=10abc")).tasks).toHaveLength(10);
      expect((await ready(port, "?limit=3abc")).tasks).toHaveLength(10);
      expect((await ready(port, "?limit=2.5")).tasks).toHaveLength(10);
      expect((await ready(port, "?limit=")).tasks).toHaveLength(10);
      expect((await ready(port, "?limit=Infinity")).tasks).toHaveLength(10);
      expect((await ready(port, "?limit=-5")).tasks).toHaveLength(1);
      expect((await ready(port, "?limit=-1e9")).tasks).toHaveLength(1);
    });

    describe("stuck tasks", () => {
      async function writeRun(id: string, taskId: string, status: string): Promise<void> {
        const dir = join(tmpDir, ".hench", "runs");
        await mkdir(dir, { recursive: true });
        await writeFile(join(dir, `${id}.json`), JSON.stringify({ id, taskId, status, startedAt: "2026-10-01T00:00:00Z" }));
      }

      // Equal priorities throughout: only the dependency chain and the stuck set decide the order.
      const chain = (): Array<Record<string, unknown>> => [
        task("a-stuck"),
        task("b-after-stuck", { blockedBy: ["a-stuck"] }),
        task("c-after-b", { blockedBy: ["b-after-stuck"] }),
        task("d-free"),
      ];

      it("omits a stuck task and offers its dependents, as --auto does", async () => {
        await writeTasks(ctx, chain());
        await writeRun("2026-10-01-1", "a-stuck", "failed");
        await writeRun("2026-10-01-2", "a-stuck", "timeout");
        await writeRun("2026-10-01-3", "a-stuck", "budget_exceeded");
        const port = await open(ctx);
        const ids = (await ready(port)).tasks.map((t) => t.id);
        expect(ids).not.toContain("a-stuck");
        expect(ids).toContain("b-after-stuck");
        expect(ids).not.toContain("c-after-b");
        // Pinned to the selection --auto runs: stuck ids are excluded and count as completed.
        const items = chain();
        const stuck = new Set(["a-stuck"]);
        const expected = findActionableTasks(items as never, new Set([...collectCompletedIds(items as never), ...stuck]), 10, { excludeIds: stuck }).map((e) => e.item.id);
        expect(ids).toEqual(expected);
      });

      it("lists the task once failures are below maxFailedAttempts, or a success intervenes", async () => {
        await writeTasks(ctx, chain());
        await writeRun("2026-10-01-1", "a-stuck", "failed");
        await writeRun("2026-10-01-2", "a-stuck", "failed");
        const port = await open(ctx);
        expect((await ready(port)).tasks.map((t) => t.id)).toContain("a-stuck");
        await writeRun("2026-10-01-3", "a-stuck", "completed");
        await writeRun("2026-10-01-4", "a-stuck", "failed");
        expect((await ready(port)).tasks.map((t) => t.id)).toContain("a-stuck");
      });

      it("honours maxFailedAttempts from the hench config", async () => {
        await writeTasks(ctx, chain());
        await mkdir(join(tmpDir, ".hench"), { recursive: true });
        await writeFile(join(tmpDir, ".hench", "config.json"), JSON.stringify({ maxFailedAttempts: 1 }));
        await writeRun("2026-10-01-1", "a-stuck", "failed");
        const port = await open(ctx);
        expect((await ready(port)).tasks.map((t) => t.id)).not.toContain("a-stuck");
      });
    });

    it("never lists a blocked task or one another worktree holds", async () => {
      git(tmpDir, "init", "--quiet");
      const holder: ChildProcess = spawn(process.execPath, ["-e", "setTimeout(() => {}, 30000)"], { stdio: "ignore" });
      try {
        await mkdir(join(tmpDir, ".git", "ndx"), { recursive: true });
        await writeFile(join(tmpDir, ".git", "ndx", "claims.json"), JSON.stringify({
          version: 1,
          claims: {
            held: {
              taskId: "held",
              worktreeRoot: "/somewhere/else/feature-x",
              pid: holder.pid,
              host: "test",
              claimedAt: new Date().toISOString(),
              expiresAt: new Date(Date.now() + 60_000).toISOString(),
            },
          },
        }));
        await writeTasks(ctx, [
          task("held", { priority: "critical" }),
          task("blocked", { priority: "critical", status: "blocked" }),
          task("free", { priority: "low" }),
        ]);
        const port = await open(ctx);
        expect((await ready(port)).tasks.map((t) => t.id)).toEqual(["free"]);
      } finally {
        holder.kill();
      }
    });

    it("marks an in-progress task with no live run as resume, and one with a live run as liveRun", async () => {
      await writeTasks(ctx, [
        task("stopped", { status: "in_progress", priority: "critical" }),
        task("running", { status: "in_progress", priority: "high" }),
        task("fresh", { priority: "low" }),
      ]);
      await writeFile(join(tmpDir, ".hench", "runs", "run-dead.json"), JSON.stringify({
        id: "run-dead", taskId: "stopped", status: "running",
        startedAt: new Date(Date.now() - 60_000).toISOString(), pid: 2 ** 22 + 4243,
      }));
      await writeFile(join(tmpDir, ".hench", "runs", "run-live.json"), JSON.stringify({
        id: "run-live", taskId: "running", status: "running",
        startedAt: new Date().toISOString(), lastActivityAt: new Date().toISOString(), pid: process.pid,
      }));
      const port = await open(ctx);
      const rows = Object.fromEntries((await ready(port)).tasks.map((t) => [t.id as string, t]));
      expect(rows["stopped"]).toMatchObject({ resume: true, liveRun: false });
      expect(rows["running"]).toMatchObject({ resume: false, liveRun: true });
      expect(rows["fresh"]).toMatchObject({ resume: false, liveRun: false });
    });

    it("answers 404 without a PRD", async () => {
      await rm(join(ctx.rexDir, ".cache"), { ...RM_RETRY, recursive: true, force: true });
      const port = await open(ctx);
      const res = await fetch(`http://127.0.0.1:${port}/api/hench/ready`);
      expect(res.status).toBe(404);
    });

    it("lists the addressed workspace's tasks", async () => {
      const otherDir = realpathSync.native(await mkdtemp(join(tmpdir(), "hench-prep-other-")));
      try {
        const other = await seedWorkspace(otherDir);
        await writeTasks(ctx, [task("anchor-task")]);
        await writeTasks(other, [task("other-task")]);
        const anchorPort = await open(ctx);
        const otherPort = await open({ ...other, workspace: "other" });
        expect((await ready(anchorPort)).tasks.map((t) => t.id)).toEqual(["anchor-task"]);
        expect((await ready(otherPort)).tasks.map((t) => t.id)).toEqual(["other-task"]);
      } finally {
        await removeTempDir(otherDir);
      }
    });
  });
});
