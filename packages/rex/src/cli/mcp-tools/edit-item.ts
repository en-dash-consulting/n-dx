import { z } from "zod";
import { findItem } from "../../core/tree.js";
import { validateDAG } from "../../core/dag.js";
import { validateRunSettings, RunSettingsSchema } from "../../schema/validate.js";
import type { PRDItem, Priority } from "../../schema/index.js";
import { changeLayerType } from "../../core/layer-projection.js";
import { prioritizedRefusal, storedPrioritized } from "../../core/prioritized.js";
import { nameCheckBeforeWrite, shortTitleOf } from "../../core/short-title.js";
import { scheduleShortTitle } from "../../analyze/short-title-generate.js";
import { isChangeLayerStore, resolveItemRef, resolveRexPaths, type PRDStore } from "../../store/index.js";
import { textResult, type McpResult } from "./result.js";
import { defineTool } from "./tool.js";
import { runBlockRefusalInsideAgentRun } from "../run-block-guard.js";

export async function handleEditItem(
  store: PRDStore,
  projectDir: string,
  args: {
    id: string;
    title?: string;
    /** Empty string removes it. */
    shortTitle?: string;
    /** Empty string removes it. */
    summary?: string;
    description?: string;
    acceptanceCriteria?: string[];
    priority?: string;
    /** A change (a v1 epic) only; false removes it. */
    prioritized?: boolean;
    level?: string;
    tags?: string[];
    source?: string;
    /** Empty string removes it; selection matches the stored value exactly. */
    assignee?: string;
    blockedBy?: string[];
    /** Object replaces the whole block; `null` (or `{}`) removes it. */
    run?: unknown;
  },
): Promise<McpResult> {
  try {
    args = { ...args, id: await resolveItemRef(store, args.id) };
    const existing = await store.getItem(args.id);
    if (!existing) {
      return textResult(
        `Item "${args.id}" not found. Use get_prd_status to see available items.`,
        true,
      );
    }

    const VALID_LEVELS = ["epic", "feature", "task", "subtask"];
    const updates: Partial<PRDItem> = {};
    if (args.title !== undefined) updates.title = args.title;
    if (args.shortTitle !== undefined) updates.shortTitle = args.shortTitle.trim() || undefined;
    // A new title with no short title of its own: the stored one named the old
    // title, so it goes, and a fresh one is written after the save.
    const retitled = args.title !== undefined && args.title !== existing.title && args.shortTitle === undefined;
    if (retitled && shortTitleOf(existing)) updates.shortTitle = undefined;
    // Empty clears it, as assignee does.
    if (args.summary !== undefined) updates.summary = args.summary.trim() || undefined;
    if (args.description !== undefined) updates.description = args.description;
    if (args.acceptanceCriteria !== undefined) updates.acceptanceCriteria = args.acceptanceCriteria;
    if (args.priority !== undefined) updates.priority = args.priority as Priority;
    if (args.prioritized !== undefined) {
      const refusal = prioritizedRefusal(existing);
      if (refusal) return textResult(refusal, true);
      updates.prioritized = storedPrioritized(args.prioritized);
    }
    const v2 = isChangeLayerStore(store);
    if (args.level !== undefined) {
      // A v2 node's type is fixed, and a level maps to no type.
      if (v2) {
        return textResult(
          `This PRD uses the v2 layout, where an item has a type (${changeLayerType(existing)}), not a level, and the type cannot be changed. Leave level out.`,
          true,
        );
      }
      if (!VALID_LEVELS.includes(args.level)) {
        return textResult(`Invalid level "${args.level}". Must be one of: ${VALID_LEVELS.join(", ")}`, true);
      }
      updates.level = args.level as PRDItem["level"];
    }
    if (args.tags !== undefined) updates.tags = args.tags;
    if (args.source !== undefined) updates.source = args.source;
    if (args.assignee !== undefined) {
      // Empty clears it, matching `rex update --assignee=`; without this there
      // is no way to unassign an item through MCP.
      updates.assignee = args.assignee.trim() || undefined;
    }
    if (args.run !== undefined) {
      const refusal = runBlockRefusalInsideAgentRun(args.run);
      if (refusal) return textResult(refusal, true);
      const runCheck = validateRunSettings(args.run);
      if (!runCheck.ok) return textResult(`Invalid run settings: ${runCheck.error}`, true);
      // Undefined removes the block: the serializer skips an absent `run`.
      updates.run = runCheck.value;
    }
    if (args.blockedBy !== undefined) {
      // Validate dependencies before persisting
      const doc = await store.loadDocument();
      const entry = findItem(doc.items, args.id);
      if (entry) {
        // Replace in-tree temporarily for DAG validation
        Object.assign(entry.item, { blockedBy: args.blockedBy });
        const dagResult = validateDAG(doc.items);
        // Restore original
        Object.assign(entry.item, { blockedBy: existing.blockedBy });
        if (!dagResult.valid) {
          return textResult(
            `Invalid dependencies: ${dagResult.errors.join("; ")}. Check IDs with get_prd_status.`,
            true,
          );
        }
      }
      updates.blockedBy = args.blockedBy;
    }

    if (Object.keys(updates).length === 0) {
      return textResult(
        "No fields to update. Provide at least one field (title, shortTitle, summary, description, acceptanceCriteria, priority, prioritized, tags, source, assignee, blockedBy, run).",
        true,
      );
    }

    // A new name (a new short title, or a new title on an item whose title is
    // its name, the dropped short title above included) is refused when an
    // open item already shows it. Checked under the lock the
    // write holds, so two writers cannot both take a name.
    await store.updateItem(args.id, updates, { applyAttribution: true, projectDir, assertBeforeWrite: nameCheckBeforeWrite(args.id, updates) });

    if (retitled) void scheduleShortTitle({ store, projectDir, rexDir: resolveRexPaths(projectDir).rexDir, id: args.id, title: args.title! });

    const changedFields = Object.keys(updates);
    await store.appendLog({
      timestamp: new Date().toISOString(),
      event: "item_edited",
      itemId: args.id,
      detail: `Edited ${(v2 && changeLayerType(existing)) || existing.level} "${existing.title}": ${changedFields.join(", ")}`,
    });

    const updated = await store.getItem(args.id);
    return textResult(
      JSON.stringify({
        id: args.id,
        updatedFields: changedFields,
        item: updated,
      }, null, 2),
    );
  } catch (err) {
    return textResult(`Error: ${(err as Error).message}`, true);
  }
}

export const editItemTool = defineTool({
  name: "edit_item",
  description: "Edit content fields of a PRD item (title, short title, plain-language summary, description, acceptance criteria, priority, prioritized, level, tags, assignee, run). Use for content changes — use update_task_status for status/lifecycle transitions.",
  schema: {
    id: z.string().describe("Item ID"),
    title: z.string().optional().describe("New title"),
    shortTitle: z.string().optional().describe("New short name (ten words or fewer) the dashboard shows in place of the title. A new title without one drops the stored short title and, when the title runs past ten words, has the model write another unless rex.generateShortTitles is off. Refused when an open item (pending, in_progress, failing, blocked, deferred) already shows that name; completed items may share it. An empty string removes it."),
    summary: z.string().optional().describe("New plain-language summary: 1-2 sentences for a non-coder on what the work does and why it is worth doing. An empty string removes it."),
    description: z.string().optional().describe("New description"),
    acceptanceCriteria: z.array(z.string()).optional().describe("New acceptance criteria (done when) for this item's own work, changes included; replaces the list. Distinct from a capability's capability criteria"),
    priority: z.enum(["critical", "high", "medium", "low"]).optional().describe("New priority"),
    prioritized: z.boolean().optional().describe("v2: a change only; true lists it first in the Inbox and Open changes, ahead of every unflagged change whatever its priority. v1: an epic only, and only stored; nothing orders by it. false removes the flag. Does not change task selection"),
    level: z.enum(["epic", "feature", "task", "subtask"]).optional().describe("New level (epic, feature, task, subtask)"),
    tags: z.array(z.string()).optional().describe("New tags"),
    source: z.string().optional().describe("New source"),
    assignee: z.string().optional().describe("Who the item belongs to. Matched exactly by task selection (ndx work --mine) and inherited by descendants. An empty string removes it."),
    blockedBy: z.array(z.string()).optional().describe("New blocked-by IDs"),
    run: RunSettingsSchema.nullable().optional().describe("Saved run settings. An object REPLACES the whole block (omitted keys are dropped); null removes it. Vendor-agnostic keys: tier (light|standard|heavy), models ({claude?,codex?,google?,local?: model id}), provider, permissionMode, review, reviewMode (off|self|pair), reviewVendor (claude|codex: the pair reviewer), reviewTier, reviewModels, reviewOptional, quickReview, skipTestGate, maxTurns, tokenBudget, contextNotes."),
  },
  access: "write",
  run: (ws, args) => handleEditItem(ws.store, ws.projectDir, args),
});
