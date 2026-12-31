/**
 * `GET /api/app/state`: everything the desktop app's pages show, in one
 * answer. Read-only.
 *
 * The answer's `version` is its ETag, so a page that polls gets a 304 until
 * something it draws has changed. A plan that is missing, in the old format or
 * unreadable is still a 200, with a gap that says so.
 *
 * @see ../../shared/app-contract.ts for the answer's shape
 * @module web/server/app/routes-app-state
 */

import type { IncomingMessage, ServerResponse } from "node:http";
import { APP_STATE_PATH } from "../../shared/index.js";
import { loadPRDSync } from "../prd-io.js";
import { errorMessage, jsonResponse } from "../response-utils.js";
import { loadPrdModel, prdLayout, resolveActor, rexDirHoldsPrd } from "../rex-gateway.js";
import type { RuleNode } from "../rex-gateway.js";
import { projectNameOf } from "../routes-project.js";
import type { ServerContext } from "../types.js";
import { composeState, type PlanRead } from "./state.js";

/** Handle the desktop app's state request. Returns true if the request was handled. */
export async function handleAppStateRoute(req: IncomingMessage, res: ServerResponse, ctx: ServerContext): Promise<boolean> {
  if (req.method !== "GET" || (req.url ?? "/").split("?")[0] !== APP_STATE_PATH) return false;

  const [plan, me] = await Promise.all([readPlan(ctx.rexDir), resolveActor(ctx.projectDir)]);
  const { name, description } = projectNameOf(ctx.projectDir);
  const state = composeState({ project: { name, description: description ?? undefined }, plan, me }, new Date());

  const etag = `"${state.version}"`;
  res.setHeader("ETag", etag);
  if (namesTag(req.headers["if-none-match"], etag)) {
    res.writeHead(304, { "Cache-Control": "no-cache" });
    res.end();
  } else {
    jsonResponse(res, 200, state);
  }
  return true;
}

/** `If-None-Match` as RFC 9110 compares it: a list, `*`, and a weak tag equal to a strong one. */
function namesTag(header: string | undefined, etag: string): boolean {
  if (!header) return false;
  return header.split(",").map((tag) => tag.trim().replace(/^W\//, "")).some((tag) => tag === "*" || tag === etag);
}

/**
 * The plan from the server's parsed copy, which its watcher keeps current.
 * Reading a large plan from its files takes seconds, so that is only for a
 * project whose copy is not written yet.
 */
async function readPlan(rexDir: string): Promise<PlanRead> {
  try {
    if ((await prdLayout(rexDir)) !== "v2") return { of: rexDirHoldsPrd(rexDir) ? "old" : "none" };
    const copy = loadPRDSync(rexDir);
    // A copy without the product layer was written before the plan was migrated.
    if (copy?.product) {
      const tree = { product: copy.product, changes: copy.items as unknown as RuleNode[] };
      return { of: "plan", title: copy.title, tree, unread: copy.unread ?? 0 };
    }
    const { title, tree, warnings } = await loadPrdModel(rexDir);
    return { of: "plan", title, tree, unread: warnings.filter((w) => w.skipped).length };
  } catch (err) {
    console.warn(`[app-state] plan could not be read: ${errorMessage(err)}`);
    return { of: "broken" };
  }
}
