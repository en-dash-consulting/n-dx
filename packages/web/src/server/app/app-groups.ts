/**
 * The groups of records in the desktop app's answer, each kept per workspace
 * until what it was read from changes.
 *
 * To add a group: give {@link Slot} another `Kept<Group>`, and read it in
 * {@link groupsFor} with a key that holds everything it depends on, watching
 * each file before opening it.
 *
 * @module web/server/app/app-groups
 */

import { join } from "node:path";
import { loadPRDSync, prdCopyPath } from "../prd-io.js";
import { errorMessage } from "../response-utils.js";
import { loadPrdModel, prdLayout, resolveActor, rexDirHoldsPrd } from "../rex-gateway.js";
import type { RuleNode } from "../rex-gateway.js";
import { projectNameOf } from "../routes-project.js";
import type { ServerContext } from "../types.js";
import { WorkspaceScoped } from "../workspace-scoped.js";
import { groupOf, type Group } from "./group.js";
import { Kept, type ReadFiles } from "./kept.js";
import type { ProjectFacts } from "./product.js";
import { composePlan, type PlanRead } from "./state.js";

/** One workspace's kept values: one of each, whatever happens. */
class Slot {
  readonly project = new Kept<Omit<ProjectFacts, "title">>();
  readonly plan = new Kept<Group>();
}

const slots = new WorkspaceScoped<Slot>(() => new Slot());

/** Forget what is kept for a workspace the server no longer serves. */
export function dropAppGroups(ctx: Pick<ServerContext, "workspace" | "projectDir">): void {
  slots.delete(ctx);
}

/** Workspaces with something kept. @internal for tests */
export function keptWorkspaceCount(): number {
  return slots.size;
}

export async function groupsFor(ctx: ServerContext): Promise<Group[]> {
  const slot = slots.get(ctx);
  const { projectDir, rexDir } = ctx;
  const [layout, me] = await Promise.all([prdLayout(rexDir), resolveActor(projectDir)]);
  const { value: project } = await slot.project.get(projectDir, (files) => {
    files.watch(join(projectDir, "package.json"));
    const { name, description } = projectNameOf(projectDir);
    return { name, description: description ?? undefined };
  });

  const held = layout === "v2" ? "v2" : rexDirHoldsPrd(rexDir) ? "old" : "none";
  const plan = await slot.plan.get(JSON.stringify([rexDir, held, project.name, project.description, me]), async (files) =>
    groupOf(composePlan({ project, plan: held === "v2" ? await readPlan(rexDir, files) : { of: held }, me })));
  return [plan.value];
}

/**
 * The plan from the server's parsed copy, which its watcher keeps current.
 * Reading a large plan from its files takes seconds, so that is only for a
 * project whose copy is not written yet, and what comes of it is not kept.
 */
async function readPlan(rexDir: string, files: ReadFiles): Promise<PlanRead> {
  files.watch(prdCopyPath(rexDir));
  try {
    const copy = loadPRDSync(rexDir);
    // A copy without the product layer was written before the plan was migrated.
    if (copy?.product) {
      const tree = { product: copy.product, changes: copy.items as unknown as RuleNode[] };
      return { of: "plan", title: copy.title, tree, unread: copy.unread ?? 0 };
    }
    files.doNotKeep();
    const { title, tree, warnings } = await loadPrdModel(rexDir);
    return { of: "plan", title, tree, unread: warnings.filter((w) => w.skipped).length };
  } catch (err) {
    files.doNotKeep();
    console.warn(`[app-state] plan could not be read: ${errorMessage(err)}`);
    return { of: "broken" };
  }
}
