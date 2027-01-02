/**
 * The server's parsed copy of the plan, for what this app writes or sees
 * written. Otherwise the copy is replaced when the system says that the plan's
 * files changed, which can be many seconds late on a busy computer, or never.
 *
 * @module web/server/app/plan-copy
 */

import { rm } from "node:fs/promises";
import { prdCopyPath, refreshPRDCache } from "../prd-io.js";
import { errorMessage } from "../response-utils.js";
import { resolveStore } from "../rex-gateway.js";
import type { V2Tree } from "../rex-gateway.js";
import type { ServerContext } from "../types.js";

/** What the copy holds beside the changes, from a plan as its files hold it. */
export function besideChanges(tree: V2Tree, warnings: ReadonlyArray<{ skipped?: boolean }>): { product: V2Tree["product"]; unread?: number } {
  const unread = warnings.filter((w) => w.skipped).length;
  return { product: tree.product, ...(unread > 0 ? { unread } : {}) };
}

/** Replace the copy with what the plan's files hold now. `beside` is what the store does not read. */
export async function replaceCopy(
  { rexDir }: Pick<ServerContext, "rexDir">, beside: Partial<Parameters<typeof refreshPRDCache>[1]> = {},
): Promise<void> {
  try {
    refreshPRDCache(rexDir, { ...await (await resolveStore(rexDir)).loadDocument(), ...beside });
  } catch (err) {
    console.warn(`[app-plan] the plan could not be read back: ${errorMessage(err)}`);
    // Without the old copy, the next read of the state is from the plan's files.
    await rm(prdCopyPath(rexDir), { force: true }).catch(() => {});
  }
}
