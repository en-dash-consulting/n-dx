/**
 * Areas for the product map, from Plan's split button.
 *
 *   POST /api/rex/product/areas/scan → { layout: "v2", mode, scan, added }
 *   GET  /api/rex/product/areas/scan?offset=10 → a read-only review page
 *   POST /api/rex/product/areas      → { layout: "v2", added, skipped }
 *
 * The scan is rex's `scanForAreas`: rules only, no model call, read from the
 * sourcevision analysis on disk or, without one, the folders. `rex.areaScan`
 * decides what the scan route does with the result: `propose` (the default)
 * returns it and writes nothing, and the viewer posts the areas the operator
 * keeps to the second route; `write` adds them in the same request.
 *
 * The second route is also "New area": one area typed by hand. Both writes
 * are rex's `addAreas` inside rex's v2 transaction, so each area lands with
 * the seed capability a change is placed on. A v1 tree answers 409.
 */

import type { IncomingMessage, ServerResponse } from "node:http";
import type { ServerContext } from "../types.js";
import type { WebSocketBroadcaster } from "../websocket.js";
import { jsonResponse, errorResponse, readBody, errorMessage } from "../response-utils.js";
import { appendLog } from "./rex-route-helpers.js";
import { prdLayout, loadPrdModel, withPrdModelTransaction, scanForAreas, addAreas } from "../rex-gateway.js";
import { readAreaScanMode, type AreaScanMode } from "../routes-rex-settings.js";

type AreaScan = Awaited<ReturnType<typeof scanForAreas>>;
type AddedAreas = ReturnType<typeof addAreas>["added"];
type SkippedAreas = ReturnType<typeof addAreas>["skipped"];

/** `POST product/areas/scan`. `added` is empty in `propose` mode. */
export interface AreaScanResponse {
  layout: "v2";
  mode: AreaScanMode;
  scan: AreaScan;
  added: AddedAreas;
}

/** `POST product/areas`. */
export interface AddAreasResponse {
  layout: "v2";
  added: AddedAreas;
  skipped: SkippedAreas;
}

const V1_REFUSAL = "This project's PRD uses the v1 layout, which has no product map to add areas to. Migrate it first.";
/** A scan proposes at most ten; the slack is for a hand-edited request, not a bulk import. */
const MAX_AREAS_PER_REQUEST = 25;
const MAX_TITLE_LENGTH = 120;
const MAX_SUMMARY_LENGTH = 2000;
const SCAN_LIMITS = { title: MAX_TITLE_LENGTH, summary: MAX_SUMMARY_LENGTH };

interface AreaInput {
  title: string;
  summary?: string;
}

function parseAreasBody(raw: string): { areas: AreaInput[]; source: string } | string {
  let body: { areas?: unknown; source?: unknown };
  try {
    body = JSON.parse(raw);
  } catch {
    return "Request body must be JSON.";
  }
  if (!body || !Array.isArray(body.areas) || body.areas.length === 0) return "Missing required field: areas";
  if (body.areas.length > MAX_AREAS_PER_REQUEST) return `At most ${MAX_AREAS_PER_REQUEST} areas can be added at once.`;
  const areas: AreaInput[] = [];
  for (const entry of body.areas as { title?: unknown; summary?: unknown }[]) {
    if (!entry || typeof entry.title !== "string" || !entry.title.trim()) return "Every area needs a title.";
    if (entry.title.length > MAX_TITLE_LENGTH) return `An area title can be at most ${MAX_TITLE_LENGTH} characters.`;
    if (entry.summary !== undefined && typeof entry.summary !== "string") return "An area summary must be text.";
    if (typeof entry.summary === "string" && entry.summary.length > MAX_SUMMARY_LENGTH) {
      return `An area summary can be at most ${MAX_SUMMARY_LENGTH} characters.`;
    }
    areas.push({ title: entry.title, ...(entry.summary?.trim() ? { summary: entry.summary } : {}) });
  }
  return { areas, source: body.source === "scan" ? "area-scan" : "dashboard" };
}

/** 409 for a refusal the operator can act on (the lock names its holder), else 500. */
function failure(res: ServerResponse, err: unknown): void {
  const message = errorMessage(err);
  errorResponse(res, message.includes("Could not acquire PRD lock") ? 409 : 500, message);
}

function announce(ctx: ServerContext, broadcast: WebSocketBroadcaster | undefined, added: AddedAreas, detail: string): void {
  if (added.length === 0) return;
  const timestamp = new Date().toISOString();
  for (const area of added) appendLog(ctx, { timestamp, event: "product_area_added", itemId: area.id, detail });
  broadcast?.({ type: "rex:prd-changed", timestamp });
}

async function handleScan(
  res: ServerResponse,
  ctx: ServerContext,
  broadcast?: WebSocketBroadcaster,
  reviewOffset?: number,
): Promise<boolean> {
  if ((await prdLayout(ctx.rexDir)) !== "v2") {
    errorResponse(res, 409, V1_REFUSAL);
    return true;
  }
  const mode = reviewOffset === undefined ? readAreaScanMode(ctx.projectDir) : "propose";
  try {
    if (mode === "propose") {
      const model = await loadPrdModel(ctx.rexDir);
      const scan = await scanForAreas(ctx.projectDir, model.tree.product, { offset: reviewOffset ?? 0, limits: SCAN_LIMITS });
      jsonResponse(res, 200, { layout: "v2", mode, scan, added: [] } satisfies AreaScanResponse);
      return true;
    }
    // Scanned under the lock, against the tree the write lands on: a second
    // scan started meanwhile waits and then finds these areas already there.
    const { result } = await withPrdModelTransaction(ctx.rexDir, async (model) => {
      const scan = await scanForAreas(ctx.projectDir, model.tree.product, { limits: SCAN_LIMITS });
      const { tree, added } = addAreas(model.tree, scan.areas.map((a) => ({ title: a.title, summary: a.summary, source: "area-scan" })));
      return { tree, result: { scan, added } };
    });
    announce(ctx, broadcast, result.added, "scan");
    jsonResponse(res, 200, { layout: "v2", mode, scan: result.scan, added: result.added } satisfies AreaScanResponse);
  } catch (err) {
    failure(res, err);
  }
  return true;
}

async function handleAdd(req: IncomingMessage, res: ServerResponse, ctx: ServerContext, broadcast?: WebSocketBroadcaster): Promise<boolean> {
  const parsed = parseAreasBody(await readBody(req, res));
  if (typeof parsed === "string") {
    errorResponse(res, 400, parsed);
    return true;
  }
  if ((await prdLayout(ctx.rexDir)) !== "v2") {
    errorResponse(res, 409, V1_REFUSAL);
    return true;
  }
  try {
    const { result } = await withPrdModelTransaction(ctx.rexDir, (model) => {
      const { tree, added, skipped } = addAreas(model.tree, parsed.areas.map((a) => ({ ...a, source: parsed.source })));
      return { tree, result: { added, skipped } };
    });
    // One area by hand that the map already has: say so, rather than answer 200 having added nothing.
    if (result.added.length === 0 && parsed.areas.length === 1 && result.skipped[0]?.reason === "duplicate") {
      errorResponse(res, 409, `The product map already has an area named "${result.skipped[0].title}".`);
      return true;
    }
    announce(ctx, broadcast, result.added, parsed.source);
    jsonResponse(res, 200, { layout: "v2", added: result.added, skipped: result.skipped } satisfies AddAreasResponse);
  } catch (err) {
    failure(res, err);
  }
  return true;
}

/** Handle the two area routes. Returns false when the path is neither. */
export function routeProductAreas(
  path: string,
  method: string,
  req: IncomingMessage,
  res: ServerResponse,
  ctx: ServerContext,
  broadcast?: WebSocketBroadcaster,
): boolean | Promise<boolean> {
  if (method === "GET" && path === "product/areas/scan") {
    const rawOffset = new URLSearchParams(req.url?.split("?")[1]).get("offset") ?? "0";
    const offset = Number(rawOffset);
    if (!/^\d+$/.test(rawOffset) || !Number.isSafeInteger(offset)) {
      errorResponse(res, 400, "The area scan offset must be a non-negative integer.");
      return true;
    }
    return handleScan(res, ctx, undefined, offset);
  }
  if (method !== "POST") return false;
  if (path === "product/areas/scan") return handleScan(res, ctx, broadcast);
  if (path === "product/areas") return handleAdd(req, res, ctx, broadcast);
  return false;
}
