/**
 * Inbox placement routes on a v2 project: the shortlist read, place and
 * propose, through rex's transaction, the execution log and the broadcast.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { tmpdir } from "node:os";
import { createServer, type Server } from "node:http";
import type { ServerContext } from "../../../src/server/types.js";
import { handleRexRoute } from "../../../src/server/routes-rex/index.js";
import type { ChangePlacement } from "../../../src/viewer/views/product-model.js";
import { indexTree, loadPrdModel as loadModel, nodeSpec, resolveStore, specHash, withPrdModelTransaction } from "@n-dx/rex";
import { createHash } from "node:crypto";
import { closeRouteTestServer } from "../../helpers/server-route-test-support.js";

const modelLoads = vi.hoisted(() => vi.fn());
// The text model behind "Draft with the model": rex's real draft, with this answer in place of the vendor.
const placeModel = vi.hoisted(() => vi.fn());
vi.mock("../../../src/server/rex-gateway.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../src/server/rex-gateway.js")>();
  return {
    ...actual,
    loadPrdModel: (...args: Parameters<typeof actual.loadPrdModel>) => {
      modelLoads();
      return actual.loadPrdModel(...args);
    },
    draftChangePlacement: (...[tree, ref, options]: Parameters<typeof actual.draftChangePlacement>) =>
      actual.draftChangePlacement(tree, ref, { ...options, place: placeModel }),
  };
});

const FIXTURE =resolve(__dirname, "../../../../rex/tests/fixtures/v2-tree");
const AREA_ID = "a0000000-0000-4000-8000-000000000001";
const CAPABILITY_ID = "a0000000-0000-4000-8000-000000000002";
const PLACED_CHANGE_ID = "c0000000-0000-4000-8000-000000000001";

async function serve(ctx: ServerContext, frames: unknown[]): Promise<{ server: Server; base: string }> {
  const server = createServer(async (req, res) => {
    if (!(await handleRexRoute(req, res, ctx, (frame) => { frames.push(frame); }))) {
      res.writeHead(404);
      res.end("Not found");
    }
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const addr = server.address();
  return { server, base: `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}/api/rex` };
}

describe("placement routes on a v2 project", () => {
  let tmpDir: string;
  let rexDir: string;
  let server: Server;
  let base: string;
  let frames: unknown[];
  let inboxId: string;

  const send = (path: string, body: unknown) =>
    fetch(`${base}/${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const json = async (res: Response) => ({ status: res.status, body: await res.json() });

  /** The change folder holding `id`'s index.md, relative to changes/. */
  function folderOf(id: string): string | undefined {
    const changes = join(rexDir, "changes");
    const walk = (dir: string): string | undefined => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const path = join(dir, entry.name);
        const index = join(path, "index.md");
        if (existsSync(index) && readFileSync(index, "utf-8").includes(`id: "${id}"`)) return relative(changes, path);
        const nested = walk(path);
        if (nested) return nested;
      }
      return undefined;
    };
    return walk(changes);
  }

  const logEvents = (): Array<Record<string, unknown>> => {
    const path = join(rexDir, "execution-log.jsonl");
    return existsSync(path) ? readFileSync(path, "utf-8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
  };

  beforeEach(async () => {
    frames = [];
    tmpDir = mkdtempSync(join(tmpdir(), "rex-v2-placement-"));
    rexDir = join(tmpDir, ".rex");
    const svDir = join(tmpDir, ".sourcevision");
    mkdirSync(svDir, { recursive: true });
    cpSync(FIXTURE, rexDir, { recursive: true });
    ({ server, base } = await serve({ projectDir: tmpDir, svDir, rexDir, dev: false }, frames));

    const created = await (await send("items", { title: "Pay by card retries a declined card", description: "A shopper retries after a decline." })).json();
    inboxId = created.id;
    frames.length = 0;
  });

  afterEach(async () => {
    await closeRouteTestServer(server);
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("GET placement answers the change and its shortlist, with each candidate's area, statement and criteria", async () => {
    const { status, body } = await json(await fetch(`${base}/changes/${inboxId}/placement`));
    expect(status).toBe(200);
    const placement = body as ChangePlacement;
    expect(placement.layout).toBe("v2");
    expect(placement.change).toEqual({
      id: inboxId,
      title: "Pay by card retries a declined card",
      intent: "A shopper retries after a decline.",
      status: "pending",
      taskCount: 0,
      createdAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
      ageDays: 0,
    });
    expect(["touches", "amends"]).toContain(placement.relation);
    expect(typeof placement.tied).toBe("boolean");
    expect(placement.shortlist[0]).toMatchObject({
      target: CAPABILITY_ID,
      type: "capability",
      title: "Pay by card",
      area: "Checkout",
      statement: "A shopper can pay for a basket with a card.",
      criteria: [{ id: "c1", text: "A valid card is charged once" }, { id: "c2", text: "A declined card shows why" }],
    });
    const top = placement.shortlist[0];
    expect(typeof top.score).toBe("number");
    expect(["strong", "possible", "weak"]).toContain(top.strength);
    expect(Array.isArray(top.reasons)).toBe(true);
    // Rex names the rule behind the relation, and the open change already amending the top candidate.
    expect(placement.relationRule).toBe("the title does not open with an amending verb, and the intent has no Relation line");
    expect(top.amendedBy).toEqual(["CH-1"]);
    // A read writes nothing and tells no one.
    expect(frames).toEqual([]);
  });

  it("GET placement counts a change's tasks and carries its intent", async () => {
    const { body } = await json(await fetch(`${base}/changes/CH-1/placement`));
    expect(body.change).toMatchObject({ id: PLACED_CHANGE_ID, intent: "Shoppers on iPhone abandon at the card form.", status: "in_progress", taskCount: 1 });
  });

  it("GET changes/placements shortlists every awaiting change from one model load", async () => {
    const second = await (await send("items", { title: "Pay by card shows a receipt" })).json();
    modelLoads.mockClear();
    const { status, body } = await json(await fetch(`${base}/changes/placements`));
    expect(status).toBe(200);
    expect(modelLoads).toHaveBeenCalledTimes(1);
    expect(Object.keys(body.placements).sort()).toEqual([inboxId, second.id].sort());
    const single = await json(await fetch(`${base}/changes/${inboxId}/placement`));
    expect(body.placements[inboxId]).toEqual(single.body);
  });

  it("GET changes/placements rows carry the change's age from its createdAt", async () => {
    const createdAt = new Date(Date.now() - 3 * 86_400_000).toISOString();
    await withPrdModelTransaction(rexDir, (model) => {
      (indexTree(model.tree).resolve(inboxId) as { createdAt?: string }).createdAt = createdAt;
      return { tree: model.tree, result: undefined };
    });
    const { body } = await json(await fetch(`${base}/changes/placements`));
    expect(body.placements[inboxId].change).toMatchObject({ createdAt, ageDays: 3 });
  });

  it("POST place touches a capability: clears needsPlacement, leaves the Inbox, logs and broadcasts", async () => {
    expect(folderOf(inboxId)?.split(sep)[0]).toBe("inbox");
    const { status, body } = await json(await send(`changes/${inboxId}/place`, { target: "A1.1", relation: "touches" }));
    expect(status).toBe(200);
    expect(body).toEqual({ change: inboxId, target: CAPABILITY_ID, relation: "touches" });

    const item = await (await resolveStore(rexDir)).getItem(inboxId);
    expect(item?.needsPlacement).toBeUndefined();
    expect(folderOf(inboxId)?.split(sep)[0]).not.toBe("inbox");
    expect(logEvents().at(-1)).toMatchObject({ event: "change_placed", itemId: inboxId });
    // A dashboard placement logs what it always did: no decision fields.
    expect(Object.keys(logEvents().at(-1)!).sort()).toEqual(["detail", "event", "itemId", "timestamp"]);
    expect(frames).toEqual([expect.objectContaining({ type: "rex:prd-changed" })]);
  });

  it("POST place-best places each pair as a touches in one write, logs each and broadcasts once", async () => {
    const second = (await (await send("items", { title: "Gift cards can be refunded", description: "A refund to a gift card." })).json()).id;
    frames.length = 0;
    const { status, body } = await json(await send("changes/place-best", {
      placements: [{ change: inboxId, target: "A1.1" }, { change: second, target: CAPABILITY_ID }],
    }));
    expect(status).toBe(200);
    expect(body.refused).toEqual([]);
    expect(body.placed.map((p: { change: string; target: string }) => [p.change, p.target])).toEqual([[inboxId, CAPABILITY_ID], [second, CAPABILITY_ID]]);
    expect(body.placed[1].changeTitle).toBe("Gift cards can be refunded");
    // The fixture is not a git repository: the placement stands, and the answer says why nothing was committed.
    expect(body.commit).toEqual({ skipped: "the project is not a git repository" });
    const index = indexTree((await loadModel(rexDir)).tree);
    for (const id of [inboxId, second]) {
      expect(index.resolve(id)).toMatchObject({ touches: [CAPABILITY_ID] });
      expect(index.resolve(id)).not.toHaveProperty("needsPlacement");
      expect(folderOf(id)?.split(sep)[0]).not.toBe("inbox");
    }
    expect(logEvents().slice(-2)).toEqual([
      expect.objectContaining({ event: "change_placed", itemId: inboxId, detail: `touches ${CAPABILITY_ID} (via web, best guess)` }),
      expect.objectContaining({ event: "change_placed", itemId: second }),
    ]);
    expect(frames).toEqual([expect.objectContaining({ type: "rex:prd-changed" })]);
  });

  it("POST place-best reports a refused pair and still writes the rest", async () => {
    const { status, body } = await json(await send("changes/place-best", {
      placements: [{ change: "no-such-change", target: CAPABILITY_ID }, { change: inboxId, target: CAPABILITY_ID }],
    }));
    expect(status).toBe(200);
    expect(body.refused).toEqual([expect.objectContaining({ change: "no-such-change", target: CAPABILITY_ID, kind: "no-such-change" })]);
    expect(body.placed).toEqual([expect.objectContaining({ change: inboxId, target: CAPABILITY_ID })]);
    expect(folderOf(inboxId)?.split(sep)[0]).not.toBe("inbox");
  });

  it("POST place-best writes nothing, and does not broadcast, when every pair is refused", async () => {
    const before = logEvents().length;
    const { status, body } = await json(await send("changes/place-best", { placements: [{ change: inboxId, target: "no-such-node" }] }));
    expect(status).toBe(200);
    expect(body.placed).toEqual([]);
    expect(body.refused).toHaveLength(1);
    expect(folderOf(inboxId)?.split(sep)[0]).toBe("inbox");
    expect(logEvents()).toHaveLength(before);
    expect(frames).toEqual([]);
  });

  it.each([
    ["no placements", {}],
    ["an empty list", { placements: [] }],
    ["a pair without a target", { placements: [{ change: "x" }] }],
    ["a non-string change", { placements: [{ change: 1, target: "t" }] }],
  ])("POST place-best answers 400 for %s", async (_label, payload) => {
    const res = await send("changes/place-best", payload);
    expect(res.status).toBe(400);
    expect(folderOf(inboxId)?.split(sep)[0]).toBe("inbox");
  });

  it("POST unplace takes back a touches: the change returns to the Inbox, logs and broadcasts", async () => {
    await send(`changes/${inboxId}/place`, { target: CAPABILITY_ID, relation: "touches" });
    frames.length = 0;
    const { status, body } = await json(await send(`changes/${inboxId}/unplace`, { target: CAPABILITY_ID }));
    expect(status).toBe(200);
    expect(body).toEqual({ change: inboxId, target: CAPABILITY_ID });

    const item = await (await resolveStore(rexDir)).getItem(inboxId);
    expect(item?.needsPlacement).toBe(true);
    expect(item?.touches ?? []).toEqual([]);
    expect(logEvents().at(-1)).toMatchObject({ event: "change_unplaced", itemId: inboxId });
    expect(frames).toEqual([expect.objectContaining({ type: "rex:prd-changed" })]);
  });

  it("POST unplace refuses a node the change does not touch, and a body with no target, writing nothing", async () => {
    const refused = await json(await send(`changes/${inboxId}/unplace`, { target: CAPABILITY_ID }));
    expect(refused.status).toBe(422);
    expect(refused.body.kind).toBe("not-touched");
    expect((await json(await send(`changes/${inboxId}/unplace`, {}))).status).toBe(400);
    expect((await json(await send(`changes/nope/unplace`, { target: CAPABILITY_ID }))).status).toBe(404);
    expect(frames).toEqual([]);
  });

  it("POST unplace refuses a cancelled change with change-not-open, writing nothing", async () => {
    await send(`changes/${inboxId}/place`, { target: CAPABILITY_ID, relation: "touches" });
    await withPrdModelTransaction(rexDir, ({ tree }) => {
      indexTree(tree).resolve(inboxId)!.status = "cancelled";
      return { tree, result: undefined };
    });
    frames.length = 0;
    const before = indexTree((await loadModel(rexDir)).tree).resolve(inboxId)!;
    const refused = await json(await send(`changes/${inboxId}/unplace`, { target: CAPABILITY_ID }));
    expect(refused).toMatchObject({ status: 422, body: { kind: "change-not-open" } });
    const after = indexTree((await loadModel(rexDir)).tree).resolve(inboxId)!;
    expect({ touches: after.touches, needsPlacement: after.needsPlacement }).toEqual({ touches: before.touches, needsPlacement: before.needsPlacement });
    expect(after.touches).toEqual([CAPABILITY_ID]);
    expect(frames).toEqual([]);
  });

  it("POST place amends a capability with a criteria delta", async () => {
    const { status, body } = await json(await send(`changes/${inboxId}/place`, {
      target: CAPABILITY_ID,
      relation: "amends",
      criteria: { add: [{ id: "c3", text: "A declined card can be retried" }] },
    }));
    expect(status).toBe(200);
    expect(body).toEqual({ change: inboxId, target: CAPABILITY_ID, relation: "amends" });
  });

  it("POST propose records a new capability under an area and leaves the Inbox", async () => {
    const { status, body } = await json(await send(`changes/${inboxId}/propose`, {
      type: "capability",
      under: AREA_ID,
      title: "Retry a declined card",
      proposed: "A shopper can retry a declined card without refilling the form.",
    }));
    expect(status).toBe(200);
    expect(body.change).toBe(inboxId);
    expect(body.proposed).toMatchObject({ under: AREA_ID, title: "Retry a declined card", type: "capability" });
    expect(typeof body.proposed.target).toBe("string");

    const item = await (await resolveStore(rexDir)).getItem(inboxId);
    expect(item?.needsPlacement).toBeUndefined();
    expect(folderOf(inboxId)?.split(sep)[0]).not.toBe("inbox");
    expect(logEvents().at(-1)).toMatchObject({ event: "change_proposed", itemId: inboxId });
    expect(Object.keys(logEvents().at(-1)!).sort()).toEqual(["detail", "event", "itemId", "timestamp"]);
    expect(frames).toEqual([expect.objectContaining({ type: "rex:prd-changed" })]);
  });

  /** Rex's refusals reach the caller as 422 with its plain message and kind, and write nothing. */
  const refusals: Array<[string, () => [string, unknown], string]> = [
    ["not-a-target", () => [`changes/${inboxId}/place`, { target: AREA_ID }], "is not a live capability or constraint"],
    ["content-needs-amends", () => [`changes/${inboxId}/place`, { target: CAPABILITY_ID, relation: "touches", proposed: "x" }], "relation amends"],
    ["nothing-to-modify", () => [`changes/${inboxId}/place`, { target: CAPABILITY_ID, relation: "amends" }], "Cannot place change"],
    ["already-amends", () => [`changes/${PLACED_CHANGE_ID}/place`, { target: CAPABILITY_ID, relation: "touches" }], "already amends"],
    ["not-an-area", () => [`changes/${inboxId}/propose`, { type: "capability", under: CAPABILITY_ID, title: "New", proposed: "x" }], "is not a live area"],
    ["empty-title", () => [`changes/${inboxId}/propose`, { type: "capability", under: AREA_ID, title: "  " }], "needs a title"],
  ];

  it.each(refusals)("POST answers %s as 422 with its plain message and kind", async (kind, request, text) => {
    const [path, body] = request();
    const before = readFileSync(join(rexDir, "execution-log.jsonl"), "utf-8");
    const res = await json(await send(path, body));
    expect(res.status).toBe(422);
    expect(res.body.kind).toBe(kind);
    expect(res.body.error).toContain(text);
    // The plain wording: no MCP tool names.
    expect(res.body.error).not.toContain("get_product");
    expect(readFileSync(join(rexDir, "execution-log.jsonl"), "utf-8")).toBe(before);
    expect(frames).toEqual([]);
  });

  it("POST propose answers already-proposed for a repeat proposal", async () => {
    const proposal = { type: "capability", under: AREA_ID, title: "Retry a declined card", proposed: "A shopper can retry." };
    expect((await send(`changes/${inboxId}/propose`, proposal)).status).toBe(200);
    const res = await json(await send(`changes/${inboxId}/propose`, proposal));
    expect(res).toMatchObject({ status: 422, body: { kind: "already-proposed" } });
  });

  /** Mark `id` completed and applied, keeping needsPlacement: migrated history. */
  const markApplied = (id: string) =>
    withPrdModelTransaction(rexDir, ({ tree }) => {
      Object.assign(indexTree(tree).resolve(id)!, { status: "completed", completedAt: "2026-10-05T12:00:00.000Z", appliedAt: "2026-10-05T12:00:00.000Z" });
      return { tree, result: undefined };
    });

  it("lists an applied unplaced change with its appliedAt and a shortlist, until it is placed", async () => {
    await markApplied(inboxId);
    const read = async () => ({
      rows: (await json(await fetch(`${base}/changes`))).body.changes as Array<Record<string, unknown>>,
      placements: (await json(await fetch(`${base}/changes/placements`))).body.placements as Record<string, unknown>,
    });
    let { rows, placements } = await read();
    expect(rows.find((r) => r.id === inboxId)).toMatchObject({ appliedAt: "2026-10-05T12:00:00.000Z", needsPlacement: true });
    expect(rows.find((r) => r.id === inboxId)).not.toHaveProperty("awaitsPlacement");
    expect(Object.keys(placements)).toEqual([inboxId]);

    await send(`changes/${inboxId}/place`, { target: CAPABILITY_ID, relation: "touches" });
    ({ rows, placements } = await read());
    expect(rows.find((r) => r.id === inboxId)).not.toHaveProperty("needsPlacement");
    expect(placements).toEqual({});
  });

  it("POST place touches an applied Inbox change: clears needsPlacement and leaves the Inbox", async () => {
    await markApplied(inboxId);
    expect(folderOf(inboxId)?.split(sep)[0]).toBe("inbox");
    const res = await json(await send(`changes/${inboxId}/place`, { target: CAPABILITY_ID, relation: "touches" }));
    expect(res).toEqual({ status: 200, body: { change: inboxId, target: CAPABILITY_ID, relation: "touches" } });
    expect(folderOf(inboxId)?.split(sep)[0]).not.toBe("inbox");
    const placed = indexTree((await loadModel(rexDir)).tree).resolve(inboxId)!;
    expect(placed).toMatchObject({ touches: [CAPABILITY_ID], appliedAt: "2026-10-05T12:00:00.000Z" });
    expect(placed).not.toHaveProperty("needsPlacement");
  });

  it("POST place answers applied-change-amends for amends on an applied change", async () => {
    await markApplied(inboxId);
    const res = await json(await send(`changes/${inboxId}/place`, { target: CAPABILITY_ID, relation: "amends", proposed: "x" }));
    expect(res).toMatchObject({ status: 422, body: { kind: "applied-change-amends", error: expect.stringContaining("Place it with touches.") } });
  });

  it("POST place answers change-not-open for a cancelled change", async () => {
    const statePath = join(rexDir, "changes", "add-apple-pay", "state.yaml");
    writeFileSync(statePath, readFileSync(statePath, "utf-8").replace('    status: "in_progress"\n', '    status: "cancelled"\n'));
    const res = await json(await send(`changes/${PLACED_CHANGE_ID}/place`, { target: CAPABILITY_ID, relation: "touches" }));
    expect(res).toMatchObject({ status: 422, body: { kind: "change-not-open" } });
  });

  it.each([
    ["GET placement", () => fetch(`${base}/changes/no-such-change/placement`)],
    ["POST place", () => send("changes/no-such-change/place", { target: CAPABILITY_ID })],
    ["POST propose", () => send("changes/no-such-change/propose", { type: "capability", under: AREA_ID, title: "New" })],
  ])("%s answers 404 for an unknown change", async (_label, request) => {
    const res = await json(await request());
    expect(res.status).toBe(404);
    expect(res.body.error).toContain("No live change");
  });

  it.each([
    ["place", { relation: "touches" }, "target"],
    ["place", { target: CAPABILITY_ID, relation: "sideways" }, "relation"],
    ["place", { target: CAPABILITY_ID, criteria: { add: "c3" } }, "criteria"],
    ["propose", { type: "area", under: AREA_ID, title: "New" }, "type"],
    ["propose", { type: "capability", title: "New" }, "under"],
  ])("POST %s answers 400 for a malformed body", async (action, body, field) => {
    const res = await json(await send(`changes/${inboxId}/${action}`, body));
    expect(res.status).toBe(400);
    expect(res.body.error).toContain(field);
    expect(frames).toEqual([]);
  });

  describe("POST placement/draft (rex.placementDraft)", () => {
    /** Every file under .rex, by path: a draft must leave all of them as they were. */
    const snapshot = (): Record<string, string> => {
      const out: Record<string, string> = {};
      const walk = (dir: string): void => {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
          const path = join(dir, entry.name);
          if (entry.isDirectory()) walk(path);
          else out[relative(rexDir, path)] = readFileSync(path, "utf-8");
        }
      };
      walk(rexDir);
      return out;
    };
    const enable = (on: boolean) =>
      writeFileSync(join(tmpDir, ".n-dx.json"), JSON.stringify({ features: { rex: { placementDraft: on } } }));
    const draft = (id = inboxId) => send(`changes/${id}/placement/draft`, {});

    beforeEach(() => { placeModel.mockReset(); });

    it.each([
      ["off", () => enable(false)],
      ["unreadable", () => writeFileSync(join(tmpDir, ".n-dx.json"), "{ not json")],
    ])("refuses 403 naming the toggle when it is %s, and asks no model", async (_label, arrange) => {
      arrange();
      const before = snapshot();
      const res = await json(await draft());
      expect(res.status).toBe(403);
      expect(res.body).toMatchObject({ feature: "rex.placementDraft", kind: "feature_disabled" });
      expect(res.body.error).toContain("rex.placementDraft");
      expect(placeModel).not.toHaveBeenCalled();
      expect(snapshot()).toEqual(before);
    });

    it("asks the model with nothing stored, since the toggle is on by default", async () => {
      placeModel.mockResolvedValue(CAPABILITY_ID);
      const { status } = await json(await draft());
      expect(status).toBe(200);
      expect(placeModel).toHaveBeenCalledTimes(1);
    });

    it("answers the model's pick with the enriched shortlist when on, writing nothing", async () => {
      enable(true);
      placeModel.mockResolvedValue(CAPABILITY_ID);
      const before = snapshot();
      const { status, body } = await json(await draft());
      expect(status).toBe(200);
      expect(body).toMatchObject({ layout: "v2", change: inboxId, pick: CAPABILITY_ID, warnings: [] });
      expect(body.shortlist[0]).toMatchObject({ target: CAPABILITY_ID, title: "Pay by card", area: "Checkout" });
      expect(body).not.toHaveProperty("proposal");
      expect(placeModel).toHaveBeenCalledTimes(1);
      expect(snapshot()).toEqual(before);
      expect(frames).toEqual([]);
    });

    it("answers the model's proposal as the body /propose takes, writing nothing", async () => {
      enable(true);
      placeModel.mockResolvedValue({ propose: {
        target: "ignored", delta: "added", type: "capability", under: AREA_ID, title: "Retry a declined card",
        summary: "Add declined-card retry",
        proposed: "A shopper can retry a declined card.", criteria: { add: [{ id: "c1", text: "A retry charges once" }] },
      } });
      const before = snapshot();
      const { status, body } = await json(await draft());
      expect(status).toBe(200);
      expect(body.warnings).toEqual([]);
      expect(body.proposal).toEqual({
        type: "capability", under: AREA_ID, title: "Retry a declined card", summary: "Add declined-card retry",
        proposed: "A shopper can retry a declined card.", criteria: { add: [{ id: "c1", text: "A retry charges once" }] },
      });
      expect(body).not.toHaveProperty("pick");
      expect(snapshot()).toEqual(before);
    });

    it("answers 404 for an unknown change and 422 for an applied one when on", async () => {
      enable(true);
      expect((await draft("no-such-change")).status).toBe(404);
      await markApplied(inboxId);
      expect(await json(await draft())).toMatchObject({ status: 422, body: { kind: "applied-change-amends" } });
    });
  });

  describe("POST placement/check", () => {
    /** One hash over every file under the rex directory, the execution log included. */
    const treeHash = (): string => {
      const hash = createHash("sha256");
      const walk = (dir: string): void => {
        for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
          const path = join(dir, entry.name);
          if (entry.isDirectory()) walk(path);
          else hash.update(relative(rexDir, path)).update("\0").update(readFileSync(path)).update("\0");
        }
      };
      walk(rexDir);
      return hash.digest("hex");
    };
    const check = (body: unknown, change = inboxId) => send(`changes/${change}/placement/check`, body);

    it("dry-runs an amends placement with a criteria delta: the target's spec hash, and nothing written", async () => {
      const before = treeHash();
      const { status, body } = await json(await check({ target: "A1.1", relation: "amends", criteria: { add: [{ id: "c3", text: "A declined card can be retried" }] } }));
      expect(status).toBe(200);
      const { tree } = await loadModel(rexDir);
      const capability = indexTree(tree).resolve(CAPABILITY_ID)!;
      expect(body).toEqual({
        layout: "v2",
        change: inboxId,
        check: {
          ok: true, action: "place", target: CAPABILITY_ID, title: "Pay by card", relation: "amends",
          base: specHash(nodeSpec(capability)), warnings: [],
        },
      });
      expect(treeHash()).toBe(before);
      expect(frames).toEqual([]);
    });

    it("dry-runs a proposal and a touches placement, writing nothing", async () => {
      const before = treeHash();
      const proposed = await json(await check({ propose: { type: "capability", under: AREA_ID, title: "Retry a declined card", proposed: "A shopper retries." } }));
      expect(proposed.body.check).toEqual({ ok: true, action: "propose", type: "capability", under: AREA_ID, title: "Retry a declined card", warnings: [] });
      const touched = await json(await check({ target: CAPABILITY_ID, relation: "touches" }));
      expect(touched.body.check).toEqual({ ok: true, action: "place", target: CAPABILITY_ID, title: "Pay by card", relation: "touches", warnings: [] });
      expect(treeHash()).toBe(before);
    });

    it("answers rex's refusal kind and message as the dry run, writing nothing", async () => {
      const before = treeHash();
      const { status, body } = await json(await check({ target: CAPABILITY_ID, relation: "amends" }));
      expect(status).toBe(200);
      expect(body.check).toMatchObject({ ok: false, kind: "nothing-to-modify", error: expect.stringContaining("Cannot place change") });
      expect(treeHash()).toBe(before);
    });

    it("answers 400 for an unreadable body and 404 for an unknown change", async () => {
      expect((await check({ relation: "amends" })).status).toBe(400);
      expect((await check({ target: CAPABILITY_ID, propose: { type: "capability", under: AREA_ID, title: "x" } })).status).toBe(400);
      expect((await check({ target: CAPABILITY_ID }, "no-such-change")).status).toBe(404);
    });
  });
});

describe("placement routes on a v1 project", () => {
  let tmpDir: string;
  let server: Server;
  let base: string;

  beforeEach(async () => {
    tmpDir = mkdtempSync(join(tmpdir(), "rex-v1-placement-"));
    const rexDir = join(tmpDir, ".rex");
    const svDir = join(tmpDir, ".sourcevision");
    mkdirSync(join(rexDir, "prd_tree"), { recursive: true });
    mkdirSync(svDir, { recursive: true });
    ({ server, base } = await serve({ projectDir: tmpDir, svDir, rexDir, dev: false }, []));
  });

  afterEach(async () => {
    await closeRouteTestServer(server);
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("GET changes/placements keeps its refusal: 409 naming v1", async () => {
    const res = await fetch(`${base}/changes/placements`);
    expect(res.status).toBe(409);
    expect((await res.json()).error).toContain("v1");
    expect(existsSync(join(tmpDir, ".rex", "product"))).toBe(false);
  });

  it.each([
    ["GET", "placement", undefined],
    ["POST", "place", { target: CAPABILITY_ID }],
    ["POST", "propose", { type: "capability", under: AREA_ID, title: "New" }],
    ["POST", "placement/check", { target: CAPABILITY_ID }],
  ])("%s %s answers 409 and writes nothing", async (method, action, body) => {
    const res = await fetch(`${base}/changes/${PLACED_CHANGE_ID}/${action}`, {
      method,
      ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
    });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toContain("v1");
    expect(existsSync(join(tmpDir, ".rex", "product"))).toBe(false);
  });
});
