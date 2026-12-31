/**
 * Repository trust routes — the dashboard's view of what this checkout ships
 * as execution config, and the one place a user accepts it from the UI.
 *
 *   GET  /api/trust          evaluation: state, findings, inventory, sources
 *   POST /api/trust/accept   record the current digest as trusted; returns the new evaluation.
 *                            Body `{ digest }` (optional): the one GET gave with what was shown.
 *                            With any other digest now: 409, the evaluation as it is, nothing recorded
 *   POST /api/trust/revoke   forget the decision; returns the new evaluation
 *
 * The evaluation comes from `@n-dx/llm-client`'s `repo-trust` module, the
 * same code hench applies at run start and `ndx init` prints, so the banner,
 * the CLI warning and the clamp cannot disagree. The record is written to
 * the per-user ndx home, never into the repository.
 *
 * The POSTs are mutations and so pass the request gate's origin rule like
 * every other write route; a page that is not the dashboard cannot trust a
 * repository on the user's behalf.
 *
 * @module web/server/routes-trust
 */

import type { IncomingMessage, ServerResponse } from "node:http";
import { clearRepoTrust, evaluateRepoTrust, recordRepoTrust, RepoTrustMovedError } from "@n-dx/llm-client";
import type { RepoTrustEvaluation } from "@n-dx/llm-client";
import { isRecord } from "../shared/index.js";
import type { ServerContext } from "./types.js";
import { jsonResponse, errorResponse, readBody } from "./response-utils.js";
import { invalidateAuthCheckCache } from "./routes-commands.js";

const TRUST_PATH = "/api/trust";

/** The wire shape: the evaluation minus the absolute trust-file path, which is the user's business, not the page's. */
export interface TrustResponse {
  state: RepoTrustEvaluation["state"];
  restricted: boolean;
  findings: RepoTrustEvaluation["findings"];
  inventory: RepoTrustEvaluation["inventory"];
  sources: string[];
  /** PRD items with a saved run block. */
  prdRunBlocks: number;
  /** The `sources` entry, a directory, that holds those blocks; null when there are none. */
  prdRunBlocksPath: string | null;
  digest: string;
  trustedAt: string | null;
}

export function toTrustResponse(ev: RepoTrustEvaluation): TrustResponse {
  return {
    state: ev.state,
    restricted: ev.restricted,
    findings: ev.findings,
    inventory: ev.inventory,
    sources: ev.config.sources,
    prdRunBlocks: ev.config.prdRunBlocks.length,
    prdRunBlocksPath: ev.config.prdRunBlocksPath,
    digest: ev.config.digest,
    trustedAt: ev.record?.trustedAt ?? null,
  };
}

/** Undefined when none was sent, which trusts what is there now. One that can't be used is never taken for that. */
function shownDigest(body: string): { digest: string } | "unusable" | undefined {
  if (!body.trim()) return undefined;
  let sent: unknown;
  try {
    sent = JSON.parse(body);
  } catch {
    return "unusable";
  }
  if (!isRecord(sent)) return "unusable";
  if (!("digest" in sent)) return undefined;
  return typeof sent.digest === "string" && sent.digest ? { digest: sent.digest } : "unusable";
}

export async function handleTrustRoute(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: ServerContext,
): Promise<boolean> {
  const url = (req.url ?? "/").split("?")[0];
  if (url !== TRUST_PATH && !url.startsWith(`${TRUST_PATH}/`)) return false;
  const method = (req.method ?? "GET").toUpperCase();

  try {
    if (url === TRUST_PATH && method === "GET") {
      jsonResponse(res, 200, toTrustResponse(evaluateRepoTrust(ctx.projectDir)));
      return true;
    }
    if (url === `${TRUST_PATH}/accept` && method === "POST") {
      const shown = shownDigest(await readBody(req));
      if (shown === "unusable") {
        errorResponse(res, 400, "digest must be the one GET /api/trust gave");
        return true;
      }
      try {
        recordRepoTrust(ctx.projectDir, ...(shown === undefined ? [] : [{ expectDigest: shown.digest }]));
      } catch (err) {
        if (!(err instanceof RepoTrustMovedError)) throw err;
        jsonResponse(res, 409, toTrustResponse(evaluateRepoTrust(ctx.projectDir)));
        return true;
      }
      invalidateAuthCheckCache(ctx.projectDir);
      jsonResponse(res, 200, toTrustResponse(evaluateRepoTrust(ctx.projectDir)));
      return true;
    }
    if (url === `${TRUST_PATH}/revoke` && method === "POST") {
      clearRepoTrust(ctx.projectDir);
      invalidateAuthCheckCache(ctx.projectDir);
      jsonResponse(res, 200, toTrustResponse(evaluateRepoTrust(ctx.projectDir)));
      return true;
    }
  } catch (err) {
    errorResponse(res, 500, err instanceof Error ? err.message : "Trust evaluation failed");
    return true;
  }

  errorResponse(res, 405, `${method} not allowed on ${url}`);
  return true;
}
