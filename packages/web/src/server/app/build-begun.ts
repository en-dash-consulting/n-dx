/**
 * What the press of "Build it" writes to the plan before its build begins, and
 * how that is taken back when it never does: it was refused at the last moment,
 * or at its turn, or it was stopped while it waited. A mark that the press took
 * away, or a step it gave up on no longer, is then there again.
 *
 * @module web/server/app/build-begun
 */

import { errorMessage } from "../response-utils.js";
import { computeTimestampUpdates, withPrdModelTransaction } from "../rex-gateway.js";
import type { ItemStatus, PRDItem, RuleNode, V2Tree } from "../rex-gateway.js";
import { appendLog } from "../routes-rex/rex-route-helpers.js";
import type { ServerContext } from "../types.js";
import type { Build } from "./build-store.js";
import { besideChanges, replaceCopy } from "./plan-copy.js";
import { planOf } from "./plan.js";

export interface Begun {
  /** What was changed, in that order. `was` has each field as it was, and null for one that was not there. */
  nodes: Array<{ id: string; is: ItemStatus; was: Record<string, unknown> }>;
  /** The one step that a request got which nobody had split. */
  added?: string;
}

/** Give `node` a new status, and note in `begun` what it had. */
export function put(begun: Begun, node: RuleNode, status: ItemStatus, now: Date): void {
  const from = node.status ?? "pending";
  if (from === status) return;
  const changes = { ...computeTimestampUpdates(from, status, node as unknown as PRDItem, now), status };
  const fields = node as unknown as Record<string, unknown>;
  begun.nodes.push({ id: node.id, is: status, was: Object.fromEntries(Object.keys(changes).map((key) => [key, fields[key] ?? null])) });
  Object.assign(node, changes);
}

/** The plan without what `begun` wrote to it, and the steps `removed` from it. Whatever somebody else changed since stays as it is. */
export function takenBack(tree: V2Tree, { nodes, added }: Begun): { tree: V2Tree; removed: ReadonlySet<string> } {
  const next = structuredClone(tree), { index, parentOf } = planOf(next);
  const step = added === undefined ? undefined : index.resolve(added), request = step && parentOf.get(step);
  const isUntouched = step && request && (step.status ?? "pending") === "pending" && !step.children?.length;
  if (isUntouched) {
    request.children = request.children!.filter((child) => child !== step);
    if (request.children.length === 0) delete request.children;
  }
  for (const { id, is, was } of [...nodes].reverse()) {
    const node = index.resolve(id);
    if (!node || (node.status ?? "pending") !== is) continue;
    const fields = node as unknown as Record<string, unknown>;
    for (const [key, value] of Object.entries(was)) {
      if (value === null) delete fields[key];
      else fields[key] = value;
    }
  }
  return { tree: next, removed: new Set(isUntouched ? [step.id] : []) };
}

/** Take back what the press of this build wrote, when nothing of it was built. */
export async function takeBack(ctx: ServerContext, { request, begun }: Pick<Build, "request" | "begun">): Promise<void> {
  if (!begun) return;
  try {
    const { result } = await withPrdModelTransaction(ctx.rexDir, ({ tree, warnings }) => {
      const back = takenBack(tree, begun);
      return { ...back, result: besideChanges(back.tree, warnings) };
    });
    await replaceCopy(ctx, result);
    appendLog(ctx, {
      timestamp: new Date().toISOString(), event: "item_edited", itemId: request, detail: "As it was before, since its build did not begin (via app)",
    });
  } catch (err) {
    console.warn(`[app-build] the plan could not be put back as it was before a build that did not begin: ${errorMessage(err)}`);
  }
}
