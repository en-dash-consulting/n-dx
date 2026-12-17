/**
 * Rex API routes — CRUD for PRD items, tree stats, next task, and log entries.
 *
 * All endpoints are under /api/rex/.
 *
 * This module is the entry point for rex routing. It delegates to focused
 * sub-modules for each domain area:
 *
 *   reads.ts        — PRD read routes (prd, stats, dashboard, next, log)
 *   impact.ts       — Per-item impact tags (size, file kinds, security, essential)
 *   product.ts      — v2 product reads (product, changes, capability) and the capability edit POST
 *   product-areas.ts — v2 areas for the product map: the code scan and New area
 *   placement.ts    — v2 Inbox placement: a change's shortlist, place and propose
 *   people.ts       — Known people (git authors, stewards) and the current user, for the assignee picker
 *   apply.ts        — v2 Apply of a change awaiting apply: preview, then apply
 *   items.ts        — Item CRUD (add, get, patch, bulk, merge, delete)
 *   requirements.ts — Requirements CRUD, coverage, traceability
 *   prune.ts        — Prune preview and execution
 *   refinements.ts  — Apply Ask-panel PRD refinements under the store lock
 *   restore.ts      — List and restore PRD tree snapshots (undo for reorganize/prune/reshape/fix)
 *   ../routes-rex-analysis.ts — Analysis, proposals, smart-add, batch-import
 *   execution.ts    — Epic-by-epic execution, pause/resume, shutdown
 *   health.ts       — Health score and reorganization proposals
 *   rex-route-helpers.ts — Route-level helpers (load/save PRD, appendLog, etc.)
 */

import type { IncomingMessage, ServerResponse } from "node:http";
import type { ServerContext } from "../types.js";
import type { WebSocketBroadcaster } from "../websocket.js";

import { routePrdReads } from "./reads.js";
import { routeImpact } from "./impact.js";
import { routeProductReads, routeProductEdit } from "./product.js";
import { routeProductAreas } from "./product-areas.js";
import { routePlacement } from "./placement.js";
import { routePeople } from "./people.js";
import { routeApply } from "./apply.js";
import { routeItems } from "./items.js";
import { routeItemRequirements, routeRequirementsAnalytics } from "./requirements.js";
import { routePrune } from "./prune.js";
import { routeRefinements } from "./refinements.js";
import { routeRestore } from "./restore.js";
import { routeProposals } from "../routes-rex-analysis.js";
import { routeExecution } from "./execution.js";
import { routeHealthReorganize } from "./health.js";

const REX_PREFIX = "/api/rex/";

/**
 * Handle Rex API requests. Returns true if the request was handled.
 *
 * Delegates to focused sub-routers for each domain area:
 * - PRD reads (prd, stats, dashboard, next, log)
 * - Item CRUD (add, get, patch, bulk, merge)
 * - Requirements (item requirements CRUD, coverage, traceability)
 * - Prune (preview, execute)
 * - Refinements (apply accepted Ask-panel PRD refinements)
 * - Restore (list snapshots, restore from one)
 * - Proposals (analyze, proposals, smart-add, batch-import)
 * - Execution (epic-by-epic, status, pause, resume)
 * - Health & reorganize (health score, proposals, apply)
 */
export function handleRexRoute(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: ServerContext,
  broadcast?: WebSocketBroadcaster,
): boolean | Promise<boolean> {
  const url = req.url || "/";
  const method = req.method || "GET";

  if (!url.startsWith(REX_PREFIX)) return false;

  const fullPath = url.slice(REX_PREFIX.length);
  const qIdx = fullPath.indexOf("?");
  const path = qIdx === -1 ? fullPath : fullPath.slice(0, qIdx);

  // Try each sub-router in turn. The first to return non-false wins.
  const prdResult = routePrdReads(url, path, method, res, ctx);
  if (prdResult !== false) return prdResult;

  if (routeImpact(path, method, res, ctx)) return true;

  const productResult = routeProductReads(path, method, res, ctx);
  if (productResult !== false) return productResult;

  const peopleResult = routePeople(path, method, res, ctx);
  if (peopleResult !== false) return peopleResult;

  const productEditResult = routeProductEdit(path, method, req, res, ctx, broadcast);
  if (productEditResult !== false) return productEditResult;

  const productAreasResult = routeProductAreas(path, method, req, res, ctx, broadcast);
  if (productAreasResult !== false) return productAreasResult;

  const placementResult = routePlacement(path, method, req, res, ctx, broadcast);
  if (placementResult !== false) return placementResult;

  const applyResult = routeApply(path, method, req, res, ctx, broadcast);
  if (applyResult !== false) return applyResult;

  const itemsResult = routeItems(path, method, req, res, ctx, broadcast, routeItemRequirements);
  if (itemsResult !== false) return itemsResult;

  const reqAnalyticsResult = routeRequirementsAnalytics(path, method, res, ctx);
  if (reqAnalyticsResult !== false) return reqAnalyticsResult;

  const pruneResult = routePrune(path, method, req, res, ctx, broadcast);
  if (pruneResult !== false) return pruneResult;

  const refinementResult = routeRefinements(path, method, req, res, ctx, broadcast);
  if (refinementResult !== false) return refinementResult;

  const restoreResult = routeRestore(path, method, req, res, ctx, broadcast);
  if (restoreResult !== false) return restoreResult;

  const proposalResult = routeProposals(path, method, req, res, ctx, broadcast);
  if (proposalResult !== false) return proposalResult;

  const execResult = routeExecution(path, method, req, res, ctx, broadcast);
  if (execResult !== false) return execResult;

  const healthResult = routeHealthReorganize(path, method, req, res, ctx, broadcast);
  if (healthResult !== false) return healthResult;

  return false;
}

// Re-export shutdown for use by start.ts
export { rexExecutionsInFlight, shutdownRexExecution } from "./execution.js";
export type { ShutdownRexResult } from "./execution.js";
