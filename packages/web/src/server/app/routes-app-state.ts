/**
 * `GET /api/app/state`: everything the desktop app's pages show, in one
 * answer. Read-only.
 *
 * The answer's `version` is its ETag, so a page that polls gets a 304 until
 * something it draws has changed. The records come in groups that are kept
 * between requests (`app-groups.ts`), so a 304 parses and composes nothing.
 *
 * @see ../../shared/app-contract.ts for the answer's shape
 * @module web/server/app/routes-app-state
 */

import type { IncomingMessage, ServerResponse } from "node:http";
import { APP_STATE_PATH, HUB_ADMISSION_HEADER, parseHubAdmissionHeader } from "../../shared/index.js";
import type { ServerContext } from "../types.js";
import { groupsFor } from "./app-groups.js";
import { answerOf, versionOf } from "./group.js";

/** Handle the desktop app's state request. Returns true if the request was handled. */
export async function handleAppStateRoute(req: IncomingMessage, res: ServerResponse, ctx: ServerContext): Promise<boolean> {
  if (req.method !== "GET" || (req.url ?? "/").split("?")[0] !== APP_STATE_PATH) return false;

  const now = new Date();
  const groups = await groupsFor(ctx, now, parseHubAdmissionHeader(req.headers[HUB_ADMISSION_HEADER]));
  const etag = `"${versionOf(groups)}"`;
  res.setHeader("ETag", etag);
  res.setHeader("Cache-Control", "no-cache");
  if (namesTag(req.headers["if-none-match"], etag)) {
    res.writeHead(304);
    res.end();
  } else {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(answerOf(groups, now));
  }
  return true;
}

/** `If-None-Match` as RFC 9110 compares it: a list, `*`, and a weak tag equal to a strong one. */
function namesTag(header: string | undefined, etag: string): boolean {
  if (!header) return false;
  return header.split(",").map((tag) => tag.trim().replace(/^W\//, "")).some((tag) => tag === "*" || tag === etag);
}
