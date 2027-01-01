/**
 * `GET /api/app/state` over run records and event streams on disk: a write
 * shows in the next answer, an idle poll reads nothing, and one workspace
 * never shows another's.
 *
 * @see src/server/app/run-files.ts
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { appendFileSync, chmodSync, cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { AppNode, AppState } from "../../../src/shared/index.js";
import type { ServerContext } from "../../../src/server/types.js";
import { dropAppGroups } from "../../../src/server/app/app-groups.js";
import { handleAppStateRoute } from "../../../src/server/app/routes-app-state.js";
import { refreshPRDCache } from "../../../src/server/start.js";
import { removeTestDir, startRouteTestServer, type RouteTestServer } from "../../helpers/server-route-test-support.js";

vi.mock("../../../src/server/rex-gateway.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  resolveActor: vi.fn(async () => "Ann Lee <ann@shop.io>"),
}));

const FIXTURE = resolve(__dirname, "../../../../rex/tests/fixtures/v2-tree");
const CHANGE = "c0000000-0000-4000-8000-000000000001";

let dir: string;
let ctx: ServerContext;
let started: RouteTestServer;
let taskId: string;

async function workspaceAt(root: string): Promise<ServerContext> {
  mkdirSync(join(root, ".hench", "runs"), { recursive: true });
  cpSync(FIXTURE, join(root, ".rex"), { recursive: true });
  await refreshPRDCache(join(root, ".rex"));
  return { projectDir: root, svDir: join(root, ".sourcevision"), rexDir: join(root, ".rex"), dev: false };
}

beforeEach(async () => {
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), "app-state-runs-")));
  ctx = await workspaceAt(dir);
  started = await startRouteTestServer((req, res) => handleAppStateRoute(req, res, ctx));
  taskId = nodeOf(await answer(), "step").id;
});

afterEach(async () => {
  await started.close();
  dropAppGroups(ctx);
  await removeTestDir(dir);
});

const get = (headers: Record<string, string> = {}) => fetch(`${started.baseUrl}/api/app/state`, { headers });
const answer = async (): Promise<AppState> => (await (await get()).json()) as AppState;
const nodeOf = (state: AppState, kind: string): AppNode => state.nodes.find((n) => n.kind === kind)!;
/** The gaps about the code, the AIs and this computer are in routes-app-state-care.test.ts. */
const runGaps = (state: AppState) => state.gaps.filter((g) => g.about === "runs" || g.about === "logs");
const runsDir = (): string => join(dir, ".hench", "runs");

function writeRun(id: string, record: Record<string, unknown> = {}): void {
  writeFileSync(join(runsDir(), `${id}.json`), JSON.stringify({
    id, taskId, status: "running", startedAt: new Date().toISOString(), lastActivityAt: new Date().toISOString(),
    host: hostname(), pid: process.pid, worktreeRoot: dir, ...record,
  }));
}
function writeEvent(id: string, kind: string, more: Record<string, unknown> = {}): void {
  appendFileSync(join(runsDir(), `${id}.events.jsonl`), `${JSON.stringify({ kind, at: new Date().toISOString(), summary: "", ...more })}\n`);
}

describe("GET /api/app/state with runs", () => {
  it("shows a new run, each new event and its end in the very next answer", async () => {
    writeRun("r1");
    writeEvent("r1", "brief_loaded");
    const first = await answer();
    expect(first.nodes.find((n) => n.id === CHANGE)!.stage).toBe("building");
    expect(nodeOf(first, "step")).toMatchObject({ state: "working", stage: "looking" });

    writeEvent("r1", "file_edited", { detail: join(dir, "a.ts") });
    const second = await answer();
    expect(second.version).not.toBe(first.version);
    expect(nodeOf(second, "step")).toMatchObject({ stage: "building", stages: ["looking", "building"] });

    writeRun("r1", { status: "failed", finishedAt: new Date().toISOString() });
    const third = await answer();
    expect(nodeOf(third, "run")).toMatchObject({ state: "finished", failed: true });

    rmSync(join(runsDir(), "r1.json"));
    expect(nodeOf(await answer(), "run")).toBeUndefined();
  });

  it("parses nothing for a poll while a run is going and wrote nothing new", async () => {
    writeRun("r1");
    writeEvent("r1", "brief_loaded");
    writeRun("r0", { status: "completed", startedAt: "2026-01-01T00:00:00.000Z", finishedAt: "2026-01-01T00:01:00.000Z" });
    const etag = (await get()).headers.get("etag")!;
    const parse = vi.spyOn(JSON, "parse");
    for (let i = 0; i < 3; i++) expect((await get({ "If-None-Match": etag })).status).toBe(304);
    const parsed = parse.mock.calls.length;
    parse.mockRestore();
    expect(parsed).toBe(0);
  });

  it("reads one record again when one of many changes", async () => {
    for (let i = 0; i < 20; i++) writeRun(`old-${i}`, { status: "completed", finishedAt: new Date().toISOString() });
    await answer();
    writeRun("old-3", { status: "failed", finishedAt: new Date().toISOString(), error: "changed" });
    const parse = vi.spyOn(JSON, "parse");
    await get();
    const records = parse.mock.calls.filter(([text]) => String(text).includes('"taskId"')).length;
    parse.mockRestore();
    expect(records).toBe(1);
  });

  it("never shows one workspace's runs in another's answer", async () => {
    const other = await workspaceAt(join(dir, "other"));
    writeRun("r1");
    expect(nodeOf(await answer(), "run").id).toBe("r1");
    const mine = ctx;
    ctx = other;
    const theirs = await answer();
    dropAppGroups(other);
    ctx = mine;
    expect(nodeOf(theirs, "run")).toBeUndefined();
    expect(nodeOf(await answer(), "run").id).toBe("r1");
  });

  it("keeps every language a record is written in", async () => {
    const title = "Naïve “résumé” 日本語 🎉";
    writeRun("r1", {
      status: "completed", finishedAt: new Date().toISOString(), commits: [{ sha: "a".repeat(40), subject: title }],
      quickReview: { reviews: 1, usable: 1, findings: [{ id: "q1", reviewer: 1, title, outcome: "fixed", reason: title }] },
    });
    const state = await answer();
    expect(nodeOf(state, "save").label).toBe(title);
    expect(nodeOf(state, "problem")).toMatchObject({ label: title, why: title });
  });

  it("says a record could not be read, and says no more once it can be", async () => {
    writeFileSync(join(runsDir(), "r1.json"), '{"id":"r1","taskId"');
    expect(runGaps(await answer())).toEqual([{ about: "runs", said: "The record of one build could not be read." }]);
    writeRun("r1");
    const read = await answer();
    expect(runGaps(read)).toEqual([]);
    // Damaged, it keeps what was read before and says so while that lasts.
    writeFileSync(join(runsDir(), "r1.json"), '{"id":"r1"');
    for (const state of [await answer(), await answer()]) {
      expect(nodeOf(state, "run").id).toBe("r1");
      expect(runGaps(state)).toEqual([{ about: "runs", said: "The record of one build could not be read." }]);
    }
  });

  it("answers when a record says that thousands of reviewers read the change", async () => {
    writeRun("r1", { quickReview: { reviews: 200_000, findings: [] } });
    const res = await get();
    expect(res.status).toBe(200);
    const state = (await res.json()) as AppState;
    expect(nodeOf(state, "run").id).toBe("r1");
    expect(nodeOf(state, "review")).toBeUndefined();
    expect(runGaps(state)).toHaveLength(1);
  });

  it("says a build is running when the plan can't be read", async () => {
    writeRun("r1");
    ctx = { ...ctx, rexDir: join(dir, "no-plan") };
    expect(runGaps(await answer())).toEqual([{ about: "runs", said: "One build is running that could not be matched to a request." }]);
  });

  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)("says a log that cannot be read is about the log, not about the build", async () => {
    writeRun("r1");
    writeEvent("r1", "brief_loaded");
    chmodSync(join(runsDir(), "r1.events.jsonl"), 0);
    const state = await answer();
    expect(runGaps(state).map((g) => g.about)).toEqual(["logs"]);
    expect(nodeOf(state, "run").id).toBe("r1");
  });

  it("answers with everything else when a record, or the folder of them, cannot be read", async () => {
    writeRun("r2");
    // Reading a folder as a file fails for every user, root included.
    mkdirSync(join(runsDir(), "r1.json"));
    const one = await answer();
    expect(runGaps(one)).toEqual([{ about: "runs", said: "The record of one build could not be read." }]);
    expect(nodeOf(one, "run").id).toBe("r2");

    rmSync(runsDir(), { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    writeFileSync(runsDir(), "");
    dropAppGroups(ctx);
    const none = await answer();
    expect(runGaps(none)).toEqual([{ about: "runs", said: "The records of this project's builds could not be read." }]);
    expect(nodeOf(none, "request")).toBeDefined();
  });

  it.skipIf(process.platform === "win32")("does not follow a record or a link to a stream outside the project", async () => {
    const outside = mkdtempSync(join(tmpdir(), "app-state-outside-"));
    const stream = join(outside, "x.jsonl");
    writeFileSync(stream, `${JSON.stringify({ kind: "brief_loaded", at: new Date().toISOString(), summary: "" })}\n`);
    writeRun("r1", { eventsPath: stream });
    const named = nodeOf(await answer(), "step");
    writeRun("r1");
    symlinkSync(stream, join(runsDir(), "r1.events.jsonl"));
    const linked = nodeOf(await answer(), "step");
    rmSync(outside, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    expect([named.log, linked.log]).toEqual([[], []]);
  });

  it("tells a change only in this folder from one on the project's shared copy", async () => {
    const git = (...args: string[]): string => execFileSync(
      "git", ["-c", "user.email=t@example.com", "-c", "user.name=T", "-c", "commit.gpgsign=false", "-c", "protocol.file.allow=always", ...args],
      { cwd: dir, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"], windowsHide: true },
    ).trim();
    git("init", "--quiet", "--initial-branch=main");
    const shared = join(dir, "shared.git");
    git("init", "--quiet", "--bare", shared);
    git("remote", "add", "origin", shared);
    git("commit", "--quiet", "--allow-empty", "-m", "start");
    git("push", "--quiet", "-u", "origin", "main");
    git("commit", "--quiet", "--allow-empty", "-m", "Add a page");
    const now = new Date().toISOString();
    writeRun("r1", { status: "completed", finishedAt: now, commits: [{ sha: git("rev-parse", "HEAD"), subject: "Add a page" }] });
    const plan = join(dir, ".rex", "changes", "add-apple-pay", "state.yaml");
    writeFileSync(plan, `schema: "rex/v2"\nitems:\n  "${taskId}":\n    status: "completed"\n`);
    await refreshPRDCache(join(dir, ".rex"));

    const where = async () => {
      const request = (await answer()).nodes.find((n) => n.id === CHANGE)!;
      expect(request.stage).toBe("trying");
      return request.where;
    };
    await vi.waitFor(async () => expect(await where()).toBe("here"), { timeout: 10_000, interval: 50 });
    git("push", "--quiet");
    await vi.waitFor(async () => expect(await where()).toBe("pushed"), { timeout: 10_000, interval: 50 });
  }, 30_000);
});
