/**
 * Item CRUD routes: add, get, patch, delete, bulk update, merge, image attachments.
 */

import type { IncomingMessage, ServerResponse } from "node:http";
import { appendFileSync } from "node:fs";
import { basename, join } from "node:path";
import { randomUUID } from "node:crypto";
import type { ServerContext } from "../types.js";
import { jsonResponse, errorResponse, readBody, readJsonObject, errorMessage } from "../response-utils.js";
import { changeItemLink, type LinkAction } from "../tracker/item-links.js";
import { itemLinkRefs, type LinkFields } from "../tracker/link-refs.js";
import type { WebSocketBroadcaster } from "../websocket.js";
import {
  findItemById, updateInTree,
  appendLog, API_SETTABLE_STATUSES, loadPRDOr404, broadcastPrdChanged,
} from "./rex-route-helpers.js";
import { loadPRDSync, refreshPRDCache, shortTitleField, summaryField } from "../prd-io.js";
import { nameInBackground } from "./short-titles.js";
import { resolveStore, isChangeLayerStore, completeV2Work, cascadeParentCompletion, addChangeNode, attachImages, AttachmentError, nameCheckBeforeWrite } from "../rex-gateway.js";
import { getIndexMarkdown } from "./index-markdown.js";

import {
  type PRDItem,
  isPriority,
  validateMerge,
  previewMerge,
  mergeItems,
  validateChangesMerge,
  mergeChanges,
  type ChangesMergeOutcome,
} from "../rex-gateway.js";
import {
  type ItemType,
  childTypeOf,
  isItemType,
  isProductType,
  isValidParentType,
  itemTypeOf,
  levelOf,
  parentTypesOf,
} from "../../shared/index.js";

// Re-import parentIdOf from rex-route-helpers for merge handler

/** The fields of a PATCH that rex's name rule reads: title, shortTitle and status. */
type NameFields = Parameters<typeof nameCheckBeforeWrite>[1];

/** Item CRUD routes: add, get, patch, bulk update, merge. */
export function routeItems(
  path: string, method: string,
  req: IncomingMessage, res: ServerResponse, ctx: ServerContext,
  broadcast?: WebSocketBroadcaster,
  routeItemRequirements?: (
    path: string, method: string,
    req: IncomingMessage, res: ServerResponse, ctx: ServerContext,
    itemId: string, broadcast?: WebSocketBroadcaster,
  ) => boolean | Promise<boolean>,
): boolean | Promise<boolean> {
  // POST /api/rex/items — add a new item
  if (path === "items" && method === "POST") {
    return handleItemAdd(req, res, ctx, broadcast);
  }

  // PATCH /api/rex/items/bulk — bulk status update
  if (path === "items/bulk" && method === "PATCH") {
    return handleBulkUpdate(req, res, ctx, broadcast);
  }

  // POST /api/rex/items/merge — consolidate/merge sibling items
  if (path === "items/merge" && method === "POST") {
    return handleItemMerge(req, res, ctx, broadcast);
  }

  // Routes under /api/rex/items/:id
  const itemsMatch = path.match(/^items\/([^/?]+)/);
  if (itemsMatch) {
    const itemId = itemsMatch[1];

    // GET /api/rex/items/:id/index-md — index.md content (new schema sections)
    if (path === `items/${itemId}/index-md` && method === "GET") {
      return getIndexMarkdown(res, ctx, itemId);
    }

    // GET /api/rex/items/:id/links — the tracker refs the item links to (v2 issues, v1 links)
    if (path === `items/${itemId}/links` && method === "GET") {
      const doc = loadPRDSync(ctx.rexDir);
      const item = doc ? findItemById(doc.items, itemId) : null;
      if (!item) {
        errorResponse(res, 404, `Item "${itemId}" not found`);
        return true;
      }
      jsonResponse(res, 200, { refs: itemLinkRefs(item as LinkFields) });
      return true;
    }

    // POST / DELETE /api/rex/items/:id/links { ref } — link the item to a tracker work item, or unlink it
    if (path === `items/${itemId}/links` && (method === "POST" || method === "DELETE")) {
      return handleItemLink(req, res, ctx, itemId, method === "POST" ? "link" : "unlink", broadcast);
    }

    // POST /api/rex/items/:id/attachments { images: [{ name, mediaType, data }] } — store images in a change's folder
    if (path === `items/${itemId}/attachments` && method === "POST") {
      return handleItemAttach(req, res, ctx, itemId);
    }

    // Requirements sub-routes: /api/rex/items/:id/requirements[/:reqId]
    if (routeItemRequirements) {
      const reqResult = routeItemRequirements(
        path, method, req, res, ctx, itemId, broadcast,
      );
      if (reqResult !== false) return reqResult;
    }

    // GET /api/rex/items/:id — single item
    if (method === "GET") {
      const doc = loadPRDOr404(ctx, res);
      if (!doc) return true;
      const item = findItemById(doc.items, itemId);
      if (!item) {
        errorResponse(res, 404, `Item "${itemId}" not found`);
        return true;
      }
      jsonResponse(res, 200, item);
      return true;
    }

    // PATCH /api/rex/items/:id — update item
    if (method === "PATCH") {
      return handleItemPatch(req, res, ctx, itemId, broadcast);
    }

    // DELETE /api/rex/items/:id — remove item and all descendants
    if (method === "DELETE") {
      return handleItemDelete(res, ctx, itemId, broadcast);
    }
  }

  return false;
}

/**
 * The fields the viewer edits through `PATCH /api/rex/items/:id`. Anything else
 * is refused — in particular `run`, which only the version-checked
 * `PUT /api/hench/prep/:taskId` may write, and the system-managed fields
 * (id, type, timestamps, blockedBy, children). A node's type is set when it is
 * added and changed by `move_item`, never by an edit.
 */
const PATCHABLE_FIELDS = new Set([
  "status", "failureReason", "priority", "prioritized", "tags", "title", "shortTitle",
  "summary", "description", "acceptanceCriteria", "requirements", "assignee",
]);

/** The types that carry `prioritized`, as rex's `canBePrioritized`: a v2 change, a v1 epic. */
const PRIORITIZABLE_TYPES: ReadonlySet<ItemType> = new Set(["change", "epic"]);

const isStringArray = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every((s) => typeof s === "string");

/** Returns a message naming the first problem, or null when the patch is acceptable. */
function validateItemPatch(body: unknown): string | null {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return "Request body must be a JSON object";
  }
  const patch = body as Record<string, unknown>;
  for (const key of Object.keys(patch)) {
    if (!PATCHABLE_FIELDS.has(key)) {
      return `Field "${key}" cannot be changed through this route. Allowed: ${[...PATCHABLE_FIELDS].join(", ")}`;
    }
  }
  if (patch.status !== undefined
    && !(typeof patch.status === "string" && API_SETTABLE_STATUSES.has(patch.status))) {
    return `Invalid status: ${String(patch.status)}`;
  }
  if (patch.priority !== undefined
    && !(typeof patch.priority === "string" && isPriority(patch.priority))) {
    return `Invalid priority: ${String(patch.priority)}`;
  }
  if (patch.prioritized !== undefined && typeof patch.prioritized !== "boolean") return `"prioritized" must be a boolean`;
  for (const key of ["title", "shortTitle", "summary", "description", "failureReason", "assignee"] as const) {
    if (patch[key] !== undefined && typeof patch[key] !== "string") return `"${key}" must be a string`;
  }
  if (patch.title !== undefined && (patch.title as string).trim() === "") return `"title" must not be empty`;
  for (const key of ["tags", "acceptanceCriteria"] as const) {
    if (patch[key] !== undefined && !isStringArray(patch[key])) return `"${key}" must be an array of strings`;
  }
  // Requirement objects are validated by the store's document check on write.
  if (patch.requirements !== undefined && !Array.isArray(patch.requirements)) {
    return `"requirements" must be an array`;
  }
  return null;
}

class ItemNotFoundError extends Error {}

/**
 * Complete the ancestors a v1 status write finished, as `rex update` does.
 *
 * Without it, closing a feature's last task here left the feature and its epic
 * pending with every child done; selection then picked the empty feature as
 * the next task and `ndx loop` handed a run nothing to do. v2 completion
 * cascades inside rex's own `completeV2Work`, so this is the v1 path only.
 */
async function cascadeV1Completion(
  ctx: ServerContext,
  store: Awaited<ReturnType<typeof resolveStore>>,
  ids: readonly string[],
): Promise<{ completed: Array<{ id: string; title: string; level: string }>; error?: string }> {
  const completed: Array<{ id: string; title: string; level: string }> = [];
  try {
    for (const id of ids) completed.push(...await cascadeParentCompletion(store, id, { projectDir: ctx.projectDir }));
  } catch (err) {
    // The status write has already committed. Failing the request here would
    // tell the dashboard the close did not happen when it did (a writer holding
    // the PRD lock past its timeout is enough), so report what was not closed.
    return { completed, error: errorMessage(err) };
  }
  return { completed };
}

/**
 * Refresh the in-process cache (so the next read sees the write before the
 * folder-tree watcher fires) and tell connected clients what changed.
 */
async function publishItemUpdate(
  ctx: ServerContext,
  store: Awaited<ReturnType<typeof resolveStore>>,
  itemId: string,
  updates: Record<string, unknown>,
  broadcast?: WebSocketBroadcaster,
): Promise<void> {
  refreshPRDCache(ctx.rexDir, await store.loadDocument());
  broadcast?.({ type: "rex:item-updated", itemId, updates, timestamp: new Date().toISOString() });
}

/** Handle PATCH /api/rex/items/:id */
async function handleItemPatch(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: ServerContext,
  itemId: string,
  broadcast?: WebSocketBroadcaster,
): Promise<boolean> {
  let updates: Record<string, unknown>;
  try {
    updates = JSON.parse(await readBody(req, res)) as Record<string, unknown>;
  } catch (err) {
    errorResponse(res, 400, `Invalid JSON body: ${errorMessage(err)}`);
    return true;
  }
  const problem = validateItemPatch(updates);
  if (problem) {
    errorResponse(res, 400, problem);
    return true;
  }

  try {
    // The store, not savePRDSync, so writes reach the right backend; the whole
    // read-modify-write sits inside the lock so a concurrent writer's item is
    // not dropped. `updateInTree` applies startedAt/completedAt on a status change.
    const store = await resolveStore(ctx.rexDir);
    // On a v2 tree completing work follows the change layer's rules (a task's
    // change closes with its last task, an applied change amends the product
    // layer), so it goes through rex's completion, not a status write. Any
    // other field, and every other status, goes through the store as on v1.
    const completing = updates.status === "completed" && isChangeLayerStore(store);
    const fieldUpdates = { ...updates };
    if (completing) delete fieldUpdates.status;
    // A cleared summary is removed, as `rex update --summary=` and edit_item remove it.
    if (typeof fieldUpdates.summary === "string" && !fieldUpdates.summary.trim()) fieldUpdates.summary = undefined;
    // Stored only as true; false removes it, as `rex update --prioritized=false` does.
    if (fieldUpdates.prioritized === false) fieldUpdates.prioritized = undefined;
    // A short title is kept trimmed, and a cleared one removed, as `rex update --short-title=` and edit_item do.
    if (typeof fieldUpdates.shortTitle === "string") fieldUpdates.shortTitle = fieldUpdates.shortTitle.trim() || undefined;
    // An assignee is matched exactly by `ndx work --mine`: trimmed, and empty
    // removes it, as `rex update --assignee=` and edit_item do.
    if (typeof fieldUpdates.assignee === "string") fieldUpdates.assignee = fieldUpdates.assignee.trim() || undefined;
    // Completion first, as `rex update` does: a refused completion throws before
    // anything is written, so a PATCH never half-applies.
    const completion = completing ? await completeV2Work(store, itemId) : undefined;
    let retitledTo: string | undefined;
    let droppedShortTitle = false;
    if (Object.keys(fieldUpdates).length > 0 || !completing) {
      try {
        await store.withTransaction(async (doc) => {
          const target = "prioritized" in fieldUpdates ? findItemById(doc.items, itemId) : null;
          if (target && !PRIORITIZABLE_TYPES.has(itemTypeOf(target))) {
            throw new Error(`Only a change (an epic on a v1 PRD) can be prioritized; "${target.title}" is a ${itemTypeOf(target)}`);
          }
          // A new title with no short title of its own: the stored one named
          // the old title, so it goes, and rex writes another after the save.
          const before = typeof fieldUpdates.title === "string" && !("shortTitle" in updates) ? findItemById(doc.items, itemId) : null;
          if (before && before.title !== fieldUpdates.title) {
            retitledTo = fieldUpdates.title as string;
            if (shortTitleField(before).shortTitle) {
              fieldUpdates.shortTitle = undefined;
              droppedShortTitle = true;
            }
          }
          // A new short title or title (a dropped short title included), or a
          // reopen, is refused naming the open item that already shows the
          // name; checked under the lock the write holds.
          nameCheckBeforeWrite(itemId, { ...fieldUpdates, status: updates.status } as NameFields)?.(doc.items);
          if (!updateInTree(doc.items, itemId, fieldUpdates as Partial<PRDItem>)) {
            throw new ItemNotFoundError(`Item "${itemId}" not found`);
          }
        });
      } catch (err) {
        if (!completing) throw err;
        // The completion is already on disk: publish it, and say the fields were not saved.
        await publishItemUpdate(ctx, store, itemId, { status: "completed" }, broadcast);
        const message = errorMessage(err);
        throw new Error(`Completed "${itemId}", but its other fields were not saved: ${message}`);
      }
    }
    const cascade = !completing && updates.status === "completed"
      ? await cascadeV1Completion(ctx, store, [itemId])
      : { completed: [] };
    const autoCompleted = cascade.completed;
    await publishItemUpdate(ctx, store, itemId, updates, broadcast);
    // The item event names one item; the ancestors that closed with it need a
    // whole-tree refresh in every open viewer. So does a short title the
    // retitle dropped, which the event's own fields do not carry.
    if (autoCompleted.length > 0 || droppedShortTitle) broadcastPrdChanged(broadcast);
    if (retitledTo !== undefined) void nameInBackground(ctx, [{ id: itemId, title: retitledTo }], broadcast, store);
    // Say why a change was held open or left unapplied (rex.applyOn), so the dashboard can.
    jsonResponse(res, 200, {
      ok: true,
      ...(completion?.reason ? { applied: completion.applied, reason: completion.reason } : {}),
      ...(autoCompleted.length > 0 ? { autoCompleted } : {}),
      ...(cascade.error ? { autoCompleteError: cascade.error } : {}),
    });
  } catch (err) {
    const message = errorMessage(err);
    if (err instanceof ItemNotFoundError) {
      errorResponse(res, 404, message);
    } else if (message.startsWith("No live ")) {
      errorResponse(res, 404, message);
    } else if (message.includes("Could not acquire PRD lock")) {
      // Names the holder's PID — pass it through rather than retrying.
      errorResponse(res, 409, message);
    } else {
      errorResponse(res, 400, message);
    }
  }
  return true;
}

/** Handle POST / DELETE /api/rex/items/:id/links — the item's link to a tracker work item. */
async function handleItemLink(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: ServerContext,
  itemId: string,
  action: LinkAction,
  broadcast?: WebSocketBroadcaster,
): Promise<boolean> {
  const body = await readJsonObject(req, res);
  if (typeof body === "string") {
    errorResponse(res, 400, body);
    return true;
  }
  const result = await changeItemLink(ctx.rexDir, itemId, body.ref, action);
  if (!result.ok) {
    errorResponse(res, result.status, result.error);
    return true;
  }
  if (result.changed) {
    appendLog(ctx, {
      timestamp: new Date().toISOString(),
      event: "item_edited",
      itemId,
      detail: `${action === "link" ? "Linked" : "Unlinked"} "${result.title}" ${action === "link" ? "to" : "from"} ${String(body.ref).trim()} (via web)`,
    });
    broadcast?.({ type: "rex:item-updated", itemId, updates: { links: result.refs }, timestamp: new Date().toISOString() });
  }
  jsonResponse(res, 200, { ok: true, changed: result.changed, refs: result.refs });
  return true;
}

/**
 * Handle POST /api/rex/items/:id/attachments — store images in the folder of
 * change `itemId` (v2 only). `data` is the image's bytes in base64. Rex checks
 * each image's type, signature and size and refuses the whole call, writing
 * nothing, when one fails; that refusal is a 400. The tree is unchanged, so
 * nothing is broadcast.
 */
async function handleItemAttach(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: ServerContext,
  itemId: string,
): Promise<boolean> {
  const body = await readJsonObject(req, res);
  if (typeof body === "string") {
    errorResponse(res, 400, body);
    return true;
  }
  const raw = (body as { images?: unknown }).images;
  if (!Array.isArray(raw) || raw.length === 0) {
    errorResponse(res, 400, "images must be a non-empty array of { name, mediaType, data }");
    return true;
  }
  const images = [];
  for (const entry of raw) {
    const { name, mediaType, data } = (entry ?? {}) as { name?: unknown; mediaType?: unknown; data?: unknown };
    if (typeof mediaType !== "string" || typeof data !== "string") {
      errorResponse(res, 400, "Each image needs a mediaType and base64 data");
      return true;
    }
    images.push({ name: typeof name === "string" ? name : "", mediaType, data: Buffer.from(data, "base64") });
  }
  try {
    const written = await attachImages(ctx.rexDir, itemId, images);
    appendLog(ctx, {
      timestamp: new Date().toISOString(),
      event: "item_edited",
      itemId,
      detail: `Attached ${written.length} image${written.length === 1 ? "" : "s"} (via web)`,
    });
    jsonResponse(res, 200, { ok: true, files: written.map((path) => basename(path)) });
  } catch (err) {
    errorResponse(res, err instanceof AttachmentError ? 400 : 500, errorMessage(err));
  }
  return true;
}

/** Handle DELETE /api/rex/items/:id — remove item and all descendants */
async function handleItemDelete(
  res: ServerResponse,
  ctx: ServerContext,
  itemId: string,
  broadcast?: WebSocketBroadcaster,
): Promise<boolean> {
  // Use the PRDStore so writes go to the correct backend (prd_tree/ or
  // prd.md) rather than always writing to prd.md via savePRDSync.
  const store = await resolveStore(ctx.rexDir);
  const item = await store.getItem(itemId);
  if (!item) {
    errorResponse(res, 404, `Item "${itemId}" not found`);
    return true;
  }

  const title = item.title;
  const type = itemTypeOf(item);
  const level = levelOf(type);
  try {
    await store.removeItem(itemId);
  } catch (err) {
    errorResponse(res, 404, `Item "${itemId}" could not be removed: ${errorMessage(err)}`);
    return true;
  }

  const updatedDoc = await store.loadDocument();
  refreshPRDCache(ctx.rexDir, updatedDoc);

  // Append log entry
  const logPath = join(ctx.rexDir, "execution-log.jsonl");
  const logEntry = {
    timestamp: new Date().toISOString(),
    event: "item_deleted",
    itemId,
    detail: `Deleted ${type} "${title}" and its descendants (via web)`,
  };
  try {
    appendFileSync(logPath, JSON.stringify(logEntry) + "\n");
  } catch {
    // Non-fatal — log file may not exist yet
  }

  // Broadcast change to connected WebSocket clients
  if (broadcast) {
    const timestamp = new Date().toISOString();
    broadcast({
      type: "rex:item-deleted",
      itemId,
      itemType: type,
      level,
      title,
      timestamp,
    });
    // Also broadcast generic prd-changed so sidebar status indicators refresh
    broadcast({
      type: "rex:prd-changed",
      timestamp,
    });
  }

  jsonResponse(res, 200, { ok: true, id: itemId, type, level, title });
  return true;
}

/** Handle POST /api/rex/items — add a new item */
async function handleItemAdd(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: ServerContext,
  broadcast?: WebSocketBroadcaster,
): Promise<boolean> {
  try {
    const body = await readBody(req, res);
    const input = JSON.parse(body) as {
      title?: string;
      /** Node type (`change`, `task`, …). `level` is the accepted v1 spelling. */
      type?: string;
      level?: string;
      parentId?: string;
      /** Plain-language summary for a non-coder. */
      summary?: string;
      description?: string;
      priority?: string;
      tags?: string[];
      acceptanceCriteria?: string[];
      /** v2 change only: capability or constraint ids it touches, so it skips the Inbox. */
      touches?: string[];
    };

    if (!input.title || input.title.trim().length === 0) {
      errorResponse(res, 400, "Missing required field: title");
      return true;
    }

    // Use the PRDStore so writes go to the correct backend (prd_tree/ or
    // prd.md) rather than always writing to prd.md via savePRDSync — the
    // same fix already applied to handleItemPatch below. Writing only
    // through savePRDSync left the real folder tree untouched, so the next
    // folder-tree-watcher-triggered cache refresh (start.ts's
    // refreshPRDCache) silently reverted the addition — the item vanished
    // on reload.
    const store = await resolveStore(ctx.rexDir);

    // v2: with no parent the item is a change in the Inbox, placed later; with
    // one it is the parent's child (a task under a change, a subtask under a
    // task). Levels are a v1 notion and are ignored.
    if (isChangeLayerStore(store)) {
      if (input.parentId) {
        return await addV2Child(res, ctx, store, { ...input, parentId: input.parentId, title: input.title.trim() }, broadcast);
      }
      if (input.type !== undefined && input.type !== "change") {
        errorResponse(
          res,
          400,
          `Quick Add on a v2 project creates a change, not a ${String(input.type)}. ` +
            'Omit type (or send "change") for an Inbox change, or add it from its parent\'s detail panel (or `rex add --type=<type> --parent=<id>`).',
        );
        return true;
      }
      return await addInboxChange(res, ctx, store, { ...input, title: input.title.trim() }, broadcast);
    }

    const parentId = input.parentId;
    let parent: PRDItem | null = null;
    if (parentId) {
      parent = await store.getItem(parentId);
      if (!parent) {
        errorResponse(res, 400, `Parent "${parentId}" not found`);
        return true;
      }
    }

    // Resolve the type: explicit > the parent's child type > the root type.
    const parentType = parent ? itemTypeOf(parent) : undefined;
    const requested = itemTypeOf(input);
    let type: ItemType;
    if (requested) {
      if (!isItemType(requested)) {
        errorResponse(res, 400, `Unknown type: "${requested}"`);
        return true;
      }
      type = requested;
    } else if (parentType) {
      const inferred = childTypeOf(parentType);
      if (!inferred) {
        errorResponse(res, 400, `Cannot infer a child type for a ${parentType}`);
        return true;
      }
      type = inferred;
    } else {
      type = "epic";
    }

    // Validate the parent-child relationship before touching the store.
    if (!isValidParentType(type, parentType ?? null)) {
      const allowed = parentTypesOf(type);
      if (!parentId) {
        errorResponse(res, 400, `A ${type} requires a parent (${allowed.join(" or ")})`);
      } else {
        errorResponse(res, 400, `A ${type} must be a child of a ${allowed.join(" or ")}, not a ${parentType}`);
      }
      return true;
    }

    // The store behind this route is still v1, which has no level for a
    // product-layer node. Refusing names the reason rather than writing the
    // node out as an epic that reads back as something it is not.
    const level = levelOf(type, parentType);
    if (!level) {
      const why = isProductType(type)
        ? `the product layer is not writable through this route yet`
        : `it has no v1 level`;
      errorResponse(res, 400, `Cannot add a ${type}: ${why}`);
      return true;
    }

    const id = randomUUID();
    const item: PRDItem = {
      id,
      title: input.title.trim(),
      status: "pending",
      level,
    };

    Object.assign(item, summaryField(input));
    if (input.description) item.description = input.description;
    if (input.priority && isPriority(input.priority)) item.priority = input.priority;
    if (input.tags && Array.isArray(input.tags)) item.tags = input.tags;
    if (input.acceptanceCriteria && Array.isArray(input.acceptanceCriteria)) {
      item.acceptanceCriteria = input.acceptanceCriteria;
    }

    await store.addItem(item, parentId);

    // Refresh the in-process cache immediately so subsequent loadPRDSync
    // calls (including this same request's response and any fetch before
    // the watcher fires) see the change right away.
    const updatedDoc = await store.loadDocument();
    refreshPRDCache(ctx.rexDir, updatedDoc);

    // Log the addition
    appendLog(ctx, {
      timestamp: new Date().toISOString(),
      event: "item_added",
      itemId: id,
      detail: `Added ${type}: ${item.title} (via web)`,
    });

    broadcastPrdChanged(broadcast);
    void nameInBackground(ctx, [{ id, title: item.title }], broadcast, store);

    // `level` rides along for a client still reading the v1 spelling.
    jsonResponse(res, 201, { ok: true, id, type, level, title: item.title });
  } catch (err) {
    errorResponse(res, 400, errorMessage(err));
  }
  return true;
}

/**
 * Add an Inbox change to a v2 tree: a root change that neither amends nor
 * touches anything carries `needsPlacement`, as rex's `add_item` makes it. A
 * non-empty `touches` takes {@link addPlacedChange} instead.
 * Slug and rule checks are the change-layer store's.
 */
async function addInboxChange(
  res: ServerResponse,
  ctx: ServerContext,
  store: Parameters<typeof completeV2Work>[0],
  input: { title: string; summary?: string; description?: string; priority?: string; tags?: string[]; acceptanceCriteria?: string[]; touches?: unknown },
  broadcast?: WebSocketBroadcaster,
): Promise<boolean> {
  if (input.touches !== undefined) {
    const { touches } = input;
    if (!Array.isArray(touches) || touches.some((t) => typeof t !== "string" || !t.trim())) {
      errorResponse(res, 400, "touches must be an array of capability or constraint ids");
      return true;
    }
    if (touches.length > 0) return await addPlacedChange(res, ctx, store, { ...input, touches: touches as string[] }, broadcast);
  }
  const id = randomUUID();
  const item = { id, title: input.title, status: "pending", level: "epic", type: "change", needsPlacement: true } as PRDItem;
  Object.assign(item, summaryField(input));
  if (input.description) item.description = input.description;
  if (input.priority && isPriority(input.priority)) item.priority = input.priority;
  if (Array.isArray(input.tags)) item.tags = input.tags;
  if (Array.isArray(input.acceptanceCriteria)) item.acceptanceCriteria = input.acceptanceCriteria;

  await store.addItem(item);
  refreshPRDCache(ctx.rexDir, await store.loadDocument());
  appendLog(ctx, {
    timestamp: new Date().toISOString(),
    event: "item_added",
    itemId: id,
    detail: `Added change: ${input.title} (via web)`,
  });
  broadcastPrdChanged(broadcast);
  void nameInBackground(ctx, [{ id, title: input.title }], broadcast, store);
  jsonResponse(res, 201, { ok: true, id, type: "change", title: input.title, needsPlacement: true });
  return true;
}

/**
 * Add a root change that already touches product nodes, so it skips the Inbox.
 * Rex's add rule resolves each id to a live capability or constraint and refuses
 * otherwise; it sets `needsPlacement` only for a change with no target.
 */
async function addPlacedChange(
  res: ServerResponse,
  ctx: ServerContext,
  store: Parameters<typeof completeV2Work>[0],
  input: { title: string; summary?: string; description?: string; priority?: string; tags?: string[]; acceptanceCriteria?: string[]; touches: string[] },
  broadcast?: WebSocketBroadcaster,
): Promise<boolean> {
  const node = await addV2NodeOrRefuse(res, store, {
    type: "change",
    title: input.title,
    touches: input.touches.map((t) => t.trim()),
    ...summaryField(input),
    description: input.description || undefined,
    acceptanceCriteria: Array.isArray(input.acceptanceCriteria) ? input.acceptanceCriteria : undefined,
    tags: Array.isArray(input.tags) ? input.tags : undefined,
    priority: input.priority && isPriority(input.priority) ? input.priority : undefined,
  });
  if (!node) return true;

  refreshPRDCache(ctx.rexDir, await store.loadDocument());
  const timestamp = new Date().toISOString();
  appendLog(ctx, { timestamp, event: "item_added", itemId: node.id, detail: `Added change: ${node.title} (via web)` });
  appendLog(ctx, { timestamp, event: "change_placed", itemId: node.id, detail: `touches ${input.touches.join(", ")} (via web)` });
  if (broadcast) broadcast({ type: "rex:prd-changed", timestamp });
  void nameInBackground(ctx, [{ id: node.id, title: node.title }], broadcast, store);
  jsonResponse(res, 201, { ok: true, id: node.id, type: "change", title: node.title, needsPlacement: false });
  return true;
}

/** The child a v2 parent takes: a change takes tasks, a task subtasks. */
const V2_CHILD_TYPE: Readonly<Record<string, "task" | "subtask">> = { change: "task", task: "subtask" };

/** Rex's own refusals of an add, matched by name so no error class crosses the gateway. */
const V2_ADD_REFUSALS: ReadonlySet<string> = new Set(["AddChangeNodeError", "ClosedChangeError", "ChangeLayerWriteError"]);

/** What rex's add rule takes for one node. */
type V2AddInput = Parameters<typeof addChangeNode>[1];

/**
 * Add one node through rex's add rule inside the change-layer store's
 * transaction, or answer why not and resolve null. As PATCH: a held lock is
 * 409 and names the holder's PID; rex's refusal (a closed change, a broken v2
 * rule) is 400 with its reason; anything else is 500.
 */
async function addV2NodeOrRefuse(
  res: ServerResponse,
  store: Parameters<typeof completeV2Work>[0],
  input: V2AddInput,
): Promise<{ id: string; title: string } | null> {
  try {
    const { result } = await store.withModelTransaction((model) => {
      const added = addChangeNode(model.tree, input, { now: new Date() });
      return { tree: added.tree, result: added.node };
    });
    return result;
  } catch (err) {
    const message = errorMessage(err);
    if (message.includes("Could not acquire PRD lock")) {
      errorResponse(res, 409, message);
    } else if (err instanceof Error && (V2_ADD_REFUSALS.has(err.name) || message.includes(" has invalid intent: "))) {
      errorResponse(res, 400, message);
    } else {
      errorResponse(res, 500, message);
    }
    return null;
  }
}

/**
 * Add a task under a change (or a subtask under a task) on a v2 tree, through
 * rex's own add rule inside the change-layer store's transaction: a closed
 * change is refused, a first task splits an in-progress change, and the slug
 * is rex's.
 */
async function addV2Child(
  res: ServerResponse,
  ctx: ServerContext,
  store: Parameters<typeof completeV2Work>[0],
  input: {
    title: string;
    parentId: string;
    type?: string;
    description?: string;
    priority?: string;
    tags?: string[];
    acceptanceCriteria?: string[];
  },
  broadcast?: WebSocketBroadcaster,
): Promise<boolean> {
  const parent = await store.getItem(input.parentId);
  if (!parent) {
    errorResponse(res, 404, `Parent "${input.parentId}" not found`);
    return true;
  }
  const parentType = itemTypeOf(parent);
  const type = V2_CHILD_TYPE[parentType];
  if (!type) {
    errorResponse(res, 400, `A ${parentType} takes no children on a v2 project`);
    return true;
  }
  if (input.type !== undefined && input.type !== type) {
    errorResponse(res, 400, `A ${parentType} takes a ${type}, not a ${String(input.type)}`);
    return true;
  }

  const node = await addV2NodeOrRefuse(res, store, {
    type,
    title: input.title,
    parentId: parent.id,
    ...summaryField(input),
    description: input.description || undefined,
    acceptanceCriteria: Array.isArray(input.acceptanceCriteria) ? input.acceptanceCriteria : undefined,
    tags: Array.isArray(input.tags) ? input.tags : undefined,
    // A subtask carries no priority: a sent one goes through so rex's add
    // rule refuses it (400, "A subtask does not carry priority") rather
    // than the route answering 201 with the pick silently dropped.
    priority: type === "subtask"
      ? (input.priority ? input.priority as V2AddInput["priority"] : undefined)
      : input.priority && isPriority(input.priority) ? input.priority : undefined,
  });
  if (!node) return true;

  refreshPRDCache(ctx.rexDir, await store.loadDocument());
  appendLog(ctx, {
    timestamp: new Date().toISOString(),
    event: "item_added",
    itemId: node.id,
    detail: `Added ${type}: ${node.title} (via web)`,
  });
  broadcastPrdChanged(broadcast);
  void nameInBackground(ctx, [{ id: node.id, title: node.title }], broadcast, store);
  jsonResponse(res, 201, { ok: true, id: node.id, type, title: node.title, parentId: parent.id });
  return true;
}

/** Handle PATCH /api/rex/items/bulk — the single PATCH's fields, applied to many ids */
async function handleBulkUpdate(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: ServerContext,
  broadcast?: WebSocketBroadcaster,
): Promise<boolean> {
  try {
    const body = await readBody(req, res);
    const input = JSON.parse(body) as {
      ids: string[];
      updates: Record<string, unknown>;
    };

    if (!Array.isArray(input.ids) || input.ids.length === 0) {
      errorResponse(res, 400, "Missing required field: ids (array of item IDs)");
      return true;
    }
    if (!input.updates || typeof input.updates !== "object") {
      errorResponse(res, 400, "Missing required field: updates");
      return true;
    }

    // The same field rules as the single PATCH, so the bulk route cannot write
    // what that one refuses (`run`, ids, timestamps, an empty title).
    const problem = validateItemPatch(input.updates)
      ?? ("prioritized" in input.updates ? `"prioritized" is set per change, through PATCH /api/rex/items/:id` : null);
    if (problem) {
      errorResponse(res, 400, problem);
      return true;
    }
    // A short title is unique among open items, so one value set on several
    // ids always collides: it has no valid bulk use.
    if ("shortTitle" in input.updates) {
      errorResponse(res, 400, `Field "shortTitle" cannot be changed through the bulk route: a short title is unique among open items, so edit it per item (PATCH /api/rex/items/:id).`);
      return true;
    }

    // Use the PRDStore's transaction so writes go to the correct backend
    // (prd_tree/ or prd.md) rather than always writing to prd.md via
    // savePRDSync.
    const store = await resolveStore(ctx.rexDir);
    // `applied` and `reason` appear only when rex held a change open or left it
    // unapplied (rex.applyOn), as in the single PATCH's answer.
    const results: Array<{ id: string; ok: boolean; error?: string; applied?: boolean; reason?: string }> = [];
    // As the single PATCH: on a v2 tree "completed" goes through rex's
    // completion (closes a change with its last task, applies amendments to the
    // product layer); any other field or status goes through the store.
    const completing = input.updates.status === "completed" && isChangeLayerStore(store);
    const fieldUpdates = { ...input.updates };
    if (completing) delete fieldUpdates.status;
    // As the single PATCH: trimmed, and empty removes it.
    if (typeof fieldUpdates.assignee === "string") fieldUpdates.assignee = fieldUpdates.assignee.trim() || undefined;
    const writeFields = !completing || Object.keys(fieldUpdates).length > 0;
    let updatedDoc: Awaited<ReturnType<typeof store.loadDocument>>;
    let autoCompleteError: string | undefined;
    if (completing) {
      // Completion runs first and fields are written only for the ids it
      // completed, so a refused completion writes nothing of its own. A change
      // selected with its tasks is refused while a task listed after it is
      // still open, so a refused id is retried after any pass that completed
      // something.
      const before = await store.loadDocument();
      for (const id of input.ids) results.push({ id, ok: Boolean(findItemById(before.items, id)) });
      let pending = results.filter((r) => r.ok);
      while (pending.length > 0) {
        const refused: typeof pending = [];
        for (const result of pending) {
          try {
            const completion = await completeV2Work(store, result.id);
            delete result.error;
            if (completion.reason) {
              result.applied = completion.applied;
              result.reason = completion.reason;
            }
          } catch (err) {
            result.error = errorMessage(err);
            refused.push(result);
          }
        }
        if (refused.length === pending.length) break;
        pending = refused;
      }
      for (const result of pending) result.ok = !result.error;
      updatedDoc = await store.loadDocument();
      // A change that closed with its last task refuses its own call (not
      // open). Report the outcome, not the call: completed is what was asked.
      for (const result of results) {
        if (!result.ok && result.error && findItemById(updatedDoc.items, result.id)?.status === "completed") {
          result.ok = true;
          delete result.error;
        }
      }
      if (writeFields) {
        try {
          updatedDoc = await store.withTransaction(async (doc) => {
            for (const result of results) {
              if (result.ok) updateInTree(doc.items, result.id, { ...fieldUpdates });
            }
            return doc;
          });
        } catch (err) {
          // The completions are on disk; report them and fall through to the
          // cache refresh and broadcast below.
          const message = errorMessage(err);
          for (const result of results) {
            if (!result.ok) continue;
            result.ok = false;
            result.error = `completed, but its other fields were not saved: ${message}`;
          }
        }
      }
    } else {
      updatedDoc = await store.withTransaction(async (doc) => {
        for (const id of input.ids) {
          // A reopen or new title that would give an item an open item's name
          // is refused for that id alone, as the single PATCH refuses it.
          try {
            nameCheckBeforeWrite(id, fieldUpdates as NameFields)?.(doc.items);
          } catch (err) {
            results.push({ id, ok: false, error: errorMessage(err) });
            continue;
          }
          // Cloned per item to get independent timestamps
          results.push({ id, ok: updateInTree(doc.items, id, { ...fieldUpdates }) });
        }
        return doc;
      });
      if (input.updates.status === "completed") {
        autoCompleteError = (await cascadeV1Completion(ctx, store, results.filter((r) => r.ok).map((r) => r.id))).error;
        updatedDoc = await store.loadDocument();
      }
    }
    for (const result of results) {
      if (!result.ok && !result.error) result.error = "not found";
    }
    refreshPRDCache(ctx.rexDir, updatedDoc);

    // Log the bulk update
    const successCount = results.filter((r) => r.ok).length;
    appendLog(ctx, {
      timestamp: new Date().toISOString(),
      event: "bulk_update",
      detail: `Bulk updated ${successCount}/${input.ids.length} items (via web)`,
    });

    broadcastPrdChanged(broadcast);

    jsonResponse(res, 200, { ok: true, results, ...(autoCompleteError ? { autoCompleteError } : {}) });
  } catch (err) {
    errorResponse(res, 400, errorMessage(err));
  }
  return true;
}

/** Handle POST /api/rex/items/merge — consolidate/merge sibling items */
async function handleItemMerge(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: ServerContext,
  broadcast?: WebSocketBroadcaster,
): Promise<boolean> {
  try {
    const body = await readBody(req, res);
    const input = JSON.parse(body) as {
      sourceIds: string[];
      targetId: string;
      preview?: boolean;
      title?: string;
      description?: string;
    };

    if (!Array.isArray(input.sourceIds) || input.sourceIds.length < 2) {
      errorResponse(res, 400, "sourceIds must be an array of at least 2 item IDs");
      return true;
    }
    if (!input.targetId || typeof input.targetId !== "string") {
      errorResponse(res, 400, "targetId is required");
      return true;
    }

    const store = await resolveStore(ctx.rexDir);
    // On a v2 tree only sibling changes merge, through rex's mergeChanges.
    const v2 = isChangeLayerStore(store);
    const options = {
      ...(input.title ? { title: input.title } : {}),
      ...(input.description !== undefined ? { description: input.description } : {}),
    };

    // Preview mode — read-only, no store mutation needed.
    if (input.preview) {
      const doc = await store.loadDocument();
      const validation = (v2 ? validateChangesMerge : validateMerge)(doc.items, input.sourceIds, input.targetId);
      if (!validation.valid) {
        errorResponse(res, 400, validation.error!);
        return true;
      }
      const preview = previewMerge(doc.items, input.sourceIds, input.targetId, options);
      jsonResponse(res, 200, { ok: true, preview });
      return true;
    }

    // Execute merge via the PRDStore's transaction so writes go to the
    // correct backend (prd_tree/ or prd.md) rather than always writing to
    // prd.md via savePRDSync. A refused merge mutates nothing.
    let outcome: ChangesMergeOutcome | undefined;
    const updatedDoc = await store.withTransaction(async (doc) => {
      if (v2) {
        outcome = mergeChanges(doc.items, input.sourceIds, input.targetId, options);
        return doc;
      }
      const validation = validateMerge(doc.items, input.sourceIds, input.targetId);
      outcome = validation.valid
        ? { valid: true, result: mergeItems(doc.items, input.sourceIds, input.targetId, options) }
        : { valid: false, error: validation.error! };
      return doc;
    });

    if (!outcome) {
      errorResponse(res, 500, "Merge did not produce a result");
      return true;
    }
    if (!outcome.valid) {
      errorResponse(res, 400, outcome.error);
      return true;
    }
    const result = outcome.result;

    refreshPRDCache(ctx.rexDir, updatedDoc);

    // Log the merge
    appendLog(ctx, {
      timestamp: new Date().toISOString(),
      event: "items_merged",
      itemId: input.targetId,
      detail: `Merged ${input.sourceIds.length} items into "${input.targetId}". Absorbed: ${result.absorbedIds.join(", ")}. ${result.reparentedChildIds.length} children reparented, ${result.rewrittenDependencyCount} dependency refs rewritten (via web).`,
    });

    broadcastPrdChanged(broadcast);

    jsonResponse(res, 200, { ok: true, ...result });
  } catch (err) {
    errorResponse(res, 400, errorMessage(err));
  }
  return true;
}
