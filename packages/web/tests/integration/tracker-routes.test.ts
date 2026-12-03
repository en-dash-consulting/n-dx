/**
 * The tracker routes behind the real request gate (with the Sidecar broker
 * credential accepted where start.ts accepts it) and the `web.sidecar` route
 * gate: the tick answers the per-user token only, refusing no credential, a
 * browser session and a Sidecar broker credential; the activity log is read
 * back as written.
 */

import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ConnectionConfig } from "../../src/server/connections/connection-config.js";
import { ConnectionService } from "../../src/server/connections/connection-service.js";
import { handleRequestSecurity, isPublicOnlyRequest, refusePublicOnly } from "../../src/server/request-security.js";
import { enforceRouteFeatureGate } from "../../src/server/route-feature-gates.js";
import { handleTrackerRoute, MAX_ACTIVITY_ENTRIES } from "../../src/server/routes-tracker.js";
import { isSidecarBrokerRequest, SIDECAR_BROKER_KEY_HEADER, sidecarBrokerCredential } from "../../src/server/sidecar/broker-credential.js";
import { appendTrackerActivity, type TrackerActivityEntry } from "../../src/server/tracker/activity-log.js";
import { changeItemLink } from "../../src/server/tracker/item-links.js";
import { enqueueTrackerEvent } from "../../src/server/tracker/sync-engine.js";
import type { ServerContext } from "../../src/server/types.js";
import { CredentialStore } from "../../src/shared/index.js";
import { addCaosTools } from "../fixtures/connections/fake-mcp-tools.mjs";
import { startFakeMcpHttpServer, type FakeMcpHttpServer } from "../helpers/fake-mcp-http-server.js";
import { removeTestDir, startRouteTestServer, type RouteTestServer } from "../helpers/server-route-test-support.js";

const TOKEN = "dashboard-token-0123456789abcdef";
const TASK = "c0000000-0000-4000-8000-000000000002";
const auth = { "X-Ndx-Token": TOKEN };

let root: string;
let ndxHome: string;
let server: RouteTestServer;
let service: ConnectionService;
let credentials: CredentialStore;

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), "tracker-routes-"));
  ndxHome = mkdtempSync(join(tmpdir(), "tracker-routes-home-"));
  writeFileSync(join(root, ".n-dx.json"), JSON.stringify({ features: { web: { sidecar: true } } }));
  writeFileSync(join(root, ".n-dx.local.json"), JSON.stringify({
    connections: { caos: { transport: "http", url: "http://127.0.0.1:9/mcp", profile: "caos" } },
    trackerSync: { connection: "caos", project: "ndx", rules: { "run-started": "dry-run" } },
  }));
  service = new ConnectionService({ projectDir: root, credentials: { ndxHome }, warn: () => {} });
  credentials = new CredentialStore();
  const ctx: ServerContext = { projectDir: root, svDir: join(root, ".sourcevision"), rexDir: join(root, ".rex"), dev: false };
  server = await startRouteTestServer(async (req, res) => {
    // As start.ts's dispatcher.
    if (handleRequestSecurity(req, res, { token: TOKEN, credentials, scopedCredential: isSidecarBrokerRequest })) return true;
    if (isPublicOnlyRequest(req)) return refusePublicOnly(req, res);
    if (enforceRouteFeatureGate(req, res, ctx)) return true;
    return handleTrackerRoute(req, res, ctx, { connectionsFor: () => service });
  });
});

afterEach(async () => {
  await service.close();
  await server.close();
  await removeTestDir(root);
  await removeTestDir(ndxHome);
});

const tick = (headers: Record<string, string> = auth) => fetch(`${server.baseUrl}/api/tracker/sync/tick`, { method: "POST", headers });

describe("POST /api/tracker/sync/tick", () => {
  it("refuses a request without the per-user token", async () => {
    expect((await tick({})).status).toBe(401);
    expect((await tick({ "X-Ndx-Token": "nope" })).status).toBe(401);
  });

  it("refuses a browser session", async () => {
    const { credential } = credentials.mintSession();
    const res = await tick({ Authorization: `Bearer ${credential}` });
    expect(res.status).toBe(403);
    expect((await res.json()).error).toContain("per-user token");
  });

  it("refuses a Sidecar broker credential", async () => {
    const res = await tick({ [SIDECAR_BROKER_KEY_HEADER]: sidecarBrokerCredential("tracker-test") });
    expect(res.status).toBe(401);
  });

  it("runs the queued events on the per-user token", async () => {
    enqueueTrackerEvent(root, { event: "run-started", rexId: "rex-1", ref: "WM-1" });
    const res = await tick();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ state: "ran", queued: 0, entries: [{ result: "would", requestId: "ndx:ndx:rex-1:run-started" }] });
    expect((await fetch(`${server.baseUrl}/api/tracker/sync/tick`, { headers: auth })).status).toBe(405);
  });

  it("collects the ndx events since the last tick and runs them", async () => {
    cpSync(resolve(__dirname, "../../../rex/tests/fixtures/v2-tree"), join(root, ".rex"), { recursive: true });
    expect(await changeItemLink(join(root, ".rex"), TASK, "WM-2", "link")).toMatchObject({ ok: true });
    // The first tick takes the baseline.
    expect(await (await tick()).json()).toMatchObject({ state: "ran", entries: [], collected: { queued: 0, problems: [] } });

    const runsDir = join(root, ".hench", "runs");
    mkdirSync(runsDir, { recursive: true });
    writeFileSync(join(runsDir, "r-1.json"), JSON.stringify({ id: "r-1", taskId: TASK, status: "running", startedAt: "2026-11-05T10:00:00.000Z" }));
    expect(await (await tick()).json()).toMatchObject({
      state: "ran",
      collected: { queued: 1, problems: [] },
      entries: [{ result: "would", requestId: `ndx:ndx:${TASK}:run-started`, call: { args: { workItemId: "WM-2" } } }],
    });
    expect(await (await tick()).json()).toMatchObject({ entries: [], collected: { queued: 0 } });
  });

  it("is off with web.sidecar", async () => {
    writeFileSync(join(root, ".n-dx.json"), JSON.stringify({ features: { web: { sidecar: false } } }));
    expect((await tick()).status).toBe(403);
  });
});

describe("tracker cards", () => {
  const requestId = "ndx:ndx:rex-2:change-captured";
  const card: TrackerActivityEntry = {
    at: "2026-11-05T12:00:00.000Z", event: "change-captured", rexId: "rex-2", rule: "create", mode: "on", requestId,
    call: { tool: "create_work_item", args: { title: "T", requestId } },
    result: "card",
  };
  const decide = (body: object, headers: Record<string, string> = auth) =>
    fetch(`${server.baseUrl}/api/tracker/cards/decide`, { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const activity = async () => (await fetch(`${server.baseUrl}/api/tracker/activity`, { headers: auth })).json();

  it("lists a waiting card, and dismisses it on a browser session", async () => {
    appendTrackerActivity(root, card);
    expect((await activity()).cards).toEqual([requestId]);

    const { credential } = credentials.mintSession();
    const res = await decide({ requestId, action: "dismiss" }, { Authorization: `Bearer ${credential}` });
    expect(res.status).toBe(200);
    expect((await res.json()).entry).toMatchObject({ requestId, result: "dismissed" });
    const after = await activity();
    expect(after.cards).toEqual([]);
    expect(after.entries.map((e: TrackerActivityEntry) => e.result)).toEqual(["card", "dismissed"]);
  });

  it("keeps a waiting card listed after the newest entries have moved past it", async () => {
    appendTrackerActivity(root, card);
    for (let i = 0; i < MAX_ACTIVITY_ENTRIES + 5; i++) {
      appendTrackerActivity(root, { ...card, rexId: `rex-${i}`, requestId: `ndx:ndx:rex-${i}:run-started`, result: "would" });
    }
    const answer = await activity();
    expect(answer.entries).toHaveLength(MAX_ACTIVITY_ENTRIES + 1);
    expect(answer.entries[0]).toMatchObject({ requestId, result: "card" });
    expect(answer.cards).toEqual([requestId]);
  });

  it("refuses a decision for no waiting card, a bad body and a missing credential", async () => {
    expect((await decide({ requestId, action: "dismiss" })).status).toBe(409);
    appendTrackerActivity(root, card);
    expect((await decide({ requestId, action: "approve" })).status).toBe(400);
    expect((await decide({ requestId: "", action: "dismiss" })).status).toBe(400);
    expect((await decide({ requestId, action: "dismiss" }, {})).status).toBe(401);
    // A Sidecar session's agent cannot approve its way into the tracker.
    expect((await decide({ requestId, action: "approve", args: {} }, { [SIDECAR_BROKER_KEY_HEADER]: sidecarBrokerCredential("tracker-test") })).status).toBe(401);
    expect((await fetch(`${server.baseUrl}/api/tracker/cards/decide`, { headers: auth })).status).toBe(405);
    expect((await activity()).cards).toEqual([requestId]);
  });

  it("answers the form only for a waiting card", async () => {
    const form = (id: string) => fetch(`${server.baseUrl}/api/tracker/cards/form?requestId=${encodeURIComponent(id)}`, { headers: auth });
    expect((await form(requestId)).status).toBe(409);
  });

  describe("against the fake CAOS server", () => {
    let fake: FakeMcpHttpServer;
    const form = (id: string) => fetch(`${server.baseUrl}/api/tracker/cards/form?requestId=${encodeURIComponent(id)}`, { headers: auth });

    beforeEach(async () => {
      fake = await startFakeMcpHttpServer({ extraTools: (s) => addCaosTools(s, {}) });
      await service.close();
      const caos = { id: "caos", label: "CAOS", auth: "none", transport: "http", url: fake.url, profile: "caos" } as ConnectionConfig;
      service = new ConnectionService({ projectDir: root, credentials: { ndxHome }, warn: () => {}, connections: [caos] });
    });

    afterEach(async () => {
      await fake.close();
    });

    it("answers the card's tool with the connection label, its input schema and the profile's epic choices", async () => {
      appendTrackerActivity(root, card);
      const res = await form(requestId);
      expect(res.status).toBe(200);
      const { externalCall } = await res.json();
      expect(externalCall.label).toBe("CAOS");
      expect(externalCall.inputSchema.properties).toHaveProperty("epicId");
      expect(externalCall.inputSchema.required).toEqual(expect.arrayContaining(["title", "epicId"]));
      const epics = JSON.stringify(externalCall.options?.epicId);
      expect(epics).toContain("ep-1");
      expect(epics).toContain("ndx 1.0.0 - Freeze");
    });

    it("answers 422 naming a tool the server does not list", async () => {
      const missing = "ndx:ndx:rex-3:change-captured";
      appendTrackerActivity(root, { ...card, rexId: "rex-3", requestId: missing, call: { tool: "no_such_tool", args: { requestId: missing } } });
      const res = await form(missing);
      expect(res.status).toBe(422);
      expect((await res.json()).error).toContain("no_such_tool");
    });
  });

  it("logs an approval that cannot reach the connection and leaves the card waiting", async () => {
    appendTrackerActivity(root, card);
    const res = await decide({ requestId, action: "approve", args: { title: "T" } });
    expect(res.status).toBe(200);
    expect((await res.json()).entry.result).toMatch(/^(unavailable|needs-sign-in)$/);
    expect((await activity()).cards).toEqual([requestId]);
  });
});

describe("GET /api/tracker/activity", () => {
  it("answers the log as written, and needs a credential", async () => {
    const entry: TrackerActivityEntry = {
      at: "2026-11-05T12:00:00.000Z", event: "pr-merged", rexId: "rex-1", rule: "move", mode: "on",
      requestId: "ndx:ndx:rex-1:pr-merged",
      call: { tool: "move_work_item", args: { requestId: "ndx:ndx:rex-1:pr-merged", workItemId: "WM-1", toStatus: "pendingDelivery" } },
      result: "ok",
    };
    appendTrackerActivity(root, entry);
    expect((await fetch(`${server.baseUrl}/api/tracker/activity`)).status).toBe(401);
    const res = await fetch(`${server.baseUrl}/api/tracker/activity`, { headers: auth });
    expect(await res.json()).toEqual({
      entries: [entry],
      cards: [],
      sources: [],
      connection: { id: "caos", label: "caos", state: "unavailable", reason: expect.any(String) },
    });
  });

  it("answers no connection while no trackerSync settings name one", async () => {
    writeFileSync(join(root, ".n-dx.local.json"), "{}");
    expect(await (await fetch(`${server.baseUrl}/api/tracker/activity`, { headers: auth })).json()).toMatchObject({ connection: null });
  });

  it("answers why a rule that is on reads nothing, until GitHub reads are turned on", async () => {
    cpSync(resolve(__dirname, "../../../rex/tests/fixtures/v2-tree"), join(root, ".rex"), { recursive: true });
    const local = JSON.parse(readFileSync(join(root, ".n-dx.local.json"), "utf-8"));
    local.trackerSync.rules = { "pr-merged": "on" };
    writeFileSync(join(root, ".n-dx.local.json"), JSON.stringify(local));
    const sources = async () => (await (await fetch(`${server.baseUrl}/api/tracker/activity`, { headers: auth })).json()).sources;

    expect((await tick()).status).toBe(200);
    expect(await sources()).toEqual([{ event: "pr-merged", problem: expect.stringContaining("web.sidecarGithubReads"), at: expect.any(String) }]);

    // The rule is turned off: the hub stops ticking, and the record no longer answers.
    local.trackerSync.rules = {};
    writeFileSync(join(root, ".n-dx.local.json"), JSON.stringify(local));
    expect(await sources()).toEqual([]);
    // Sync settings removed entirely: likewise.
    writeFileSync(join(root, ".n-dx.local.json"), JSON.stringify({ connections: local.connections }));
    expect(await sources()).toEqual([]);
  });
});

describe("change chips and Create in tracker (SP8)", () => {
  const CHANGE = "c0000000-0000-4000-8000-000000000001";
  const createdId = `ndx:ndx:${CHANGE}:change-captured`;
  const chips = async () => (await fetch(`${server.baseUrl}/api/tracker/changes`, { headers: auth })).json();
  const create = (id: string, headers: Record<string, string> = auth) =>
    fetch(`${server.baseUrl}/api/tracker/changes/${encodeURIComponent(id)}/create`, { method: "POST", headers });
  const activityLog = async () => (await fetch(`${server.baseUrl}/api/tracker/activity`, { headers: auth })).json();
  const rexDir = () => join(root, ".rex");

  beforeEach(() => {
    cpSync(resolve(__dirname, "../../../rex/tests/fixtures/v2-tree"), rexDir(), { recursive: true });
  });

  it("answers no tracker, and refuses Create, while no trackerSync settings name a connection", async () => {
    writeFileSync(join(root, ".n-dx.local.json"), "{}");
    expect(await chips()).toEqual({ tracker: null, changes: {} });
    expect((await create(CHANGE)).status).toBe(422);
    expect((await activityLog()).cards).toEqual([]);
  });

  it("chips a linked change with its refs, and the state sync last set", async () => {
    expect(await chips()).toEqual({ tracker: { label: "CAOS" }, changes: {} });
    expect(await changeItemLink(rexDir(), CHANGE, "WM-9", "link")).toMatchObject({ ok: true });
    expect((await chips()).changes).toEqual({ [CHANGE]: { refs: ["WM-9"], state: null } });
    appendTrackerActivity(root, {
      at: "2026-11-05T12:00:00.000Z", event: "pr-opened", rexId: CHANGE, rule: "move", mode: "on",
      requestId: `ndx:ndx:${CHANGE}:pr-opened`, call: { tool: "move_work_item", args: {} }, result: "ok",
    });
    expect((await chips()).changes).toEqual({
      [CHANGE]: { refs: ["WM-9"], state: "readyForReview", stateAt: "2026-11-05T12:00:00.000Z", stateFrom: "set" },
    });
  });

  it("raises one waiting card for an unlinked change, writing nothing to the PRD or the tracker", async () => {
    const res = await create(CHANGE);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      requestId: createdId,
      entry: { result: "card", rule: "create", call: { tool: "create_work_item", args: { requestId: createdId, initialStatus: "backlog" } } },
    });
    expect((await activityLog()).cards).toEqual([createdId]);
    // The change is not linked: still offered Create, never chipped.
    expect((await chips()).changes).toEqual({});
    // Asked again while it waits: the same card, not a second one.
    expect((await (await create(CHANGE)).json()).requestId).toBe(createdId);
    const log = await activityLog();
    expect(log.entries.filter((e: TrackerActivityEntry) => e.requestId === createdId)).toHaveLength(1);
  });

  it("refuses a task, an unknown id, a change sync already created, and a linked change", async () => {
    expect((await create("c0000000-0000-4000-8000-000000000002")).status).toBe(404);
    expect((await create("no-such-change")).status).toBe(404);
    appendTrackerActivity(root, {
      at: "2026-11-05T12:00:00.000Z", event: "change-captured", rexId: CHANGE, rule: "create", mode: "on",
      requestId: createdId, call: { tool: "create_work_item", args: {} }, result: "ok",
    });
    expect((await create(CHANGE)).status).toBe(409);
    // Created but not linked yet: chipped as created, so Create is not offered again.
    expect((await chips()).changes).toEqual({ [CHANGE]: { refs: [], state: "backlog", stateAt: "2026-11-05T12:00:00.000Z", stateFrom: "set" } });
    expect(await changeItemLink(rexDir(), CHANGE, "WM-9", "link")).toMatchObject({ ok: true });
    expect((await create(CHANGE)).status).toBe(409);
  });

  describe("the linked item's state against the fake CAOS server", () => {
    let fake: FakeMcpHttpServer;
    let status: string;
    const liveState = async (id = CHANGE) => fetch(`${server.baseUrl}/api/tracker/changes/${encodeURIComponent(id)}/state`, { headers: auth });
    const reads = () => fake.calls.filter((c) => c.name === "get_work_item");

    beforeEach(async () => {
      status = "inReview";
      fake = await startFakeMcpHttpServer({
        extraTools: (s) => addCaosTools(s, {
          get_work_item: ({ workItemId }: { workItemId: string }) => ({ content: [{ type: "text", text: JSON.stringify({ id: workItemId, status }) }] }),
        }),
      });
      await service.close();
      const caos = { id: "caos", label: "CAOS", auth: "none", transport: "http", url: fake.url, profile: "caos" } as ConnectionConfig;
      service = new ConnectionService({ projectDir: root, credentials: { ndxHome }, warn: () => {}, connections: [caos] });
    });

    afterEach(async () => {
      await fake.close();
    });

    it("chips a hand-linked change sync never moved with no state, making no tracker call", async () => {
      expect(await changeItemLink(rexDir(), CHANGE, "WM-9", "link")).toMatchObject({ ok: true });
      expect((await chips()).changes).toEqual({ [CHANGE]: { refs: ["WM-9"], state: null } });
      expect(fake.calls).toEqual([]);
    });

    it("reads the current state once with the profile's readTool, and keeps it for the next open", async () => {
      // A URL the profile's template built reads back as the tracker's id.
      const url = "https://www.notion.so/0123456789abcdef0123456789abcdef";
      expect(await changeItemLink(rexDir(), CHANGE, url, "link")).toMatchObject({ ok: true });
      const first = await liveState();
      expect(first.status).toBe(200);
      expect(await first.json()).toMatchObject({ ref: url, state: "inReview" });
      expect(reads()).toEqual([{ name: "get_work_item", arguments: { workItemId: "01234567-89ab-cdef-0123-456789abcdef" } }]);
      status = "done";
      expect(await (await liveState()).json()).toMatchObject({ state: "inReview" });
      expect(reads()).toHaveLength(1);
      // The read is kept for the row too.
      expect((await chips()).changes[CHANGE]).toMatchObject({ state: "inReview", stateFrom: "read" });
    });

    describe("read on the sync tick", () => {
      const syncTick = async () => (await tick()).json();

      it("records the open change's work item state, which the row shows with its time while loading the chips calls nothing", async () => {
        expect(await changeItemLink(rexDir(), CHANGE, "WM-9", "link")).toMatchObject({ ok: true });
        expect((await chips()).changes).toEqual({ [CHANGE]: { refs: ["WM-9"], state: null } });

        const before = Date.now();
        expect(await syncTick()).toMatchObject({ state: "ran", statesRead: 1 });
        expect(reads()).toEqual([{ name: "get_work_item", arguments: { workItemId: "WM-9" } }]);
        const chip = (await chips()).changes[CHANGE];
        expect(chip).toMatchObject({ refs: ["WM-9"], state: "inReview", stateFrom: "read" });
        expect(Date.parse(chip.stateAt)).toBeGreaterThanOrEqual(before - 1000);

        // Loading the rows again and again reads nothing from the tracker.
        await chips();
        await chips();
        expect(fake.calls).toHaveLength(1);
      });

      it("shows a work item moved in the tracker in its new state after the next tick", async () => {
        expect(await changeItemLink(rexDir(), CHANGE, "WM-9", "link")).toMatchObject({ ok: true });
        await syncTick();
        status = "done";
        expect((await chips()).changes[CHANGE].state).toBe("inReview");
        await syncTick();
        expect((await chips()).changes[CHANGE]).toMatchObject({ state: "done", stateFrom: "read" });
      });

      it("shows the state ndx set after the last read, until a tick reads it again", async () => {
        expect(await changeItemLink(rexDir(), CHANGE, "WM-9", "link")).toMatchObject({ ok: true });
        await syncTick();
        appendTrackerActivity(root, {
          at: new Date(Date.now() + 60_000).toISOString(), event: "pr-opened", rexId: CHANGE, rule: "move", mode: "on",
          requestId: `ndx:ndx:${CHANGE}:pr-opened`, call: { tool: "move_work_item", args: {} }, result: "ok",
        });
        expect((await chips()).changes[CHANGE]).toMatchObject({ state: "readyForReview", stateFrom: "set" });
      });
    });

    it("refuses a change with no link, and one that is not a change", async () => {
      expect((await liveState()).status).toBe(409);
      expect((await liveState(TASK)).status).toBe(404);
      expect(fake.calls).toEqual([]);
    });
  });

  it("answers the state unknown, keeping the ref, while the connection is unreachable", async () => {
    expect(await changeItemLink(rexDir(), CHANGE, "WM-9", "link")).toMatchObject({ ok: true });
    const res = await fetch(`${server.baseUrl}/api/tracker/changes/${CHANGE}/state`, { headers: auth });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ ref: "WM-9", state: null });
    expect(body.problem).toMatch(/caos/);
    expect((await chips()).changes).toEqual({ [CHANGE]: { refs: ["WM-9"], state: null } });
  });

  it("needs a credential, and is off with web.sidecar", async () => {
    expect((await create(CHANGE, {})).status).toBe(401);
    writeFileSync(join(root, ".n-dx.json"), JSON.stringify({ features: { web: { sidecar: false } } }));
    expect((await create(CHANGE)).status).toBe(403);
    expect((await fetch(`${server.baseUrl}/api/tracker/changes`, { headers: auth })).status).toBe(403);
  });
});
