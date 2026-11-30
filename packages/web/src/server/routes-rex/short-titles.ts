/**
 * Generated short titles for items the dashboard creates or retitles.
 *
 * Rex writes them (`scheduleShortTitles`): one light-tier call, only for a
 * title past ten words, only while `rex.generateShortTitles` is on, and after
 * the item is saved — so a route answers as soon as its own write is done and
 * never fails because a model did not. When a short title lands, the served
 * PRD is refreshed and open viewers are told.
 */

import { resolveStore, scheduleShortTitles } from "../rex-gateway.js";
import { refreshPRDCache } from "../prd-io.js";
import type { ServerContext } from "../types.js";
import type { WebSocketBroadcaster } from "../websocket.js";
import { broadcastPrdChanged } from "./rex-route-helpers.js";

/** An item saved without a short title, by id, with the title to name. */
export interface UnnamedItem {
  id: string;
  title: string;
}

type Store = Parameters<typeof scheduleShortTitles>[0]["store"];

/**
 * Have rex name `items` in the background. Returns the promise for tests;
 * routes do not await it. Never rejects.
 */
export function nameInBackground(
  ctx: ServerContext,
  items: readonly UnnamedItem[],
  broadcast?: WebSocketBroadcaster,
  store?: Store,
): Promise<void> {
  if (items.length === 0) return Promise.resolve();
  return (async () => {
    try {
      const target = store ?? await resolveStore(ctx.rexDir);
      await scheduleShortTitles({ store: target, projectDir: ctx.projectDir, rexDir: ctx.rexDir, items });
      const named = await Promise.all(items.map((item) => target.getItem(item.id)));
      if (!named.some((item) => typeof item?.shortTitle === "string" && item.shortTitle)) return;
      refreshPRDCache(ctx.rexDir, await target.loadDocument());
      broadcastPrdChanged(broadcast);
    } catch {
      // The items keep their titles.
    }
  })();
}
