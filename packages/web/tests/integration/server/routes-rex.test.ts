import { execFileSync } from "node:child_process";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtemp, writeFile, mkdir, unlink } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createServer, type Server } from "node:http";
import type { ServerContext } from "../../../src/server/types.js";
import { handleRexRoute } from "../../../src/server/routes-rex/index.js";
import { parseDocument, serializeDocument, resolveStore, findNextTask, collectCompletedIds, setShortTitleCompleterFactory, whenShortTitlesSettle } from "@n-dx/rex";
import { closeRouteTestServer } from "../../helpers/server-route-test-support.js";
import { removeTempDir } from "../../../../../tests/temp-dir.mjs";

function readPRDFromMd(rexDir: string) {
  const raw = readFileSync(join(rexDir, "prd.md"), "utf-8");
  const result = parseDocument(raw);
  if (!result.ok) throw result.error;
  return result.data;
}

/**
 * Read the PRD as the store sees it post-mutation. Route handlers write via
 * the PRDStore, which persists to the folder-tree backend (`.rex/prd_tree/`)
 * even when the fixture started from a legacy `prd.md` file — the tree is
 * the sole writable PRD surface, so verifying a write means reading it back
 * through the store rather than re-parsing the (now-stale) prd.md.
 */
async function readPRDFromStore(rexDir: string) {
  const store = await resolveStore(rexDir);
  return store.loadDocument();
}

/** Minimal PRD document fixture. */
function makePRD() {
  return {
    schema: "rex/v1",
    title: "Test Project",
    items: [
      {
        id: "epic-1",
        title: "Epic One",
        status: "pending",
        level: "epic",
        priority: "high",
        children: [
          {
            id: "task-1",
            title: "First Task",
            status: "in_progress",
            level: "task",
            priority: "high",
          },
          {
            id: "task-2",
            title: "Second Task",
            status: "pending",
            level: "task",
            priority: "medium",
          },
          {
            id: "task-3",
            title: "Completed Task",
            status: "completed",
            level: "task",
            priority: "low",
            completedAt: "2026-01-01T00:00:00.000Z",
          },
        ],
      },
    ],
  };
}

/** Start a test server that only runs Rex routes. */
function startTestServer(ctx: ServerContext): Promise<{ server: Server; port: number }> {
  return new Promise((resolve) => {
    const server = createServer(async (req, res) => {
      res.setHeader("Access-Control-Allow-Origin", "*");
      const result = handleRexRoute(req, res, ctx);
      if (result instanceof Promise) {
        if (await result) return;
      } else if (result) {
        return;
      }
      res.writeHead(404);
      res.end("Not found");
    });
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      resolve({ server, port });
    });
  });
}

describe("Rex API routes", () => {
  let tmpDir: string;
  let svDir: string;
  let rexDir: string;
  let ctx: ServerContext;
  let server: Server;
  let port: number;

  beforeEach(async () => {
    tmpDir = await mkdtemp(join(tmpdir(), "rex-api-"));
    svDir = join(tmpDir, ".sourcevision");
    rexDir = join(tmpDir, ".rex");
    await mkdir(svDir, { recursive: true });
    await mkdir(rexDir, { recursive: true });
    await writeFile(join(rexDir, "prd.md"), serializeDocument(makePRD() as never));

    ctx = { projectDir: tmpDir, svDir, rexDir, dev: false };
    const started = await startTestServer(ctx);
    server = started.server;
    port = started.port;
  });

  afterEach(async () => {
    await closeRouteTestServer(server);
    await removeTempDir(tmpDir);
  });

  it("refuses bulk prune and reshape accepts on a feature branch while previews remain readable", async () => {
    execFileSync("git", ["init", "--initial-branch=main"], { cwd: tmpDir });
    execFileSync("git", ["commit", "--allow-empty", "-m", "init"], { cwd: tmpDir });
    execFileSync("git", ["checkout", "-b", "feature/bulk-guard"], { cwd: tmpDir });
    for (const route of ["prune", "reorganize/apply"]) {
      const res = await fetch(`http://127.0.0.1:${port}/api/rex/${route}`, { method: "POST", body: "{}" });
      expect(res.status).toBe(409);
      const { error } = await res.json();
      expect(error).toContain("feature/bulk-guard");
      // No dashboard opt-in exists, so the refusal says so rather than
      // pointing at a flag the dashboard cannot pass.
      expect(error).toContain("The dashboard cannot override this");
    }
    for (const route of ["prune/preview", "reorganize?mode=fast"]) {
      const res = await fetch(`http://127.0.0.1:${port}/api/rex/${route}`);
      expect(res.status).toBe(200);
    }
    expect((await readPRDFromStore(rexDir)).items).toHaveLength(1);
  });

  it("GET /api/rex/prd returns full PRD document", async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/rex/prd`);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.schema).toBe("rex/v1");
    expect(data.title).toBe("Test Project");
    expect(data.items).toHaveLength(1);
    expect(data.items[0].id).toBe("epic-1");
  });

  it("GET /api/rex/stats returns tree stats", async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/rex/stats`);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.title).toBe("Test Project");
    expect(data.stats.total).toBe(3);
    expect(data.stats.completed).toBe(1);
    expect(data.stats.inProgress).toBe(1);
    expect(data.stats.pending).toBe(1);
    expect(data.percentComplete).toBe(33);
  });

  it("GET /api/rex/next returns next actionable task", async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/rex/next`);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.task).not.toBeNull();
    // in_progress tasks come first
    expect(data.task.id).toBe("task-1");
    expect(data.task.status).toBe("in_progress");
  });

  it("GET /api/rex/items/:id returns single item", async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/rex/items/task-2`);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.id).toBe("task-2");
    expect(data.title).toBe("Second Task");
    expect(data.status).toBe("pending");
  });

  it("GET /api/rex/items/:id returns 404 for unknown item", async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/rex/items/nonexistent`);
    expect(res.status).toBe(404);
    const data = await res.json();
    expect(data.error).toContain("not found");
  });

  it("PATCH /api/rex/items/:id updates item status", async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/rex/items/task-2`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "in_progress" }),
    });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.ok).toBe(true);

    // Verify the change was persisted. PATCH writes go through the PRDStore
    // (folder tree), not legacy prd.md, so read back through the API.
    const after = await fetch(`http://localhost:${port}/api/rex/items/task-2`);
    const task2 = await after.json();
    expect(task2.status).toBe("in_progress");
    expect(task2.startedAt).toBeDefined();
  });

  it("PATCH /api/rex/items/:id sets a summary, and an empty one removes it", async () => {
    const patch = (summary: string) => fetch(`http://127.0.0.1:${port}/api/rex/items/task-2`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ summary }),
    });
    const read = async () => (await (await fetch(`http://127.0.0.1:${port}/api/rex/items/task-2`)).json()) as Record<string, unknown>;

    expect((await patch("Shoppers check out faster.")).status).toBe(200);
    expect((await read()).summary).toBe("Shoppers check out faster.");

    expect((await patch("   ")).status).toBe(200);
    expect("summary" in (await read())).toBe(false);
  });

  describe("generated short titles on a v1 tree", () => {
    const LONG = "Add the Apple Pay button to the Safari checkout page for returning shoppers on mobile";
    const send = (method: string, path: string, body: unknown) => fetch(`http://127.0.0.1:${port}/api/rex/${path}`, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const stored = async (id: string) => (await resolveStore(rexDir)).getItem(id);
    let complete: ReturnType<typeof vi.fn>;

    beforeEach(() => {
      complete = vi.fn(async () => "Apple Pay on Safari");
      setShortTitleCompleterFactory((async () => complete) as never);
    });
    afterEach(async () => {
      await whenShortTitlesSettle();
      setShortTitleCompleterFactory(undefined);
    });

    it("POST /items names a long title after answering, and makes no call for a short one", async () => {
      const long = await send("POST", "items", { title: LONG, type: "epic" });
      expect(long.status).toBe(201);
      const { id } = await long.json();
      await vi.waitFor(async () => expect((await stored(id))?.shortTitle).toBe("Apple Pay on Safari"));
      expect(complete).toHaveBeenCalledTimes(1);

      expect((await send("POST", "items", { title: "Gift cards", type: "epic" })).status).toBe(201);
      await whenShortTitlesSettle();
      expect(complete).toHaveBeenCalledTimes(1);
    });

    it("PATCH with a new title drops the stored short title and writes another; one sent with it wins", async () => {
      await send("PATCH", "items/task-2", { shortTitle: "Old name" });
      await send("PATCH", "items/task-2", { title: LONG });
      await vi.waitFor(async () => expect(await stored("task-2")).toMatchObject({ title: LONG, shortTitle: "Apple Pay on Safari" }));

      await send("PATCH", "items/task-2", { title: `${LONG} too`, shortTitle: "Wallets" });
      await whenShortTitlesSettle();
      expect((await stored("task-2"))?.shortTitle).toBe("Wallets");
      expect(complete).toHaveBeenCalledTimes(1);
    });
  });

  describe("PATCH /api/rex/items/:id prioritized", () => {
    const patch = (id: string, body: unknown, path = `items/${id}`) => fetch(`http://127.0.0.1:${port}/api/rex/${path}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const read = async (id: string) => (await (await fetch(`http://127.0.0.1:${port}/api/rex/items/${id}`)).json()) as Record<string, unknown>;

    it("sets it on an epic, and false removes it", async () => {
      expect((await patch("epic-1", { prioritized: true })).status).toBe(200);
      expect((await read("epic-1")).prioritized).toBe(true);
      expect((await patch("epic-1", { prioritized: false })).status).toBe(200);
      expect("prioritized" in (await read("epic-1"))).toBe(false);
    });

    it("refuses a task, a non-boolean, and the bulk route, writing nothing", async () => {
      const onTask = await patch("task-2", { prioritized: true });
      expect(onTask.status).toBe(400);
      expect((await onTask.json()).error).toMatch(/Only a change/);
      expect("prioritized" in (await read("task-2"))).toBe(false);
      expect((await patch("epic-1", { prioritized: "yes" })).status).toBe(400);
      expect((await patch("", { ids: ["epic-1"], updates: { prioritized: true } }, "items/bulk")).status).toBe(400);
      expect("prioritized" in (await read("epic-1"))).toBe(false);
    });
  });

  it("PATCH /api/rex/items/:id sets completedAt for completed status", async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/rex/items/task-1`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "completed" }),
    });
    expect(res.status).toBe(200);

    // PATCH writes go through the PRDStore (folder tree); read back via the API.
    const after = await fetch(`http://localhost:${port}/api/rex/items/task-1`);
    const task1 = await after.json();
    expect(task1.status).toBe("completed");
    expect(task1.completedAt).toBeDefined();
  });

  /**
   * Closing a parent's last open task completes the parent, as `rex update`
   * and MCP `update_task_status` do. Without it the epic stayed pending with
   * every child done, selection picked the empty epic as the next task, and
   * `ndx loop` handed a run nothing to do.
   */
  describe("closing the last open task completes its ancestors", () => {
    const patch = (id: string, body: unknown) =>
      fetch(`http://127.0.0.1:${port}/api/rex/items/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });

    it("persists the epic's completion, read back from the store", async () => {
      expect((await patch("task-1", { status: "completed" })).status).toBe(200);
      expect((await readPRDFromStore(rexDir)).items[0]!.status).toBe("pending");

      const res = await patch("task-2", { status: "completed" });
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ ok: true, autoCompleted: [{ id: "epic-1", level: "epic" }] });

      // A fresh store, not the response or the in-process cache.
      const epic = (await readPRDFromStore(rexDir)).items[0]!;
      expect(epic.status).toBe("completed");
      expect(epic.completedAt).toBeDefined();

      // What `ndx loop` selects next: nothing, rather than the emptied epic.
      const doc = await readPRDFromStore(rexDir);
      expect(findNextTask(doc.items, collectCompletedIds(doc.items))).toBeNull();
    });

    it("does not complete a parent that still has open work", async () => {
      const res = await patch("task-1", { status: "completed" });
      expect(await res.json()).toEqual({ ok: true });
      expect((await readPRDFromStore(rexDir)).items[0]!.status).toBe("pending");
    });

    it("does the same for the bulk route", async () => {
      const res = await fetch(`http://127.0.0.1:${port}/api/rex/items/bulk`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: ["task-1", "task-2"], updates: { status: "completed" } }),
      });
      expect(res.status).toBe(200);
      expect((await readPRDFromStore(rexDir)).items[0]!.status).toBe("completed");
    });
  });

  it("PATCH /api/rex/items/:id returns 404 for unknown item", async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/rex/items/nonexistent`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "completed" }),
    });
    expect(res.status).toBe(404);
  });

  describe("PATCH /api/rex/items/:id allow-list", () => {
    const patch = (id: string, body: unknown) =>
      fetch(`http://127.0.0.1:${port}/api/rex/items/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    const read = async (id: string) =>
      (await fetch(`http://localhost:${port}/api/rex/items/${id}`)).json();

    it.each([
      ["run", { run: { model: "m" } }],
      ["id", { id: "other" }],
      ["level", { level: "epic" }],
      ["blockedBy", { blockedBy: ["task-1"] }],
    ])("rejects %s with a 400 naming the key, writing nothing", async (key, body) => {
      const res = await patch("task-2", { title: "Should not land", ...body });
      expect(res.status).toBe(400);
      expect((await res.json()).error).toContain(`"${key}"`);
      expect((await read("task-2")).title).not.toBe("Should not land");
    });

    it.each([
      ["status", { status: "bogus" }],
      ["priority", { priority: "urgent" }],
      ["tags", { tags: "a,b" }],
      ["acceptanceCriteria", { acceptanceCriteria: [1] }],
      ["title", { title: "  " }],
      ["description", { description: 5 }],
      ["requirements", { requirements: {} }],
    ])("rejects an invalid %s", async (_key, body) => {
      expect((await patch("task-2", body)).status).toBe(400);
    });

    it("rejects a non-object body", async () => {
      expect((await patch("task-2", ["status"])).status).toBe(400);
    });

    it("accepts each allowed key", async () => {
      const requirement = {
        id: "req-1", title: "Must be fast", category: "performance", validationType: "metric",
        acceptanceCriteria: ["p95 under 200ms"],
      };
      const res = await patch("task-2", {
        status: "failing",
        failureReason: "broke",
        priority: "critical",
        tags: ["x", "y"],
        title: "Renamed",
        description: "New description",
        acceptanceCriteria: ["one", "two"],
        requirements: [requirement],
      });
      expect(res.status).toBe(200);
      const item = await read("task-2");
      expect(item).toMatchObject({
        status: "failing",
        failureReason: "broke",
        priority: "critical",
        tags: ["x", "y"],
        title: "Renamed",
        description: "New description",
        acceptanceCriteria: ["one", "two"],
      });
      expect(item.requirements).toHaveLength(1);
    });
  });

  it("GET /api/rex/log returns empty entries when no log exists", async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/rex/log`);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.entries).toEqual([]);
  });

  it("GET /api/rex/log returns log entries with limit", async () => {
    const entries = [
      JSON.stringify({ timestamp: "2026-01-01T00:00:00Z", event: "task_started", itemId: "task-1" }),
      JSON.stringify({ timestamp: "2026-01-02T00:00:00Z", event: "task_completed", itemId: "task-1" }),
      JSON.stringify({ timestamp: "2026-01-03T00:00:00Z", event: "task_started", itemId: "task-2" }),
    ];
    await writeFile(join(rexDir, "execution-log.jsonl"), entries.join("\n") + "\n");

    const allRes = await fetch(`http://127.0.0.1:${port}/api/rex/log`);
    const allData = await allRes.json();
    expect(allData.entries).toHaveLength(3);

    const limitRes = await fetch(`http://127.0.0.1:${port}/api/rex/log?limit=2`);
    const limitData = await limitRes.json();
    expect(limitData.entries).toHaveLength(2);
    // Should return the last 2
    expect(limitData.entries[0].event).toBe("task_completed");
    expect(limitData.entries[1].event).toBe("task_started");
  });

  it("GET /api/rex/log passes an entry's decision fields through untouched", async () => {
    const decided = {
      timestamp: "2026-01-04T00:00:00Z",
      event: "change_placed",
      itemId: "task-3",
      detail: "touches A1.1 (via Sidecar)",
      decidedBy: "sidecar:s1",
      approvedBy: "Ada <ada@example.com>",
      reasons: ["The change retries a declined card."],
    };
    await writeFile(join(rexDir, "execution-log.jsonl"), JSON.stringify({ timestamp: "2026-01-01T00:00:00Z", event: "task_started" }) + "\n" + JSON.stringify(decided) + "\n");

    const res = await fetch(`http://127.0.0.1:${port}/api/rex/log`);
    expect(res.status).toBe(200);
    expect((await res.json()).entries).toEqual([expect.objectContaining({ event: "task_started" }), decided]);
  });

  it("returns 404 when no PRD exists", async () => {
    // Remove prd.json
    const { unlink } = await import("node:fs/promises");
    await unlink(join(rexDir, "prd.md"));

    const prdRes = await fetch(`http://127.0.0.1:${port}/api/rex/prd`);
    expect(prdRes.status).toBe(404);

    const statsRes = await fetch(`http://127.0.0.1:${port}/api/rex/stats`);
    expect(statsRes.status).toBe(404);

    const nextRes = await fetch(`http://127.0.0.1:${port}/api/rex/next`);
    expect(nextRes.status).toBe(404);
  });

  it("does not handle non-Rex API paths", async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/other`);
    expect(res.status).toBe(404);
    const text = await res.text();
    expect(text).toBe("Not found");
  });

  // ── Merge endpoint tests ────────────────────────────────────────────

  describe("POST /api/rex/items/merge", () => {
    it("returns 400 with fewer than 2 source IDs", async () => {
      const res = await fetch(`http://127.0.0.1:${port}/api/rex/items/merge`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sourceIds: ["task-1"], targetId: "task-1" }),
      });
      expect(res.status).toBe(400);
    });

    it("returns 400 when target is not in source IDs", async () => {
      const res = await fetch(`http://127.0.0.1:${port}/api/rex/items/merge`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sourceIds: ["task-1", "task-2"], targetId: "task-3" }),
      });
      expect(res.status).toBe(400);
    });

    it("returns 400 when items are not siblings", async () => {
      // task-1 is under epic-1, we'd need another task at root level
      // to trigger the siblings error. Instead, use non-existent items.
      const res = await fetch(`http://127.0.0.1:${port}/api/rex/items/merge`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sourceIds: ["task-1", "nonexistent"], targetId: "task-1" }),
      });
      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toContain("not found");
    });

    it("preview mode returns preview without modifying data", async () => {
      const res = await fetch(`http://127.0.0.1:${port}/api/rex/items/merge`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sourceIds: ["task-1", "task-2"],
          targetId: "task-1",
          preview: true,
        }),
      });
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.ok).toBe(true);
      expect(data.preview).toBeDefined();
      expect(data.preview.target.id).toBe("task-1");
      expect(data.preview.absorbed).toHaveLength(1);
      expect(data.preview.absorbed[0].id).toBe("task-2");

      // Verify data was NOT modified
      const prd = readPRDFromMd(rexDir);
      const taskIds = prd.items[0]!.children!.map((t: { id: string }) => t.id);
      expect(taskIds).toContain("task-1");
      expect(taskIds).toContain("task-2");
    });

    it("merges two tasks and removes absorbed item", async () => {
      const res = await fetch(`http://127.0.0.1:${port}/api/rex/items/merge`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sourceIds: ["task-1", "task-2"],
          targetId: "task-1",
        }),
      });
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.ok).toBe(true);
      expect(data.targetId).toBe("task-1");
      expect(data.absorbedIds).toEqual(["task-2"]);

      // Verify task-2 is gone from disk
      const prd = await readPRDFromStore(rexDir);
      const taskIds = prd.items[0]!.children!.map((t: { id: string }) => t.id);
      expect(taskIds).toContain("task-1");
      expect(taskIds).not.toContain("task-2");
    });

    it("merges with custom title", async () => {
      const res = await fetch(`http://127.0.0.1:${port}/api/rex/items/merge`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sourceIds: ["task-1", "task-2"],
          targetId: "task-1",
          title: "Merged Task",
        }),
      });
      expect(res.status).toBe(200);

      const prd = await readPRDFromStore(rexDir);
      const task1 = prd.items[0]!.children!.find((t: { id: string }) => t.id === "task-1");
      expect(task1!.title).toBe("Merged Task");
    });

    it("logs the merge in execution log", async () => {
      await fetch(`http://127.0.0.1:${port}/api/rex/items/merge`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sourceIds: ["task-1", "task-2"],
          targetId: "task-1",
        }),
      });

      const logPath = join(rexDir, "execution-log.jsonl");
      const logContent = readFileSync(logPath, "utf-8");
      const lines = logContent.trim().split("\n").filter(Boolean);
      const lastEntry = JSON.parse(lines[lines.length - 1]);
      expect(lastEntry.event).toBe("items_merged");
      expect(lastEntry.itemId).toBe("task-1");
    });
  });

  // ── Prune endpoint tests ──────────────────────────────────────────

  describe("GET /api/rex/prune/preview", () => {
    it("returns empty items when nothing is prunable", async () => {
      // Rewrite PRD with no completed items
      const prd = readPRDFromMd(rexDir);
      for (const child of prd.items[0]!.children!) {
        if (child.status === "completed") child.status = "pending";
      }
      await writeFile(join(rexDir, "prd.md"), serializeDocument(prd as never));

      const res = await fetch(`http://127.0.0.1:${port}/api/rex/prune/preview`);
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.ok).toBe(true);
      expect(data.hasPrunableItems).toBe(false);
      expect(data.items).toEqual([]);
      expect(data.totalItemCount).toBe(0);
    });

    it("identifies a completed leaf task as prunable", async () => {
      // Set all children of epic-1 to completed, then the epic itself
      const prd = readPRDFromMd(rexDir);
      for (const child of prd.items[0]!.children!) {
        child.status = "completed";
      }
      prd.items[0]!.status = "completed";
      await writeFile(join(rexDir, "prd.md"), serializeDocument(prd as never));

      const res = await fetch(`http://127.0.0.1:${port}/api/rex/prune/preview`);
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.ok).toBe(true);
      expect(data.hasPrunableItems).toBe(true);
      expect(data.items).toHaveLength(1);
      expect(data.items[0].id).toBe("epic-1");
      expect(data.items[0].totalCount).toBe(4); // epic + 3 tasks
      expect(data.totalItemCount).toBe(4);
    });

    it("finds prunable subtree within active parent", async () => {
      // Only set task-3 (already completed) as the only completed subtree
      // task-3 is a leaf node that is already completed in the fixture
      const res = await fetch(`http://127.0.0.1:${port}/api/rex/prune/preview`);
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.ok).toBe(true);
      // task-3 is completed and a leaf, so it's prunable
      expect(data.hasPrunableItems).toBe(true);
      expect(data.items).toHaveLength(1);
      expect(data.items[0].id).toBe("task-3");
      expect(data.items[0].totalCount).toBe(1);
    });

    it("returns 404 when no PRD exists", async () => {
      const { unlink } = await import("node:fs/promises");
      await unlink(join(rexDir, "prd.md"));

      const res = await fetch(`http://127.0.0.1:${port}/api/rex/prune/preview`);
      expect(res.status).toBe(404);
    });

    it("returns estimated storage savings and type breakdown", async () => {
      const res = await fetch(`http://127.0.0.1:${port}/api/rex/prune/preview`);
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.ok).toBe(true);
      // Should include storage estimation fields
      expect(data.estimatedBytes).toBeGreaterThan(0);
      expect(data.totalPrdBytes).toBeGreaterThan(0);
      expect(data.estimatedBytes).toBeLessThanOrEqual(data.totalPrdBytes);
      // Should include the type breakdown
      expect(data.typeBreakdown).toBeDefined();
      expect(data.typeBreakdown.task).toBe(1); // task-3 is a completed task
      // Should echo back criteria defaults
      expect(data.criteria).toBeDefined();
      expect(data.criteria.minAgeDays).toBe(0);
      expect(data.criteria.statuses).toEqual(["completed"]);
    });

    it("filters by minAge query parameter", async () => {
      // task-3 was completed on 2026-01-01 — more than 30 days ago
      // With minAge=0, it should be prunable
      const res0 = await fetch(`http://127.0.0.1:${port}/api/rex/prune/preview?minAge=0`);
      const data0 = await res0.json();
      expect(data0.hasPrunableItems).toBe(true);
      expect(data0.items).toHaveLength(1);

      // With minAge=99999, nothing should be old enough
      const resHigh = await fetch(`http://127.0.0.1:${port}/api/rex/prune/preview?minAge=99999`);
      const dataHigh = await resHigh.json();
      expect(dataHigh.hasPrunableItems).toBe(false);
      expect(dataHigh.items).toHaveLength(0);
    });

    it("filters by statuses query parameter", async () => {
      // Default: only "completed" — should find task-3
      const resDefault = await fetch(`http://127.0.0.1:${port}/api/rex/prune/preview`);
      const dataDefault = await resDefault.json();
      expect(dataDefault.hasPrunableItems).toBe(true);

      // Filter by "deferred" only — should find nothing
      const resDeferred = await fetch(`http://127.0.0.1:${port}/api/rex/prune/preview?statuses=deferred`);
      const dataDeferred = await resDeferred.json();
      expect(dataDeferred.hasPrunableItems).toBe(false);
      expect(dataDeferred.criteria.statuses).toEqual(["deferred"]);
    });

    it("returns completedAt in prunable items", async () => {
      const res = await fetch(`http://127.0.0.1:${port}/api/rex/prune/preview`);
      const data = await res.json();
      expect(data.items).toHaveLength(1);
      expect(data.items[0].completedAt).toBe("2026-01-01T00:00:00.000Z");
    });

    it("returns prunableIds for visual diff highlighting", async () => {
      const res = await fetch(`http://127.0.0.1:${port}/api/rex/prune/preview`);
      const data = await res.json();
      expect(data.prunableIds).toBeDefined();
      expect(Array.isArray(data.prunableIds)).toBe(true);
      // task-3 is a leaf, so prunableIds should contain exactly one ID
      expect(data.prunableIds).toContain("task-3");
      expect(data.prunableIds).toHaveLength(1);
    });

    it("returns prunableIds with all subtree descendants", async () => {
      // Make the entire epic fully completed so the whole subtree is prunable
      const prd = readPRDFromMd(rexDir);
      for (const child of prd.items[0]!.children!) {
        child.status = "completed";
        child.completedAt = "2026-01-01T00:00:00.000Z";
      }
      prd.items[0]!.status = "completed";
      prd.items[0]!.completedAt = "2026-01-01T00:00:00.000Z";
      await writeFile(join(rexDir, "prd.md"), serializeDocument(prd as never));

      const res = await fetch(`http://127.0.0.1:${port}/api/rex/prune/preview`);
      const data = await res.json();
      // prunableIds should include epic-1 + all 3 children
      expect(data.prunableIds).toHaveLength(4);
      expect(data.prunableIds).toContain("epic-1");
      expect(data.prunableIds).toContain("task-1");
      expect(data.prunableIds).toContain("task-2");
      expect(data.prunableIds).toContain("task-3");
    });

    it("returns epicImpact with before/after completion stats", async () => {
      const res = await fetch(`http://127.0.0.1:${port}/api/rex/prune/preview`);
      const data = await res.json();
      expect(data.epicImpact).toBeDefined();
      expect(Array.isArray(data.epicImpact)).toBe(true);
      // epic-1 has task-3 (completed) being pruned
      expect(data.epicImpact).toHaveLength(1);
      const impact = data.epicImpact[0];
      expect(impact.id).toBe("epic-1");
      expect(impact.title).toBe("Epic One");
      // Before: 3 tasks (task-1 in_progress, task-2 pending, task-3 completed) → 1 completed / 3 total
      expect(impact.before.total).toBe(3);
      expect(impact.before.completed).toBe(1);
      expect(impact.before.pct).toBe(33);
      // After: 2 tasks (task-1 in_progress, task-2 pending) → 0 completed / 2 total
      expect(impact.after.total).toBe(2);
      expect(impact.after.completed).toBe(0);
      expect(impact.after.pct).toBe(0);
      expect(impact.removedCount).toBe(1);
    });

    it("returns empty epicImpact when nothing is prunable", async () => {
      const prd = readPRDFromMd(rexDir);
      for (const child of prd.items[0]!.children!) {
        if (child.status === "completed") child.status = "pending";
      }
      await writeFile(join(rexDir, "prd.md"), serializeDocument(prd as never));

      const res = await fetch(`http://127.0.0.1:${port}/api/rex/prune/preview`);
      const data = await res.json();
      expect(data.epicImpact).toEqual([]);
      expect(data.prunableIds).toEqual([]);
    });
  });

  describe("POST /api/rex/prune", () => {
    it("prunes completed items and archives them", async () => {
      // task-3 is already completed and a leaf
      const res = await fetch(`http://127.0.0.1:${port}/api/rex/prune`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmCount: 1 }),
      });
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.ok).toBe(true);
      expect(data.prunedCount).toBe(1);
      expect(data.prunedItems).toHaveLength(1);
      expect(data.prunedItems[0].id).toBe("task-3");
      expect(data.archivedTo).toBe("archive.json");

      // Verify task-3 is gone from PRD
      const prd = await readPRDFromStore(rexDir);
      const taskIds = prd.items[0]!.children!.map((t: { id: string }) => t.id);
      expect(taskIds).not.toContain("task-3");
      expect(taskIds).toContain("task-1");
      expect(taskIds).toContain("task-2");

      // Verify archive was created
      const archive = JSON.parse(readFileSync(join(rexDir, "archive.json"), "utf-8"));
      expect(archive.schema).toBe("rex/archive/v1");
      expect(archive.batches).toHaveLength(1);
      expect(archive.batches[0].source).toBe("prune");
      expect(archive.batches[0].count).toBe(1);
    });

    it("keeps only the newest 100 archive batches, like rex's own archive writers", async () => {
      const old = Array.from({ length: 100 }, (_, i) => ({
        timestamp: new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString(),
        source: "prune",
        items: [],
        count: 0,
        reason: `old-${i}`,
      }));
      await writeFile(join(rexDir, "archive.json"), JSON.stringify({ schema: "rex/archive/v1", batches: old }));

      const res = await fetch(`http://127.0.0.1:${port}/api/rex/prune`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmCount: 1 }),
      });
      expect(res.status).toBe(200);

      const archive = JSON.parse(readFileSync(join(rexDir, "archive.json"), "utf-8"));
      expect(archive.batches).toHaveLength(100);
      expect(archive.batches[0].reason).toBe("old-1");
      expect(archive.batches[99].count).toBe(1);
    });

    it("creates a backup when requested", async () => {
      const res = await fetch(`http://127.0.0.1:${port}/api/rex/prune`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ backup: true, confirmCount: 1 }),
      });
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.ok).toBe(true);
      expect(data.backupPath).toBeDefined();

      // Verify backup file was created and contains original data
      const backupContent = readFileSync(data.backupPath, "utf-8");
      const backup = JSON.parse(backupContent);
      expect(backup.items[0].children).toHaveLength(3); // All 3 tasks in backup
    });

    it("returns nothing to prune when all items are active", async () => {
      // Remove the completed task-3
      const prd = readPRDFromMd(rexDir);
      prd.items[0]!.children = prd.items[0]!.children!.filter(
        (t: { id: string }) => t.id !== "task-3",
      );
      await writeFile(join(rexDir, "prd.md"), serializeDocument(prd as never));

      const res = await fetch(`http://127.0.0.1:${port}/api/rex/prune`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.ok).toBe(true);
      expect(data.prunedCount).toBe(0);
      expect(data.message).toBe("Nothing to prune");
    });

    it("rejects stale prune when confirmCount does not match", async () => {
      const res = await fetch(`http://127.0.0.1:${port}/api/rex/prune`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmCount: 999 }),
      });
      expect(res.status).toBe(409);
      const data = await res.json();
      expect(data.error).toContain("Stale prune request");
    });

    it("logs the prune in execution log", async () => {
      await fetch(`http://127.0.0.1:${port}/api/rex/prune`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmCount: 1 }),
      });

      const logPath = join(rexDir, "execution-log.jsonl");
      const logContent = readFileSync(logPath, "utf-8");
      const lines = logContent.trim().split("\n").filter(Boolean);
      const lastEntry = JSON.parse(lines[lines.length - 1]);
      expect(lastEntry.event).toBe("items_pruned");
      expect(lastEntry.detail).toContain("Completed Task");
    });

    it("returns 404 when no PRD exists", async () => {
      const { unlink } = await import("node:fs/promises");
      await unlink(join(rexDir, "prd.md"));

      const res = await fetch(`http://127.0.0.1:${port}/api/rex/prune`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      expect(res.status).toBe(404);
    });

    it("prunes with criteria filtering", async () => {
      // task-3 is completed, should be prunable with default criteria
      const res = await fetch(`http://127.0.0.1:${port}/api/rex/prune`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          confirmCount: 1,
          criteria: { statuses: ["completed"], minAgeDays: 0 },
        }),
      });
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.ok).toBe(true);
      expect(data.prunedCount).toBe(1);
      expect(data.prunedItems[0].id).toBe("task-3");
    });

    it("respects minAge criteria during prune execution", async () => {
      // task-3 completed on 2026-01-01 — with minAge=99999 nothing should be pruned
      const res = await fetch(`http://127.0.0.1:${port}/api/rex/prune`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          criteria: { statuses: ["completed"], minAgeDays: 99999 },
        }),
      });
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.ok).toBe(true);
      expect(data.prunedCount).toBe(0);
      expect(data.message).toBe("Nothing to prune");
    });
  });

  // ── Accept Edited Proposals ─────────────────────────────────────

  describe("POST /api/rex/proposals/accept-edited", () => {
    it("accepts edited proposals and creates PRD items", async () => {
      const res = await fetch(`http://127.0.0.1:${port}/api/rex/proposals/accept-edited`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          proposals: [{
            epic: { title: "New Epic", description: "Epic desc" },
            features: [{
              title: "New Feature",
              description: "Feature desc",
              tasks: [{
                title: "New Task",
                description: "Task desc",
                priority: "high",
                tags: ["ui", "core"],
                selected: true,
              }],
              selected: true,
            }],
            selected: true,
          }],
        }),
      });
      // The body is the only diagnostic a failing run leaves behind — the
      // route folds any thrown error into a 400 body. Sighted flaky under the
      // full suite with nothing but "expected 400 to be 200" retained.
      const bodyText = await res.text();
      expect(res.status, bodyText).toBe(200);
      const data = JSON.parse(bodyText);
      expect(data.ok).toBe(true);
      expect(data.acceptedCount).toBe(1);
      expect(data.addedCount).toBe(3); // epic + feature + task

      // Verify PRD was updated
      const prdRes = await fetch(`http://127.0.0.1:${port}/api/rex/prd`);
      const prd = await prdRes.json();
      const newEpic = prd.items.find((i: { title: string }) => i.title === "New Epic");
      expect(newEpic).toBeTruthy();
      expect(newEpic.description).toBe("Epic desc");
      expect(newEpic.children[0].title).toBe("New Feature");
      expect(newEpic.children[0].children[0].title).toBe("New Task");
      expect(newEpic.children[0].children[0].priority).toBe("high");
      expect(newEpic.children[0].children[0].tags).toEqual(["ui", "core"]);
    });

    it("keeps valid LoE fields and drops invalid ones", async () => {
      const res = await fetch(`http://127.0.0.1:${port}/api/rex/proposals/accept-edited`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          proposals: [{
            epic: { title: "LoE Epic" },
            features: [{
              title: "LoE Feature",
              tasks: [
                {
                  title: "Valid LoE",
                  loe: 1.5,
                  loeRationale: "Two small endpoints",
                  loeConfidence: "medium",
                  selected: true,
                },
                {
                  title: "Invalid LoE",
                  loe: -2,
                  loeRationale: 7,
                  loeConfidence: "certain",
                  selected: true,
                },
              ],
              selected: true,
            }],
            selected: true,
          }],
        }),
      });
      const bodyText = await res.text();
      expect(res.status, bodyText).toBe(200);

      const doc = await readPRDFromStore(rexDir);
      const epic = doc.items.find((i) => i.title === "LoE Epic")!;
      const tasks = epic.children![0]!.children!;
      const valid = tasks.find((t) => t.title === "Valid LoE")!;
      expect(valid.loe).toBe(1.5);
      expect(valid.loeRationale).toBe("Two small endpoints");
      expect(valid.loeConfidence).toBe("medium");
      const invalid = tasks.find((t) => t.title === "Invalid LoE")!;
      expect(invalid).not.toHaveProperty("loe");
      expect(invalid).not.toHaveProperty("loeRationale");
      expect(invalid).not.toHaveProperty("loeConfidence");
    });

    it("skips deselected items", async () => {
      const res = await fetch(`http://127.0.0.1:${port}/api/rex/proposals/accept-edited`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          proposals: [{
            epic: { title: "Partial Epic" },
            features: [
              {
                title: "Selected Feature",
                tasks: [
                  { title: "Selected Task", selected: true },
                  { title: "Deselected Task", selected: false },
                ],
                selected: true,
              },
              {
                title: "Deselected Feature",
                tasks: [{ title: "Task in Deselected", selected: true }],
                selected: false,
              },
            ],
            selected: true,
          }],
        }),
      });
      const bodyText = await res.text();
      expect(res.status, bodyText).toBe(200);
      const data = JSON.parse(bodyText);
      expect(data.addedCount).toBe(3); // epic + 1 feature + 1 task (not deselected feature/task)
    });

    it("validates required titles for selected items", async () => {
      const res = await fetch(`http://127.0.0.1:${port}/api/rex/proposals/accept-edited`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          proposals: [{
            epic: { title: "" }, // empty title
            features: [],
            selected: true,
          }],
        }),
      });
      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toContain("Validation failed");
      expect(data.error).toContain("epic title is required");
    });

    it("skips validation for deselected items with empty titles", async () => {
      const res = await fetch(`http://127.0.0.1:${port}/api/rex/proposals/accept-edited`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          proposals: [
            {
              epic: { title: "" },
              features: [],
              selected: false, // deselected — should not fail validation
            },
            {
              epic: { title: "Valid Epic" },
              features: [],
              selected: true,
            },
          ],
        }),
      });
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.ok).toBe(true);
      expect(data.addedCount).toBe(1); // only the valid epic
    });

    it("supports validate-only mode", async () => {
      const res = await fetch(`http://127.0.0.1:${port}/api/rex/proposals/accept-edited`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          proposals: [{
            epic: { title: "" },
            features: [],
            selected: true,
          }],
          validateOnly: true,
        }),
      });
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.ok).toBe(false);
      expect(data.errors).toHaveLength(1);
      expect(data.errors[0]).toContain("epic title is required");
    });

    it("returns 400 when no proposals provided", async () => {
      const res = await fetch(`http://127.0.0.1:${port}/api/rex/proposals/accept-edited`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ proposals: [] }),
      });
      expect(res.status).toBe(400);
    });

    it("returns 400 when nothing is selected", async () => {
      const res = await fetch(`http://127.0.0.1:${port}/api/rex/proposals/accept-edited`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          proposals: [{
            epic: { title: "Unselected" },
            features: [],
            selected: false,
          }],
        }),
      });
      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toContain("No items selected");
    });

    it("clears pending proposals file after acceptance", async () => {
      // Write pending proposals
      await writeFile(
        join(rexDir, "pending-proposals.json"),
        JSON.stringify([{ epic: { title: "Pending" }, features: [] }]),
      );

      await fetch(`http://127.0.0.1:${port}/api/rex/proposals/accept-edited`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          proposals: [{
            epic: { title: "Accepted Epic" },
            features: [],
            selected: true,
          }],
        }),
      });

      const pending = JSON.parse(readFileSync(join(rexDir, "pending-proposals.json"), "utf-8"));
      expect(pending).toEqual([]);
    });

    it("logs acceptance in execution log", async () => {
      await fetch(`http://127.0.0.1:${port}/api/rex/proposals/accept-edited`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          proposals: [{
            epic: { title: "Logged Epic" },
            features: [],
            selected: true,
          }],
        }),
      });

      const logPath = join(rexDir, "execution-log.jsonl");
      const logContent = readFileSync(logPath, "utf-8");
      const lines = logContent.trim().split("\n").filter(Boolean);
      const lastEntry = JSON.parse(lines[lines.length - 1]);
      expect(lastEntry.event).toBe("proposals_edited_accept");
      expect(lastEntry.detail).toContain("proposal editor");
    });
  });

  describe("POST /api/rex/proposals/accept", () => {
    it("keeps LoE fields from pending proposals and drops invalid ones", async () => {
      await writeFile(
        join(rexDir, "pending-proposals.json"),
        JSON.stringify([{
          epic: { title: "Pending LoE Epic", source: "analyze" },
          features: [{
            title: "Pending LoE Feature",
            source: "analyze",
            tasks: [
              {
                title: "Valid LoE",
                source: "analyze",
                sourceFile: "a.ts",
                loe: 3,
                loeRationale: "Touches the serializer",
                loeConfidence: "high",
              },
              {
                title: "Invalid LoE",
                source: "analyze",
                sourceFile: "b.ts",
                loe: "3",
                loeConfidence: "certain",
              },
            ],
          }],
        }]),
      );

      const res = await fetch(`http://127.0.0.1:${port}/api/rex/proposals/accept`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const bodyText = await res.text();
      expect(res.status, bodyText).toBe(200);

      const doc = await readPRDFromStore(rexDir);
      const epic = doc.items.find((i) => i.title === "Pending LoE Epic")!;
      const tasks = epic.children![0]!.children!;
      const valid = tasks.find((t) => t.title === "Valid LoE")!;
      expect(valid.loe).toBe(3);
      expect(valid.loeRationale).toBe("Touches the serializer");
      expect(valid.loeConfidence).toBe("high");
      const invalid = tasks.find((t) => t.title === "Invalid LoE")!;
      expect(invalid).not.toHaveProperty("loe");
      expect(invalid).not.toHaveProperty("loeConfidence");
    });
  });

  describe("POST /api/rex/smart-add-preview", () => {
    it("returns 400 when text is empty", async () => {
      const res = await fetch(`http://127.0.0.1:${port}/api/rex/smart-add-preview`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: "" }),
      });
      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toContain("Text is required");
    });

    it("returns 400 when text field is missing", async () => {
      const res = await fetch(`http://127.0.0.1:${port}/api/rex/smart-add-preview`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toContain("Text is required");
    });

    it("returns empty proposals for text shorter than 5 characters", async () => {
      const res = await fetch(`http://127.0.0.1:${port}/api/rex/smart-add-preview`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: "abc" }),
      });
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.proposals).toEqual([]);
      expect(data.confidence).toBe(0);
    });
  });

  describe("POST /api/rex/batch-import", () => {
    it("rejects request with no items", async () => {
      const res = await fetch(`http://127.0.0.1:${port}/api/rex/batch-import`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items: [] }),
      });
      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toContain("At least one import item");
    });

    it("rejects request with missing items array", async () => {
      const res = await fetch(`http://127.0.0.1:${port}/api/rex/batch-import`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toContain("At least one import item");
    });

    it("rejects item with empty content", async () => {
      const res = await fetch(`http://127.0.0.1:${port}/api/rex/batch-import`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          items: [{ content: "", format: "text" }],
        }),
      });
      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toContain("empty content");
    });

    it("rejects item with whitespace-only content", async () => {
      const res = await fetch(`http://127.0.0.1:${port}/api/rex/batch-import`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          items: [{ content: "   ", format: "text" }],
        }),
      });
      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toContain("empty content");
    });
  });

  // ── Restore endpoint: path-traversal rejection (security regression) ────
  //
  // `id` used to flow unvalidated into a filesystem path that
  // restoreFromBackup recursively force-deletes. These confirm the route
  // rejects a malicious id with 400 before any stat/restore call runs —
  // no backup fixtures are created on disk for these cases.

  describe("POST /api/rex/restore", () => {
    it("rejects an id containing a parent-directory traversal sequence", async () => {
      const res = await fetch(`http://127.0.0.1:${port}/api/rex/restore`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: "../../../etc/passwd" }),
      });
      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toContain("Invalid snapshot id");

      // The live PRD tree is untouched — the route rejected before any
      // stat/countFiles/restoreFromBackup call could run.
      const prd = await readPRDFromStore(rexDir);
      expect(prd.items).toHaveLength(1);
      expect(prd.items[0]!.id).toBe("epic-1");
    });

    it("rejects an id containing a forward slash", async () => {
      const res = await fetch(`http://127.0.0.1:${port}/api/rex/restore`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: "abc/def" }),
      });
      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toContain("Invalid snapshot id");
    });

    it("rejects an id containing two consecutive dots", async () => {
      const res = await fetch(`http://127.0.0.1:${port}/api/rex/restore`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: "abc..def" }),
      });
      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toContain("Invalid snapshot id");
    });

    it("rejects a missing id before validating format", async () => {
      const res = await fetch(`http://127.0.0.1:${port}/api/rex/restore`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toContain("Missing required field: id");
    });

    it("still returns 404 for a well-formed but nonexistent snapshot id", async () => {
      // Proves the fix doesn't over-reject legitimate, encoded snapshot ids —
      // this one passes validation and falls through to the existence check.
      const res = await fetch(`http://127.0.0.1:${port}/api/rex/restore`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: "2026-01-01T00-00-00-000Z" }),
      });
      expect(res.status).toBe(404);
      const data = await res.json();
      expect(data.error).toContain("Snapshot not found");
    });
  });
});
