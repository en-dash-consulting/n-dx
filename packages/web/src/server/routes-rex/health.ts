import { checkBranchGuard } from "../rex-gateway.js";
/**
 * Health and reorganize routes: structure health score, reorganization proposals.
 */

import type { IncomingMessage, ServerResponse } from "node:http";
import type { ServerContext } from "../types.js";
import { jsonResponse, errorResponse, readBody } from "../response-utils.js";
import type { WebSocketBroadcaster } from "../websocket.js";
import { refreshPRDCache } from "../prd-io.js";
import { resolveStore, isChangeLayerStore, prdLayout, findItem, type PRDItem } from "../rex-gateway.js";
import { itemTypeOf } from "../../shared/index.js";
import { dashboardBranchRefusal, loadPRDOr404 } from "./rex-route-helpers.js";

import {
  computeHealthScore,
  detectReorganizations,
  applyProposals,
  applyReshape,
  type ReshapeProposal,
} from "../rex-gateway.js";

/**
 * A move as the Reorganize panel draws it: the item, the parent it leaves and
 * the parent it joins, by id and title. A null parent is the top level.
 */
export interface ProposalMove {
  itemId: string;
  itemTitle: string;
  itemType: string;
  fromParentId: string | null;
  fromParentTitle: string | null;
  toParentId: string | null;
  toParentTitle: string | null;
}

/**
 * Describe moving `itemId` under `targetId` (null or empty: the top level).
 * The current parent is read from the tree, so a structural move and an LLM
 * reparent resolve it the same way. Null when the item is not in the tree,
 * or when the target names no item: an LLM reparent can name a parent the PRD
 * does not hold, rex's move refuses it, and the panel must not draw it as a
 * placement, so it falls back to the proposal's reason text.
 */
export function describeMove(items: PRDItem[], itemId: string, targetId: string | null): ProposalMove | null {
  const entry = findItem(items, itemId);
  if (!entry) return null;
  const from = entry.parents[entry.parents.length - 1] ?? null;
  // An empty id is the top level: rex's move treats any falsy parent as root.
  const toParentId = targetId || null;
  const to = toParentId ? findItem(items, toParentId)?.item ?? null : null;
  if (toParentId && !to) return null;
  return {
    itemId,
    itemTitle: entry.item.title,
    itemType: itemTypeOf(entry.item),
    fromParentId: from?.id ?? null,
    fromParentTitle: from?.title ?? null,
    toParentId,
    toParentTitle: to?.title ?? null,
  };
}

/** Health and reorganize routes. */
export function routeHealthReorganize(
  path: string, method: string,
  req: IncomingMessage, res: ServerResponse, ctx: ServerContext,
  broadcast?: WebSocketBroadcaster,
): boolean | Promise<boolean> {
  // GET /api/rex/health — structure health score
  if (path === "health" && method === "GET") {
    const doc = loadPRDOr404(ctx, res);
    if (!doc) return true;
    const health = computeHealthScore(doc.items);
    jsonResponse(res, 200, health);
    return true;
  }

  // GET /api/rex/reorganize — detect reorganization proposals
  // Query params: mode=fast|full (default: fast)
  if (path === "reorganize" && method === "GET") {
    return (async () => {
      const doc = loadPRDOr404(ctx, res);
      if (!doc) return true;
      if (doc.items.length === 0) {
        jsonResponse(res, 200, { structural: { proposals: [], stats: {} }, llm: [] });
        return true;
      }

      const urlObj = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
      const mode = urlObj.searchParams.get("mode") ?? "fast";

      // The same detection the apply below runs, so a proposal's id here is
      // the id the apply finds.
      const changeLayer = await prdLayout(ctx.rexDir) === "v2";
      const plan = detectReorganizations(doc.items, { changeLayer });
      const structural = {
        proposals: plan.proposals.map((p) => {
          const move = p.detail.kind === "move"
            ? describeMove(doc.items, p.detail.itemId, p.detail.toParentId)
            : null;
          return {
            id: p.id,
            type: p.type,
            description: p.description,
            reason: p.reason,
            risk: p.risk,
            confidence: p.confidence,
            items: p.items,
            ...(move ? { move } : {}),
          };
        }),
        stats: plan.stats,
      };

      let llm: Array<{ id: string; action: string; reason: string; move?: ProposalMove }> = [];
      if (mode !== "fast") {
        try {
          const { reasonForReshape } = await import("../rex-gateway.js");
          const { proposals } = await reasonForReshape(doc.items, { dir: ctx.projectDir });
          llm = proposals.map((p: ReshapeProposal) => {
            const move = p.action.action === "reparent"
              ? describeMove(doc.items, p.action.itemId, p.action.newParentId ?? null)
              : null;
            return {
              id: p.id,
              action: p.action.action,
              reason: p.action.reason,
              ...(move ? { move } : {}),
            };
          });
        } catch {
          // LLM unavailable — return structural only
        }
      }

      jsonResponse(res, 200, { structural, llm });
      return true;
    })();
  }

  // POST /api/rex/reorganize/apply — apply selected proposals
  // Body: { proposalIds?: number[], llmProposalIds?: string[] }
  if (path === "reorganize/apply" && method === "POST") {
    return (async () => {
      const guard = checkBranchGuard(ctx.projectDir, {});
      if (guard.blocked) {
        errorResponse(res, 409, dashboardBranchRefusal("reorganize", guard.branch, "rex reorganize --accept --allow-on-branch"));
        return true;
      }
      const body = await readBody(req, res);
      let proposalIds: number[];
      let llmProposalIds: string[];
      try {
        const parsed = JSON.parse(body);
        proposalIds = parsed.proposalIds ?? [];
        llmProposalIds = parsed.llmProposalIds ?? [];
      } catch {
        errorResponse(res, 400, "Invalid JSON body");
        return true;
      }

      // Use the PRDStore's transaction so writes go to the correct backend
      // (prd_tree/ or prd.md) rather than always writing to prd.md via
      // savePRDSync — this is a bulk load->mutate->save operation, exactly
      // what withTransaction is documented for.
      const store = await resolveStore(ctx.rexDir);
      // On a v2 change layer, rex proposes no v1 orphan or single-child
      // collapse and merges through mergeChanges.
      const changeLayer = isChangeLayerStore(store);

      let structuralApplied = 0;
      let structuralFailed = 0;
      let llmApplied = 0;
      let llmFailed = 0;

      const updatedDoc = await store.withTransaction(async (doc) => {
        // Apply structural proposals
        if (proposalIds.length > 0 || (llmProposalIds.length === 0 && proposalIds.length === 0)) {
          const plan = detectReorganizations(doc.items, { changeLayer });
          const toApply = proposalIds.length > 0
            ? plan.proposals.filter((p) => proposalIds.includes(p.id))
            : plan.proposals.filter((p) => p.risk === "low");

          if (toApply.length > 0) {
            const result = applyProposals(doc.items, toApply, { changeLayer });
            structuralApplied = result.applied;
            structuralFailed = result.failed;
          }
        }

        // Apply LLM proposals
        if (llmProposalIds.length > 0) {
          try {
            const { reasonForReshape } = await import("../rex-gateway.js");
            const { proposals } = await reasonForReshape(doc.items, { dir: ctx.projectDir });
            const toApply = proposals.filter((p: ReshapeProposal) => llmProposalIds.includes(p.id));
            if (toApply.length > 0) {
              const reshapeResult = applyReshape(doc.items, toApply, { changeLayer });
              llmApplied = reshapeResult.applied.length;
              llmFailed = reshapeResult.errors.length;
            }
          } catch {
            // LLM unavailable
          }
        }

        return doc;
      });

      const totalApplied = structuralApplied + llmApplied;
      if (totalApplied > 0) {
        refreshPRDCache(ctx.rexDir, updatedDoc);
        if (broadcast) broadcast({ type: "rex:prd-changed", source: "reorganize" });
      }
      jsonResponse(res, 200, {
        applied: totalApplied,
        failed: structuralFailed + llmFailed,
        structuralApplied,
        llmApplied,
      });
      return true;
    })();
  }

  return false;
}
