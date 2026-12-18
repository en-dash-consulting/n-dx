/**
 * Analysis and proposal routes: analyze, proposals, smart-add, batch-import.
 *
 * These routes trigger rex CLI analysis, manage pending proposals,
 * and handle natural-language-to-PRD conversion.
 */

import type { IncomingMessage, ServerResponse } from "node:http";
import { readFileSync, writeFileSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { exec as foundationExec } from "@n-dx/llm-client";
import type { ServerContext } from "./types.js";
import { jsonResponse, errorResponse, errorMessage, readBody } from "./response-utils.js";
import type { WebSocketBroadcaster } from "./websocket.js";
import { appendLog, loadPRDOr404, broadcastPrdChanged } from "./routes-rex/rex-route-helpers.js";
import { loadPRDSync, refreshPRDCache, shortTitleField, summaryField } from "./prd-io.js";
import { nameInBackground, type UnnamedItem } from "./routes-rex/short-titles.js";
import { resolveEffectiveCliTimeoutMs } from "./routes-cli-timeout.js";
import { resolveOwnPackageCli } from "./own-cli.js";
import { refuseWhileRestricted } from "./trust-gate.js";
import { refuseWhileHeldForUpdate } from "./update-hold.js";
import { startAsyncJob, stopAsyncJob, newAsyncJob } from "./routes-commands.js";
import type { AsyncJobStatus } from "./routes-commands.js";

import {
  type PRDItem,
  type PRDStore,
  type ProposedWork,
  isPriority,
  resolveStore,
  collectAllIds,
  cascadeParentReset,
  prdLayout,
  loadPrdModel,
  isChangeLayerStore,
  changeInputsFromProposals,
  addProposedChanges,
} from "./rex-gateway.js";
import type { V2Tree } from "./rex-gateway.js";
import { completePreviewPlacement } from "./routes-rex/placement.js";
import { buildAreaDetail } from "./routes-rex/product.js";
import { isRootType, itemTypeOf, levelOf } from "../shared/index.js";

/**
 * The v1 levels a captured change and its children are stored as. The capture
 * paths write through the v1 store, so the type has to be resolved to a level
 * here; `levelOf` is the one place that mapping lives.
 */
const CAPTURE_ROOT_LEVEL = levelOf("change")!;
const CAPTURE_CHILD_LEVEL = levelOf("change", "change")!;

/**
 * How to invoke the rex CLI: from this server's own install (see own-cli.ts),
 * never from the analyzed project's node_modules/.bin or a packages/
 * directory inside it. `projectDir` is accepted for the call sites' shape and
 * deliberately unused.
 */
function resolveRexCli(_projectDir: string): { binPath: string; prefixArgs: string[] } {
  const { bin, args } = resolveOwnPackageCli("@n-dx/rex", "rex", "rex");
  return { binPath: bin, prefixArgs: args };
}

// ---------------------------------------------------------------------------
// `rex add --format=json` output
// ---------------------------------------------------------------------------

/**
 * What `rex add --format=json` prints, across both PRD layouts.
 *
 * A v1 tree answers with level-based `proposals`. A v2 tree (product/ and
 * changes/) has no levels: without `--accept` it previews one change per
 * description as `{ preview: true, changes: [...] }` and writes nothing, and
 * with `--accept` it prints the rows it created — a bare object for one
 * change, an array for several. See
 * `packages/rex/src/cli/commands/add-change.ts`.
 */
interface RexAddOutput {
  preview?: boolean;
  changes?: unknown[];
  proposals?: unknown;
  qualityIssues?: unknown;
  added?: number;
}

/** One change `rex add` previewed or created, forwarded to the viewer as it came. */
interface RexChangeRow {
  id: string;
  type: string;
  title: string;
  /** The plain-language summary the preview drafted (`--summarize`). */
  summary?: string;
  /** The short title the same call drafted, for a title past ten words. */
  shortTitle?: string;
  needsPlacement?: boolean;
  placement?: unknown;
}

/** The v2 preview's change rows, or null when this is a v1 proposal payload. */
function v2PreviewChanges(parsed: unknown): unknown[] | null {
  const out = parsed as RexAddOutput | null;
  return out?.preview === true && Array.isArray(out.changes) ? out.changes : null;
}

/**
 * Preview rows with each placement completed for a choice: strength, reasons,
 * the target's area and whether the top pick is tied. The area is read from
 * the project's v2 tree; without one it is left blank rather than failing
 * the preview. A read failure is logged and degrades the areas only: the
 * caller's catch would otherwise read it as unparseable output and show an
 * empty preview for a change rex did report.
 */
async function withPreviewPlacements(ctx: ServerContext, changes: unknown[], area?: PreviewArea): Promise<unknown[]> {
  if (!changes.some((c) => (c as RexChangeRow | null)?.placement)) return changes;
  const tree = area?.tree ?? await previewTree(ctx);
  return changes.map((c) => {
    const row = c as RexChangeRow;
    return row?.placement ? { ...row, placement: completePreviewPlacement(row.placement, tree, area?.targets) } : c;
  });
}

/** The area a preview's shortlist is limited to: the tree it was resolved in and its targets. */
interface PreviewArea {
  id: string;
  tree: V2Tree;
  /** The area's capabilities and the constraints binding it, as the area view shows them. */
  targets: ReadonlySet<string>;
}

/**
 * Resolve the `area` a preview asked for, by id, display id or frozen slug.
 * A string, or an error to answer with: an area needs a v2 tree, and a
 * reference naming no live area is refused so request text never reaches argv.
 */
async function resolvePreviewArea(ctx: ServerContext, ref: unknown): Promise<PreviewArea | string> {
  if (typeof ref !== "string" || ref.trim() === "") return "area must name an area";
  if ((await prdLayout(ctx.rexDir)) !== "v2") return "area needs a v2 PRD, which has product areas";
  const tree = (await loadPrdModel(ctx.rexDir)).tree as V2Tree;
  const area = buildAreaDetail(tree, ref.trim());
  if (!area) return "area does not name a live area in this PRD";
  return { id: area.id, tree, targets: new Set([...area.capabilities, ...area.constraints].map((n) => n.id)) };
}

/** The project's v2 tree for preview areas, or null on v1 or when it cannot be read. */
async function previewTree(ctx: ServerContext): Promise<V2Tree | null> {
  try {
    return (await prdLayout(ctx.rexDir)) === "v2" ? (await loadPrdModel(ctx.rexDir)).tree as V2Tree : null;
  } catch (err) {
    console.warn(`[smart-add-preview] placement areas left blank: ${errorMessage(err)}`);
    return null;
  }
}

/**
 * The rows `rex add --accept` printed on a v2 tree, or null on a v1 payload.
 *
 * A v1 accept answers with an object carrying `proposals`/`added`, which has
 * none of a change row's three required fields, so the shape alone separates
 * them without the route having to detect the layout first.
 */
function v2AcceptedChanges(parsed: unknown): RexChangeRow[] | null {
  if (Array.isArray(parsed)) return parsed as RexChangeRow[];
  const row = parsed as Partial<RexChangeRow> | null;
  const isChangeRow =
    typeof row?.id === "string" && typeof row.type === "string" && typeof row.title === "string";
  return isChangeRow ? [row as RexChangeRow] : null;
}

/**
 * The PRD's own id for a request's `parentId`, or null when the PRD holds no
 * such item.
 *
 * The value handed to `rex add --parent` is the string read from the PRD, not
 * the one read from the request. The child is spawned without a shell, so this
 * is not about quoting — it is that a request value starting with `-` would be
 * read by the CLI's own parser as a flag, and more generally that nothing from
 * the request belongs on a command line unchecked (CodeQL
 * js/command-line-injection). A shape check (a regexp) would be enough in
 * practice but is not something that analysis recognises; an id that provably
 * came from the tree is. The dashboard can only offer a scope the loaded
 * document contains, so a legitimate request always resolves.
 */
function resolveParentId(ctx: ServerContext, requested: unknown): string | null {
  if (typeof requested !== "string" || requested === "") return null;
  const doc = loadPRDSync(ctx.rexDir);
  if (!doc) return null;
  for (const id of collectAllIds(doc.items)) {
    if (id === requested) return id;
  }
  return null;
}

/**
 * A request's optional `parentId` resolved by {@link resolveParentId}:
 * undefined when the request sent none, or null once it has answered 400
 * because the PRD holds no such item.
 */
function requestedParentIdOr400(ctx: ServerContext, res: ServerResponse, requested: unknown): string | undefined | null {
  if (requested === undefined) return undefined;
  const parentId = resolveParentId(ctx, requested);
  if (parentId === null) errorResponse(res, 400, "parentId does not name an item in this PRD");
  return parentId;
}

// ---------------------------------------------------------------------------
// Edited proposal types
// ---------------------------------------------------------------------------

/** Edited proposal shape sent from the proposal editor. */
interface EditedProposalTask {
  title: string;
  /** Plain-language summary for a non-coder, as the model proposed it or the editor changed it. */
  summary?: string;
  /** The proposal's own source, carried through unedited; absent from older editors. */
  source?: string;
  /** The proposal's LoE decomposition, carried through unedited. */
  decomposition?: ProposalDecomposition;
  /**
   * The proposal's status, carried through unedited. `completed` marks a
   * baseline proposal describing code that already exists; on v2 it creates
   * no change, as on Accept.
   */
  status?: string;
  description?: string;
  acceptanceCriteria?: string[];
  priority?: string;
  tags?: string[];
  /** LoE estimate fields from the proposal; carried through unedited. */
  loe?: number;
  loeRationale?: string;
  loeConfidence?: string;
  selected: boolean;
}

/** The LoE fields a proposal task may carry onto the accepted item. */
interface ProposalLoEFields {
  loe?: number;
  loeRationale?: string;
  loeConfidence?: string;
}

/**
 * Valid LoE fields from a proposal task: `loe` a positive finite number,
 * `loeRationale` a string, `loeConfidence` low/medium/high. Anything else is
 * dropped. Mirrors rex's `pickLoEFields`, which the gateway does not export.
 */
function pickLoEFields(task: ProposalLoEFields): Partial<PRDItem> {
  const out: Record<string, unknown> = {};
  if (typeof task.loe === "number" && Number.isFinite(task.loe) && task.loe > 0) out.loe = task.loe;
  if (typeof task.loeRationale === "string") out.loeRationale = task.loeRationale;
  const c = task.loeConfidence;
  if (c === "low" || c === "medium" || c === "high") out.loeConfidence = c;
  return out;
}

/** An oversized proposal task's breakdown: its proposed subtasks. */
interface ProposalDecomposition {
  children: Array<{
    title: string;
    source?: string;
    summary?: string;
    description?: string;
    acceptanceCriteria?: string[];
    priority?: string;
    tags?: string[];
    status?: string;
  }>;
}

interface EditedProposalFeature {
  title: string;
  source?: string;
  summary?: string;
  description?: string;
  /** If set, nest tasks under this existing feature instead of creating a new one. */
  existingId?: string;
  tasks: EditedProposalTask[];
  selected: boolean;
}

interface EditedProposal {
  epic: { title: string; source?: string; description?: string; existingId?: string };
  features: EditedProposalFeature[];
  selected: boolean;
}

/** Validate an edited proposal tree. Returns an array of error messages. */
function validateEditedProposals(proposals: EditedProposal[]): string[] {
  const errors: string[] = [];
  for (let pi = 0; pi < proposals.length; pi++) {
    const p = proposals[pi];
    if (!p.selected) continue;
    if (!p.epic?.title?.trim()) {
      errors.push(`Proposal ${pi + 1}: epic title is required`);
    }
    for (let fi = 0; fi < (p.features ?? []).length; fi++) {
      const f = p.features[fi];
      if (!f.selected) continue;
      if (!f.title?.trim()) {
        errors.push(`Proposal ${pi + 1}, feature ${fi + 1}: title is required`);
      }
      for (let ti = 0; ti < (f.tasks ?? []).length; ti++) {
        const t = f.tasks[ti];
        if (!t.selected) continue;
        if (!t.title?.trim()) {
          errors.push(`Proposal ${pi + 1}, feature ${fi + 1}, task ${ti + 1}: title is required`);
        }
      }
    }
  }
  return errors;
}

/**
 * Compute a confidence score (0-100) for a set of proposals based on quality heuristics.
 * Higher scores indicate more complete, well-structured proposals.
 */
function computeConfidence(proposals: Record<string, unknown>[]): number {
  if (proposals.length === 0) return 0;

  let score = 50; // Base score for having any proposals

  for (const p of proposals) {
    const epic = p.epic as Record<string, unknown> | undefined;
    const features = (p.features ?? []) as Record<string, unknown>[];

    // Epic quality
    if (epic?.title && typeof epic.title === "string" && epic.title.length > 5) score += 5;
    if (epic?.description) score += 3;

    // Feature quality
    for (const f of features) {
      if (f.title && typeof f.title === "string" && f.title.length > 5) score += 2;
      if (f.description) score += 2;

      const tasks = (f.tasks ?? []) as Record<string, unknown>[];
      for (const t of tasks) {
        if (t.title && typeof t.title === "string" && t.title.length > 5) score += 1;
        if (t.description) score += 1;
        if (t.acceptanceCriteria && Array.isArray(t.acceptanceCriteria) && t.acceptanceCriteria.length > 0) score += 2;
        if (t.priority) score += 1;
      }
    }
  }

  return Math.min(100, score);
}

/** Format extension for batch import items. */
const BATCH_FORMAT_EXT: Record<string, string> = {
  text: ".txt",
  markdown: ".md",
  json: ".json",
};

// ---------------------------------------------------------------------------
// Route dispatcher
// ---------------------------------------------------------------------------

/** POST routes in {@link routeProposals} that spawn the rex CLI. */
const TRUST_GATED_PROPOSAL_POSTS = new Set(["analyze", "smart-add-preview", "smart-add-accept", "batch-import"]);

/** Analysis and proposal routes: analyze, proposals, smart-add, batch-import. */
export function routeProposals(
  path: string, method: string,
  req: IncomingMessage, res: ServerResponse, ctx: ServerContext,
  broadcast?: WebSocketBroadcaster,
): boolean | Promise<boolean> {
  // The routes that spawn rex on this repository wait until its execution
  // config has been accepted (see trust-gate.ts).
  if (method === "POST" && TRUST_GATED_PROPOSAL_POSTS.has(path) && refuseWhileRestricted(res, ctx.projectDir)) {
    return true;
  }

  // POST /api/rex/analyze — start analysis as a background job
  if (path === "analyze" && method === "POST") {
    // Not in the hub's queue, so its update hold is applied here.
    if (refuseWhileHeldForUpdate(res)) return true;
    return handleAnalyze(req, res, ctx, broadcast);
  }

  // GET /api/rex/analyze/status — poll the running/last analysis job
  if (path === "analyze/status" && method === "GET") {
    return handleAnalyzeStatus(res);
  }

  // POST /api/rex/analyze/stop — interrupt it (the job tray's Stop)
  if (path === "analyze/stop" && method === "POST") {
    return stopAsyncJob(res, analyzeJob, "Analyze");
  }

  // GET /api/rex/proposals — get pending proposals
  if (path === "proposals" && method === "GET") {
    return handleGetProposals(res, ctx);
  }

  // POST /api/rex/proposals/accept — accept pending proposals
  if (path === "proposals/accept" && method === "POST") {
    return handleAcceptProposals(req, res, ctx, broadcast);
  }

  // POST /api/rex/proposals/accept-edited — accept edited proposals (inline-edited data)
  if (path === "proposals/accept-edited" && method === "POST") {
    return handleAcceptEditedProposals(req, res, ctx, broadcast);
  }

  // POST /api/rex/smart-add-preview — generate proposals from natural language (real-time preview)
  if (path === "smart-add-preview" && method === "POST") {
    return handleSmartAddPreview(req, res, ctx);
  }

  // POST /api/rex/smart-add-accept — create the changes a v2 preview showed
  if (path === "smart-add-accept" && method === "POST") {
    return handleSmartAddAccept(req, res, ctx, broadcast);
  }

  // POST /api/rex/batch-import — process multiple ideas from various sources
  if (path === "batch-import" && method === "POST") {
    return handleBatchImport(req, res, ctx, broadcast);
  }

  // POST /api/rex/capture-next-steps — capture sourcevision next-step
  // recommendations as PRD items (Overview panel action)
  if (path === "capture-next-steps" && method === "POST") {
    return handleCaptureNextSteps(req, res, ctx, broadcast);
  }

  // POST /api/rex/capture-recommendations — add the Analyze dashboard's
  // recommendations to the PRD (an Inbox change each on v2)
  if (path === "capture-recommendations" && method === "POST") {
    return handleCaptureRecommendations(req, res, ctx, broadcast);
  }

  // POST /api/rex/capture-ask — capture a SourceVision Ask exchange as a PRD
  // task (Ask panel action)
  if (path === "capture-ask" && method === "POST") {
    return handleCaptureAsk(req, res, ctx, broadcast);
  }

  return false;
}

// ---------------------------------------------------------------------------
// Next-steps capture
// ---------------------------------------------------------------------------

/** Title of the epic that collects captured sourcevision next steps. */
const CAPTURE_EPIC_TITLE = "SourceVision Next Steps";

/** Normalize a title for duplicate comparison. */
function normalizeTitle(title: string): string {
  return title.trim().toLowerCase().replace(/\s+/g, " ");
}

/** Collect normalized titles of every item in the tree. */
function collectNormalizedTitles(items: PRDItem[], into: Set<string>): Set<string> {
  for (const item of items) {
    into.add(normalizeTitle(item.title));
    if (item.children) collectNormalizedTitles(item.children, into);
  }
  return into;
}

/**
 * Handle POST /api/rex/capture-next-steps — create PRD features from the
 * Overview panel's next-step recommendations. Steps are deduplicated by
 * normalized title against the whole tree (and within the request) and
 * placed under a find-or-create "SourceVision Next Steps" epic, written
 * through the rex store like proposal acceptance.
 */
async function handleCaptureNextSteps(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: ServerContext,
  broadcast?: WebSocketBroadcaster,
): Promise<boolean> {
  try {
    const body = await readBody(req, res);
    const input = JSON.parse(body) as {
      steps?: Array<{ title?: string; description?: string; priority?: string; category?: string }>;
    };

    if (!Array.isArray(input.steps) || input.steps.length === 0) {
      errorResponse(res, 400, "Missing required field: steps (non-empty array)");
      return true;
    }
    if (input.steps.some((s) => !s.title || s.title.trim().length === 0)) {
      errorResponse(res, 400, "Every step requires a title");
      return true;
    }

    const store = await resolveStore(ctx.rexDir);
    const doc = await store.loadDocument();
    const existingTitles = collectNormalizedTitles(doc.items, new Set<string>());

    const captured: UnnamedItem[] = [];
    let created = 0;
    let skipped = 0;
    let epic = doc.items.find((i) => isRootType(itemTypeOf(i)) && i.title === CAPTURE_EPIC_TITLE);
    let epicId = epic?.id;

    for (const step of input.steps) {
      const normalized = normalizeTitle(step.title!);
      if (existingTitles.has(normalized)) {
        skipped++;
        continue;
      }
      existingTitles.add(normalized);

      if (!epicId) {
        epicId = randomUUID();
        const epicItem: PRDItem = {
          id: epicId,
          title: CAPTURE_EPIC_TITLE,
          level: CAPTURE_ROOT_LEVEL,
          status: "pending",
          source: "sv-next-steps",
          description: "Findings captured from the SourceVision Overview Next Steps panel.",
          tags: ["sourcevision", "next-steps"],
        };
        await store.addItem(epicItem);
      }

      const tags = ["sourcevision", "next-steps"];
      if (step.category && !tags.includes(step.category)) tags.push(step.category);
      const item: PRDItem = {
        id: randomUUID(),
        title: step.title!.trim(),
        level: CAPTURE_CHILD_LEVEL,
        status: "pending",
        source: "sv-next-steps",
        tags,
      };
      if (step.description) item.description = step.description;
      if (step.priority && isPriority(step.priority)) item.priority = step.priority;
      await store.addItem(item, epicId);
      captured.push({ id: item.id, title: item.title });
      created++;
    }

    // Refresh the cache from the store so the dashboard sees the new items
    // immediately (same pattern as proposal acceptance).
    refreshPRDCache(ctx.rexDir, await store.loadDocument());
    void nameInBackground(ctx, captured, broadcast, store);

    appendLog(ctx, {
      timestamp: new Date().toISOString(),
      event: "sv_next_steps_capture",
      detail: `Captured ${created} next step${created === 1 ? "" : "s"} to PRD (${skipped} duplicate${skipped === 1 ? "" : "s"} skipped) via web`,
    });

    if (created > 0) broadcastPrdChanged(broadcast);

    jsonResponse(res, 200, { ok: true, created, skipped, epicId: created > 0 ? epicId : undefined });
  } catch (err) {
    errorResponse(res, 400, errorMessage(err));
  }
  return true;
}

// ---------------------------------------------------------------------------
// Recommendation capture
// ---------------------------------------------------------------------------

/** A PRD priority, as the store's item type spells it. */
type Priority = NonNullable<PRDItem["priority"]>;

/** The v1 parent that collects captured recommendations; v2 has the Inbox instead. */
const RECOMMENDATIONS_EPIC_TITLE = "SourceVision Recommendations";

/** Longest title a recommendation is stored under; the full text goes to the description. */
const RECOMMENDATION_TITLE_MAX_CHARS = 120;

/** Most recommendations one request may add. */
const RECOMMENDATIONS_MAX = 200;

/** A recommendation as the dashboard sends it. */
interface RecommendationInput {
  title: string;
  /** A step's description or a gap's remedy. */
  detail?: string;
  /** step, problem, suggestion, gap, relationship, pattern or move. */
  kind?: string;
  /** A step's priority or a finding's severity. */
  level?: string;
  /** Zones the recommendation touches. */
  zones?: string[];
  /** What acting on it adds that the map cannot draw yet. */
  note?: string;
  acceptanceCriteria?: string[];
}

/** One recommendation, ready to write: on v2 an Inbox change, on v1 an item under the parent. */
interface CaptureEntry {
  title: string;
  description?: string;
  priority?: Priority;
  tags: string[];
  acceptanceCriteria?: string[];
}

const KIND_NAMES: Record<string, string> = {
  step: "next step",
  problem: "problem",
  suggestion: "suggestion",
  gap: "readiness gap",
  relationship: "boundary finding",
  pattern: "pattern",
  move: "file to move",
};

/** A finding's severity as a PRD priority; a step's priority is one already. */
function recommendationPriority(level: string | undefined): Priority | undefined {
  if (!level) return undefined;
  const mapped = level === "warning" ? "medium" : level === "info" ? "low" : level;
  return isPriority(mapped) ? mapped : undefined;
}

function stringList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((v): v is string => typeof v === "string" && v.trim().length > 0).map((v) => v.trim())
    : [];
}

/** Validate one recommendation from the request body; a message when it is not one. */
function parseRecommendation(raw: unknown): RecommendationInput | string {
  if (!raw || typeof raw !== "object") return "Every item must be an object";
  const r = raw as Record<string, unknown>;
  const title = typeof r.title === "string" ? r.title.trim() : "";
  if (!title) return "Every item requires a title";
  const text = (key: string): string | undefined => {
    const v = r[key];
    return typeof v === "string" && v.trim() ? v.trim() : undefined;
  };
  return {
    title,
    detail: text("detail"),
    kind: text("kind"),
    level: text("level"),
    zones: stringList(r.zones),
    note: text("note"),
    acceptanceCriteria: stringList(r.acceptanceCriteria),
  };
}

/**
 * The PRD item a recommendation becomes: its title (shortened, with the whole
 * text kept in the description), what found it, the zones it touches and what
 * it would add, tagged so the Inbox can tell where it came from.
 */
function captureEntry(r: RecommendationInput): CaptureEntry {
  const long = r.title.length > RECOMMENDATION_TITLE_MAX_CHARS;
  const title = long ? `${r.title.slice(0, RECOMMENDATION_TITLE_MAX_CHARS - 1).trimEnd()}…` : r.title;
  const kind = r.kind && KIND_NAMES[r.kind] ? r.kind : undefined;
  const description = [
    long ? r.title : null,
    r.detail && r.detail !== r.title ? r.detail : null,
    r.zones?.length ? `Zones: ${r.zones.join(", ")}` : null,
    r.note ?? null,
    `From the Analyze dashboard: a SourceVision ${kind ? KIND_NAMES[kind] : "recommendation"}${r.level ? ` (${r.level})` : ""}.`,
  ].filter((line): line is string => !!line).join("\n\n");
  const tags = ["sourcevision", "recommendation", ...(kind ? [kind] : []), ...(r.zones ?? []).map((z) => `zone:${z}`)];
  const priority = recommendationPriority(r.level);
  return {
    title,
    description,
    ...(priority ? { priority } : {}),
    tags,
    ...(r.acceptanceCriteria?.length ? { acceptanceCriteria: r.acceptanceCriteria } : {}),
  };
}

type TitledNode = { title?: string; children?: readonly unknown[] };

/** Normalized titles of v2 nodes, at every depth. */
function v2Titles(nodes: readonly TitledNode[], into: Set<string>): Set<string> {
  for (const node of nodes) {
    if (typeof node.title === "string") into.add(normalizeTitle(node.title));
    if (node.children) v2Titles(node.children as readonly TitledNode[], into);
  }
  return into;
}

/**
 * Handle POST /api/rex/capture-recommendations — add recommendations from the
 * Analyze dashboard's health and infrastructure & architecture lists to the PRD.
 *
 * On v2 each becomes one change in the Inbox, where placement ranks what it
 * amends — the door every sourcevision finding enters through. The adds run in
 * one model transaction that also reads the titles they are checked against,
 * so a concurrent writer cannot slip a duplicate past it. On v1 each becomes an
 * item under a find-or-create "SourceVision Recommendations" parent, as next
 * steps are captured. Either way a recommendation whose title the PRD already
 * holds, or that an earlier item in the request repeats, is skipped, and
 * `results` says which happened to each, in request order.
 */
async function handleCaptureRecommendations(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: ServerContext,
  broadcast?: WebSocketBroadcaster,
): Promise<boolean> {
  try {
    const body = await readBody(req, res);
    const input = JSON.parse(body || "{}") as { items?: unknown };
    if (!Array.isArray(input.items) || input.items.length === 0) {
      errorResponse(res, 400, "Missing required field: items (non-empty array)");
      return true;
    }
    if (input.items.length > RECOMMENDATIONS_MAX) {
      errorResponse(res, 400, `At most ${RECOMMENDATIONS_MAX} items per request`);
      return true;
    }
    const parsed = input.items.map(parseRecommendation);
    const bad = parsed.find((p): p is string => typeof p === "string");
    if (bad) {
      errorResponse(res, 400, bad);
      return true;
    }
    const entries = (parsed as RecommendationInput[]).map(captureEntry);

    const store = await resolveStore(ctx.rexDir);
    let results: Array<"created" | "exists">;
    let destination: string;

    if (isChangeLayerStore(store)) {
      destination = "Inbox";
      const out = await store.withModelTransaction((model) => {
        const seen = v2Titles([...model.tree.changes, ...model.tree.product], new Set<string>());
        const outcome: Array<"created" | "exists"> = [];
        const work: ProposedWork[] = [];
        for (const e of entries) {
          const key = normalizeTitle(e.title);
          if (seen.has(key)) { outcome.push("exists"); continue; }
          seen.add(key);
          outcome.push("created");
          work.push({ ...e, source: "sv-recommendations" });
        }
        const added = addProposedChanges(model.tree, changeInputsFromProposals(work), { now: new Date() });
        return { tree: added.tree, result: outcome };
      });
      results = out.result;
    } else {
      destination = RECOMMENDATIONS_EPIC_TITLE;
      results = await store.withTransaction(async (doc) => {
        const seen = collectNormalizedTitles(doc.items, new Set<string>());
        let parent = doc.items.find((i) => isRootType(itemTypeOf(i)) && i.title === RECOMMENDATIONS_EPIC_TITLE);
        const outcome: Array<"created" | "exists"> = [];
        for (const e of entries) {
          const key = normalizeTitle(e.title);
          if (seen.has(key)) { outcome.push("exists"); continue; }
          seen.add(key);
          outcome.push("created");
          if (!parent) {
            parent = {
              id: randomUUID(),
              title: RECOMMENDATIONS_EPIC_TITLE,
              level: CAPTURE_ROOT_LEVEL,
              status: "pending",
              source: "sv-recommendations",
              description: "Recommendations captured from the Analyze dashboard.",
              tags: ["sourcevision", "recommendation"],
              children: [],
            };
            doc.items.push(parent);
          }
          const item: PRDItem = {
            id: randomUUID(),
            title: e.title,
            level: CAPTURE_CHILD_LEVEL,
            status: "pending",
            source: "sv-recommendations",
            tags: e.tags,
          };
          if (e.description) item.description = e.description;
          if (e.priority) item.priority = e.priority;
          if (e.acceptanceCriteria) item.acceptanceCriteria = e.acceptanceCriteria;
          (parent.children ??= []).push(item);
        }
        return outcome;
      });
    }

    const created = results.filter((r) => r === "created").length;
    const skipped = results.length - created;
    if (created > 0) refreshPRDCache(ctx.rexDir, await store.loadDocument());

    appendLog(ctx, {
      timestamp: new Date().toISOString(),
      event: "sv_recommendations_capture",
      detail: `Added ${created} recommendation${created === 1 ? "" : "s"} to ${destination === "Inbox" ? "the Inbox" : `"${destination}"`} (${skipped} already in the PRD) via web`,
    });
    if (created > 0) broadcastPrdChanged(broadcast);

    jsonResponse(res, 200, { ok: true, created, skipped, destination, results });
  } catch (err) {
    errorResponse(res, 400, errorMessage(err));
  }
  return true;
}

// ---------------------------------------------------------------------------
// Ask-exchange capture
// ---------------------------------------------------------------------------

/** Title of the epic that collects captured Ask exchanges. */
const ASK_CAPTURE_EPIC_TITLE = "SourceVision Ask";

/** Longest title written from a question before it is elided. */
const ASK_TITLE_MAX_CHARS = 120;

/**
 * Derive an item title from the question that produced the answer.
 *
 * The question is used verbatim rather than prefixed with "Ask:" — provenance
 * already lives in `source`, the tags, and the parent epic, and a prefix would
 * follow the item into commit messages and `rex status` output forever. Newlines
 * collapse because a PRD title is one line, and over-long questions are elided
 * rather than rejected: the full text is preserved in the description either way.
 */
export function askCaptureTitle(question: string): string {
  const single = question.replace(/\s+/g, " ").trim();
  if (single.length <= ASK_TITLE_MAX_CHARS) return single;
  return `${single.slice(0, ASK_TITLE_MAX_CHARS - 1).trimEnd()}…`;
}

/** Body of the captured item: the exchange, in the order it happened. */
export function askCaptureDescription(question: string, answer: string): string {
  return [
    "Captured from the SourceVision Ask panel.",
    "",
    "**Question**",
    "",
    question.trim(),
    "",
    "**Answer**",
    "",
    answer.trim(),
  ].join("\n");
}

/**
 * Handle POST /api/rex/capture-ask — file one Ask exchange as a PRD task.
 *
 * A task, not a feature: what the user is capturing is a thing to do that came
 * out of an answer, and `LEVEL_HIERARCHY` accepts a task directly under an
 * epic, so no filler feature has to be invented to hold it.
 *
 * Deliberately no title deduplication, unlike `capture-next-steps`. There the
 * same recommendation recurs on every analysis and skipping it is a kindness;
 * here the user pressed Confirm on this specific answer, and silently
 * discarding the write because they once asked something similar would be a
 * capture that reports success and files nothing. Repeat presses are guarded on
 * the client by the confirm step plus an in-flight ref.
 *
 * The response names the created item AND its parent, including whether the
 * epic had to be created, so the panel can tell the user where the item landed
 * rather than only that something was written.
 */
async function handleCaptureAsk(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: ServerContext,
  broadcast?: WebSocketBroadcaster,
): Promise<boolean> {
  try {
    const body = await readBody(req, res);
    const input = JSON.parse(body || "{}") as {
      question?: unknown;
      answer?: unknown;
      priority?: unknown;
    };

    const question = typeof input.question === "string" ? input.question.trim() : "";
    const answer = typeof input.answer === "string" ? input.answer.trim() : "";
    if (question.length === 0) {
      errorResponse(res, 400, "Missing required field: question");
      return true;
    }
    if (answer.length === 0) {
      errorResponse(res, 400, "Missing required field: answer");
      return true;
    }

    const store = await resolveStore(ctx.rexDir);
    const doc = await store.loadDocument();

    const existingEpic = doc.items.find(
      (i) => isRootType(itemTypeOf(i)) && i.title === ASK_CAPTURE_EPIC_TITLE,
    );
    let epicId = existingEpic?.id;
    const epicCreated = epicId === undefined;
    if (epicId === undefined) {
      epicId = randomUUID();
      const epicItem: PRDItem = {
        id: epicId,
        title: ASK_CAPTURE_EPIC_TITLE,
        level: CAPTURE_ROOT_LEVEL,
        status: "pending",
        source: "sv-ask",
        description: "Questions and answers captured from the SourceVision Ask panel.",
        tags: ["sourcevision", "ask"],
      };
      await store.addItem(epicItem);
    }

    const item: PRDItem = {
      id: randomUUID(),
      title: askCaptureTitle(question),
      level: "task",
      status: "pending",
      source: "sv-ask",
      description: askCaptureDescription(question, answer),
      tags: ["sourcevision", "ask"],
    };
    if (typeof input.priority === "string" && isPriority(input.priority)) {
      item.priority = input.priority;
    }
    await store.addItem(item, epicId);

    // Refresh the cache from the store so the dashboard sees the new item
    // immediately (same pattern as capture-next-steps and proposal acceptance).
    refreshPRDCache(ctx.rexDir, await store.loadDocument());
    void nameInBackground(ctx, [{ id: item.id, title: item.title }], broadcast, store);

    appendLog(ctx, {
      timestamp: new Date().toISOString(),
      event: "sv_ask_capture",
      detail: `Captured an Ask answer as task "${item.title}" under "${ASK_CAPTURE_EPIC_TITLE}" via web`,
    });

    broadcastPrdChanged(broadcast);

    jsonResponse(res, 200, {
      ok: true,
      item: { id: item.id, title: item.title, itemType: itemTypeOf(item) },
      parent: {
        id: epicId,
        title: ASK_CAPTURE_EPIC_TITLE,
        itemType: "epic",
        created: epicCreated,
      },
    });
  } catch (err) {
    errorResponse(res, 400, errorMessage(err));
  }
  return true;
}

// ---------------------------------------------------------------------------
// Route handlers
// ---------------------------------------------------------------------------

/**
 * Status of the last/current `rex analyze` run, polled by the dashboard.
 *
 * `handleAnalyze` used to be fully synchronous: the client `await`ed one
 * fetch for the whole LLM-refined analysis. On a real (non-trivial) project
 * that call is a genuine multi-minute LLM operation — every other slow LLM
 * command in this file/package (sv-analyze full pass, self-heal, reshape,
 * ci) already runs as a background job with a status-poll endpoint for
 * exactly this reason. A synchronous 30-minute-capped fetch has two real
 * failure modes a poll-based job doesn't: (1) a page reload, navigation, or
 * dropped connection during the wait discards the result — the analysis
 * keeps running server-side but nothing is left to receive it, so the user
 * sees a stuck "Analyzing…" forever and the (costly) LLM work is wasted;
 * (2) zero progress feedback for up to 30 minutes.
 */
const analyzeJob = newAsyncJob();

/** Handle POST /api/rex/analyze — start analysis as a background job */
async function handleAnalyze(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: ServerContext,
  broadcast?: WebSocketBroadcaster,
): Promise<boolean> {
  let input: { accept?: boolean; noLlm?: boolean; lite?: boolean };
  try {
    const body = await readBody(req, res);
    input = JSON.parse(body) as typeof input;
  } catch (err) {
    errorResponse(res, 400, errorMessage(err));
    return true;
  }

  const args = ["analyze", "--format=json"];
  if (input.accept) args.push("--accept");
  if (input.noLlm) args.push("--no-llm");
  if (input.lite) args.push("--lite");
  args.push(ctx.projectDir);

  // Resolve the rex CLI from this server's own install (see resolveRexCli)
  const { binPath, prefixArgs } = resolveRexCli(ctx.projectDir);
  const binArgs = [...prefixArgs, ...args];

  // Honor the user's configured "CLI Timeouts" settings (.n-dx.json's
  // cli.timeoutMs / cli.timeouts.plan) instead of a hardcoded value.
  // Command key is "plan", not "analyze": this spawns `rex analyze`
  // directly, which is the CLI Timeouts settings page's "plan" entry
  // ("Analyze codebase and propose PRD items") — `ndx plan` runs this
  // exact step after sourcevision. The settings page's separate "analyze"
  // entry ("Run sourcevision static analysis") maps to a different
  // command (handleSvAnalyze in routes-commands.ts) — reusing that key
  // here would let a timeout meant to bound the sourcevision scan also
  // silently truncate this unrelated rex/LLM step.
  const timeoutMs = resolveEffectiveCliTimeoutMs(ctx.projectDir, "plan");

  return startAsyncJob(
    res, analyzeJob, "Analyze", binPath, binArgs, ctx,
    timeoutMs, broadcast, input.accept ? "rex:prd-changed" : undefined,
  );
}

/**
 * The Project Scan job's status — one per server process, not per workspace,
 * so it names no worktree. Read by the Live overview.
 */
export function rexAnalyzeJobStatus(): AsyncJobStatus {
  return { ...analyzeJob.status };
}

/** Handle GET /api/rex/analyze/status */
function handleAnalyzeStatus(res: ServerResponse): boolean {
  jsonResponse(res, 200, { ...analyzeJob.status });
  return true;
}

/** Where `rex analyze` caches its proposals for a later accept. */
function pendingProposalsPath(ctx: ServerContext): string {
  return join(ctx.rexDir, "pending-proposals.json");
}

/** Empty the cached proposals once an accept has taken them, best-effort. */
function clearPendingProposals(ctx: ServerContext): void {
  const pendingPath = pendingProposalsPath(ctx);
  if (existsSync(pendingPath)) {
    try { writeFileSync(pendingPath, "[]"); } catch { /* ignore */ }
  }
}

/** Handle GET /api/rex/proposals — get pending proposals */
function handleGetProposals(
  res: ServerResponse,
  ctx: ServerContext,
): boolean {
  const pendingPath = pendingProposalsPath(ctx);
  if (!existsSync(pendingPath)) {
    jsonResponse(res, 200, { proposals: [] });
    return true;
  }
  try {
    const raw = readFileSync(pendingPath, "utf-8");
    const proposals = JSON.parse(raw);
    jsonResponse(res, 200, { proposals });
  } catch {
    jsonResponse(res, 200, { proposals: [] });
  }
  return true;
}

// ---------------------------------------------------------------------------
// Accepting proposals on a v2 tree
// ---------------------------------------------------------------------------

/** A proposed task as either accept route reads it. */
interface ProposalTaskFields {
  title: string;
  source?: string;
  /** The short title the proposal call wrote; rex bounds it and drops it on a name clash. */
  shortTitle?: string;
  summary?: string;
  description?: string;
  acceptanceCriteria?: string[];
  priority?: string;
  tags?: string[];
  status?: string;
  decomposition?: ProposalDecomposition;
}

/** A proposal task as rex's mapper reads it, its decomposition as proposed subtasks. */
function proposedTask(t: ProposalTaskFields, source?: string): ProposedWork {
  const subtasks = t.decomposition?.children?.map((c) => proposedTask(c, c.source ?? source));
  return {
    title: t.title,
    ...shortTitleField(t),
    ...summaryField(t),
    ...(t.description ? { description: t.description } : {}),
    ...(t.acceptanceCriteria?.length ? { acceptanceCriteria: t.acceptanceCriteria } : {}),
    ...(t.priority && isPriority(t.priority) ? { priority: t.priority } : {}),
    ...(t.tags?.length ? { tags: t.tags } : {}),
    ...(t.status ? { status: t.status } : {}),
    ...((t.source ?? source) ? { source: t.source ?? source } : {}),
    ...(subtasks?.length ? { subtasks } : {}),
  };
}

/** What a v2 accept created: the changes, the tasks under them, and the baseline it skipped. */
interface V2AcceptOutcome {
  changeCount: number;
  taskCount: number;
  /** Proposals describing code that already exists: on v2 that is the product layer, not a change. */
  skippedCount: number;
}

/**
 * Accept proposals into a v2 tree the way `rex analyze --accept` does.
 *
 * rex's own mapping makes one Inbox change per proposed leaf — the epic and
 * feature above it are containers the change layer has none of — with its
 * criteria, tags, priority and source, and the leaf's proposed subtasks as
 * tasks under it. The adds run in one model transaction, so rex's add rule
 * refusing any of them writes none.
 */
async function acceptAsChanges(
  ctx: ServerContext,
  store: PRDStore,
  work: ProposedWork[],
  broadcast?: WebSocketBroadcaster,
): Promise<V2AcceptOutcome> {
  const inputs = changeInputsFromProposals(work);
  const taskCount = inputs.reduce((n, input) => n + (input.tasks?.length ?? 0), 0);
  const skippedCount = countLeaves(work) - inputs.length;
  if (inputs.length > 0 && isChangeLayerStore(store)) {
    const { result: nodes } = await store.withModelTransaction((model) => {
      const out = addProposedChanges(model.tree, inputs, { now: new Date() });
      return { tree: out.tree, result: out.nodes };
    });
    refreshPRDCache(ctx.rexDir, await store.loadDocument());
    // What the proposal call left unnamed, rex names after the write in one call.
    const unnamed = nodes.filter((node) => !shortTitleField(node).shortTitle).map((node) => ({ id: node.id, title: node.title }));
    void nameInBackground(ctx, unnamed, broadcast, store);
  }
  return { changeCount: inputs.length, taskCount, skippedCount };
}

/** Every leaf of `work`, closed ones included — the denominator for what was skipped. */
function countLeaves(work: readonly ProposedWork[]): number {
  return work.reduce((n, node) => n + (node.children?.length ? countLeaves(node.children) : 1), 0);
}

/** The log line and response fields of a v2 accept. */
function v2AcceptSummary(outcome: V2AcceptOutcome): string {
  const { changeCount, taskCount, skippedCount } = outcome;
  return `${changeCount} change${changeCount === 1 ? "" : "s"} to the Inbox` +
    (taskCount ? `, ${taskCount} proposed subtask${taskCount === 1 ? "" : "s"} as their tasks` : "") +
    (skippedCount ? `; ${skippedCount} describing existing code not created` : "");
}

/** Handle POST /api/rex/proposals/accept — accept pending proposals */
async function handleAcceptProposals(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: ServerContext,
  broadcast?: WebSocketBroadcaster,
): Promise<boolean> {
  const doc = loadPRDOr404(ctx, res);
  if (!doc) return true;

  try {
    const body = await readBody(req, res);
    const input = JSON.parse(body) as {
      /** Indices of proposals to accept. If not provided, accept all. */
      indices?: number[];
    };

    const pendingPath = pendingProposalsPath(ctx);
    if (!existsSync(pendingPath)) {
      errorResponse(res, 404, "No pending proposals");
      return true;
    }

    const raw = readFileSync(pendingPath, "utf-8");
    const allProposals = JSON.parse(raw) as Array<{
      epic: { title: string; source: string; description?: string; status?: string };
      features: Array<{
        title: string;
        source: string;
        description?: string;
        status?: string;
        tasks: Array<{
          title: string;
          source: string;
          sourceFile: string;
          description?: string;
          acceptanceCriteria?: string[];
          priority?: string;
          tags?: string[];
          status?: string;
          loe?: number;
          loeRationale?: string;
          loeConfidence?: string;
          decomposition?: ProposalDecomposition;
        }>;
      }>;
    }>;

    // Filter to selected indices, or accept all
    const toAccept = input.indices
      ? input.indices.filter((i) => i >= 0 && i < allProposals.length).map((i) => allProposals[i])
      : allProposals;

    if (toAccept.length === 0) {
      errorResponse(res, 400, "No valid proposals to accept");
      return true;
    }

    // See handleAcceptEditedProposals: write through the rex store so items
    // land in the folder tree (the authoritative source per CLAUDE.md), not
    // the legacy prd.md that the watcher overwrites.
    const store = await resolveStore(ctx.rexDir);
    let addedCount = 0;
    const v1Unnamed: UnnamedItem[] = [];
    let v2Outcome: V2AcceptOutcome | undefined;

    if (isChangeLayerStore(store)) {
      const outcome = await acceptAsChanges(ctx, store, toAccept.map((p) => ({
        title: p.epic.title,
        source: p.epic.source,
        status: p.epic.status,
        children: p.features.map((f) => ({
          title: f.title,
          ...shortTitleField(f),
          ...summaryField(f),
          source: f.source,
          status: f.status,
          children: f.tasks.map((t) => proposedTask(t)),
        })),
      })), broadcast);
      addedCount = outcome.changeCount + outcome.taskCount;
      v2Outcome = outcome;
    } else {
      for (const p of toAccept) {
        const epicId = randomUUID();
        const epicItem: PRDItem = {
          id: epicId,
          title: p.epic.title,
          level: "epic",
          status: "pending",
          source: p.epic.source,
        };
        if (p.epic.description) epicItem.description = p.epic.description;
        await store.addItem(epicItem);
        v1Unnamed.push({ id: epicItem.id, title: epicItem.title });
        addedCount++;

        for (const f of p.features) {
          const featureId = randomUUID();
          const featureItem: PRDItem = {
            id: featureId,
            title: f.title,
            level: "feature",
            status: "pending",
            source: f.source,
          };
          Object.assign(featureItem, summaryField(f));
          if (f.description) featureItem.description = f.description;
          await store.addItem(featureItem, epicId);
          v1Unnamed.push({ id: featureItem.id, title: featureItem.title });
          addedCount++;

          for (const t of f.tasks) {
            const taskId = randomUUID();
            const taskItem: PRDItem = {
              id: taskId,
              title: t.title,
              level: "task",
              status: "pending",
              source: t.source,
            };
            Object.assign(taskItem, summaryField(t));
            if (t.description) taskItem.description = t.description;
            if (t.acceptanceCriteria) taskItem.acceptanceCriteria = t.acceptanceCriteria;
            if (t.priority && isPriority(t.priority)) taskItem.priority = t.priority;
            if (t.tags) taskItem.tags = t.tags;
            Object.assign(taskItem, pickLoEFields(t));
            await store.addItem(taskItem, featureId);
            v1Unnamed.push({ id: taskItem.id, title: taskItem.title });
            addedCount++;
          }
        }
      }
    }

    // Refresh the cache from the store so the dashboard sees the new items
    // immediately (see handleAcceptEditedProposals for context).
    refreshPRDCache(ctx.rexDir, await store.loadDocument());
    void nameInBackground(ctx, v1Unnamed, broadcast, store);

    // Remove accepted proposals from pending (keep remaining)
    if (input.indices && input.indices.length < allProposals.length) {
      const remaining = allProposals.filter((_, i) => !input.indices!.includes(i));
      if (remaining.length > 0) {
        writeFileSync(pendingPath, JSON.stringify(remaining, null, 2));
      } else {
        try { writeFileSync(pendingPath, "[]"); } catch { /* ignore */ }
      }
    } else {
      // All accepted — clear pending
      try { writeFileSync(pendingPath, "[]"); } catch { /* ignore */ }
    }

    appendLog(ctx, {
      timestamp: new Date().toISOString(),
      event: "analyze_accept",
      detail: v2Outcome
        ? `Accepted ${toAccept.length} proposals via web: ${v2AcceptSummary(v2Outcome)}`
        : `Accepted ${toAccept.length} proposals (${addedCount} items) via web`,
    });

    broadcastPrdChanged(broadcast);

    // On v2 the counts say why an accept may add nothing: every proposal
    // described code that already exists (skippedCount).
    jsonResponse(res, 200, {
      ok: true,
      acceptedCount: toAccept.length,
      addedCount,
      ...(v2Outcome ? {
        changeCount: v2Outcome.changeCount,
        taskCount: v2Outcome.taskCount,
        skippedCount: v2Outcome.skippedCount,
      } : {}),
    });
  } catch (err) {
    errorResponse(res, 400, errorMessage(err));
  }
  return true;
}

/** Handle POST /api/rex/proposals/accept-edited — accept edited proposals with inline changes */
async function handleAcceptEditedProposals(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: ServerContext,
  broadcast?: WebSocketBroadcaster,
): Promise<boolean> {
  const doc = loadPRDOr404(ctx, res);
  if (!doc) return true;

  try {
    const body = await readBody(req, res);
    const input = JSON.parse(body) as {
      proposals: EditedProposal[];
      /** If true, only validate — don't commit changes. */
      validateOnly?: boolean;
    };

    if (!Array.isArray(input.proposals) || input.proposals.length === 0) {
      errorResponse(res, 400, "No proposals provided");
      return true;
    }

    // Validate
    const errors = validateEditedProposals(input.proposals);
    if (input.validateOnly) {
      jsonResponse(res, 200, { ok: errors.length === 0, errors });
      return true;
    }
    if (errors.length > 0) {
      errorResponse(res, 400, `Validation failed: ${errors.join("; ")}`);
      return true;
    }

    // Write through the rex store so items land in the folder tree
    // (.rex/prd_tree/), the authoritative source per CLAUDE.md. Respect
    // `existingId` on epic/feature so smart-placement nests under the
    // matched container instead of creating a duplicate.
    const store = await resolveStore(ctx.rexDir);
    if (isChangeLayerStore(store)) {
      return await acceptEditedAsChanges(res, ctx, store, input.proposals, broadcast);
    }
    const knownIds = new Set(collectAllIds((await store.loadDocument()).items));
    // Parents whose status may need reverting from `completed` to `pending`
    // after we nest a new task underneath them. Deduped so we only cascade
    // each branch once at the end.
    const parentsToCascade = new Set<string>();
    let addedCount = 0;
    const selectedProposals = input.proposals.filter((p) => p.selected);

    // Rex names the new items after the write, in one call (nameInBackground).
    const unnamed: UnnamedItem[] = [];
    for (const p of selectedProposals) {
      let epicId: string;
      if (p.epic.existingId && knownIds.has(p.epic.existingId)) {
        epicId = p.epic.existingId;
        console.log(`[accept-edited] reuse epic id=${epicId} title="${p.epic.title}"`);
      } else {
        if (p.epic.existingId) {
          console.log(
            `[accept-edited] payload epic.existingId="${p.epic.existingId}" not found in PRD — creating new`,
          );
        } else {
          console.log(`[accept-edited] no existingId for epic "${p.epic.title}" — creating new`);
        }
        epicId = randomUUID();
        const epicItem: PRDItem = {
          id: epicId,
          title: p.epic.title.trim(),
          level: "epic",
          status: "pending",
          source: "web-proposal-editor",
        };
        if (p.epic.description?.trim()) epicItem.description = p.epic.description.trim();
        await store.addItem(epicItem);
        unnamed.push({ id: epicItem.id, title: epicItem.title });
        knownIds.add(epicId);
        addedCount++;
      }

      for (const f of p.features) {
        if (!f.selected) continue;
        let featureId: string;
        if (f.existingId && knownIds.has(f.existingId)) {
          featureId = f.existingId;
          console.log(`[accept-edited] reuse feature id=${featureId} title="${f.title}"`);
        } else {
          featureId = randomUUID();
          const featureItem: PRDItem = {
            id: featureId,
            title: f.title.trim(),
            level: "feature",
            status: "pending",
            source: "web-proposal-editor",
          };
          Object.assign(featureItem, summaryField(f));
          if (f.description?.trim()) featureItem.description = f.description.trim();
          await store.addItem(featureItem, epicId);
          unnamed.push({ id: featureItem.id, title: featureItem.title });
          knownIds.add(featureId);
          addedCount++;
        }

        for (const t of f.tasks) {
          if (!t.selected) continue;
          const taskId = randomUUID();
          const taskItem: PRDItem = {
            id: taskId,
            title: t.title.trim(),
            level: "task",
            status: "pending",
            source: "web-proposal-editor",
          };
          Object.assign(taskItem, summaryField(t));
          if (t.description?.trim()) taskItem.description = t.description.trim();
          if (t.acceptanceCriteria?.length) taskItem.acceptanceCriteria = t.acceptanceCriteria;
          if (t.priority && isPriority(t.priority)) taskItem.priority = t.priority;
          if (t.tags?.length) taskItem.tags = t.tags;
          Object.assign(taskItem, pickLoEFields(t));
          await store.addItem(taskItem, featureId);
          unnamed.push({ id: taskItem.id, title: taskItem.title });
          knownIds.add(taskId);
          parentsToCascade.add(featureId);
          addedCount++;
        }
      }
    }

    // Reset any completed feature/epic in the chain back to `pending` now
    // that they have a new in-progress task underneath them.
    for (const parentId of parentsToCascade) {
      const { resetItems } = await cascadeParentReset(store, parentId);
      for (const item of resetItems) {
        console.log(`[accept-edited] reset ${itemTypeOf(item)} id=${item.id} title="${item.title}" -> pending`);
      }
    }

    if (addedCount === 0) {
      errorResponse(res, 400, "No items selected for acceptance");
      return true;
    }

    // Refresh the cache from the store so the next GET /api/rex/prd in the
    // same tick sees the new items (the folder-tree watcher would catch up
    // eventually, but we want immediate visibility for the dashboard).
    refreshPRDCache(ctx.rexDir, await store.loadDocument());
    void nameInBackground(ctx, unnamed, broadcast, store);

    clearPendingProposals(ctx);

    appendLog(ctx, {
      timestamp: new Date().toISOString(),
      event: "proposals_edited_accept",
      detail: `Accepted ${selectedProposals.length} edited proposals (${addedCount} items) via proposal editor`,
    });

    broadcastPrdChanged(broadcast);

    jsonResponse(res, 200, { ok: true, acceptedCount: selectedProposals.length, addedCount });
  } catch (err) {
    errorResponse(res, 400, errorMessage(err));
  }
  return true;
}

/**
 * accept-edited on a v2 tree: the selected proposals as Inbox changes.
 *
 * `existingId` names a v1 epic or feature to nest under; the change layer has
 * no containers, so it means nothing here and is ignored. The proposal's own
 * source is kept when the editor sent it; an editor that did not falls back
 * to the v1 path's `web-proposal-editor`.
 */
async function acceptEditedAsChanges(
  res: ServerResponse,
  ctx: ServerContext,
  store: PRDStore,
  proposals: EditedProposal[],
  broadcast?: WebSocketBroadcaster,
): Promise<boolean> {
  const selected = proposals.filter((p) => p.selected);
  const work: ProposedWork[] = selected.map((p) => ({
    title: p.epic.title.trim(),
    children: p.features.filter((f) => f.selected).map((f) => ({
      title: f.title.trim(),
      ...summaryField(f),
      children: f.tasks.filter((t) => t.selected).map((t) => proposedTask({
        ...t,
        title: t.title.trim(),
        description: t.description?.trim() || undefined,
      }, t.source ?? f.source ?? p.epic.source ?? "web-proposal-editor")),
    })),
  }));
  // A feature whose tasks were all deselected proposes no work of its own here:
  // the editor's unit of acceptance is the task.
  for (const epic of work) {
    epic.children = epic.children?.filter((f) => f.children?.length);
  }
  const outcome = await acceptAsChanges(ctx, store, work.filter((e) => e.children?.length), broadcast);
  // Selected baseline proposals are an accept that adds nothing, answered
  // with its counts as Accept does; only an empty selection is refused.
  if (outcome.changeCount === 0 && outcome.skippedCount === 0) {
    errorResponse(res, 400, "No items selected for acceptance");
    return true;
  }

  clearPendingProposals(ctx);
  appendLog(ctx, {
    timestamp: new Date().toISOString(),
    event: "proposals_edited_accept",
    detail: `Accepted ${selected.length} edited proposals via proposal editor: ${v2AcceptSummary(outcome)}`,
  });
  broadcastPrdChanged(broadcast);
  jsonResponse(res, 200, {
    ok: true,
    acceptedCount: selected.length,
    addedCount: outcome.changeCount + outcome.taskCount,
    changeCount: outcome.changeCount,
    taskCount: outcome.taskCount,
    skippedCount: outcome.skippedCount,
  });
  return true;
}

/** Handle POST /api/rex/smart-add-preview — generate proposals from natural language */
async function handleSmartAddPreview(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: ServerContext,
): Promise<boolean> {
  try {
    const body = await readBody(req, res);
    const input = JSON.parse(body) as {
      text: string;
      parentId?: string;
      /** v2: limit each change's placement shortlist to this area's capabilities and constraints. */
      area?: string;
    };

    if (!input.text || typeof input.text !== "string" || input.text.trim().length === 0) {
      errorResponse(res, 400, "Text is required");
      return true;
    }

    // Minimum length to avoid wasteful LLM calls
    if (input.text.trim().length < 5) {
      jsonResponse(res, 200, { proposals: [], confidence: 0, qualityIssues: [] });
      return true;
    }

    // Use rex CLI add (smart mode) with --format=json (no --accept = preview mode).
    // Pass description via --description flag (not positional) to prevent any
    // stale UI text from being concatenated into the argument list.
    const parentId = requestedParentIdOr400(ctx, res, input.parentId);
    if (parentId === null) return true;

    const area = input.area === undefined ? undefined : await resolvePreviewArea(ctx, input.area);
    if (typeof area === "string") {
      errorResponse(res, 400, area);
      return true;
    }

    const description = String(input.text).trim();
    // The dashboard preview is a draft the user reviews — `--fast` forces the
    // vendor's light tier (e.g. haiku) so the CLI provider completes well
    // within the timeout from a daemonized server. The user-driven CLI
    // `n-dx add` keeps the configured top-tier model.
    // `--summarize`: on a v2 tree, draft each change's plain-language summary
    // (light tier); the card shows it and Accept sends it back. A v1 tree ignores it.
    const args = ["add", "--format=json", "--fast", "--summarize", "--description", description];
    if (parentId !== undefined) args.push("--parent", parentId);
    // Rex ranks within the area, so its targets below the global top five still make the shortlist.
    if (area) args.push("--area", area.id);
    args.push(ctx.projectDir);

    const { binPath, prefixArgs } = resolveRexCli(ctx.projectDir);
    const binArgs = [...prefixArgs, ...args];

    // Smart add does a full LLM round-trip to generate a proposal tree.
    // The Claude CLI provider (no API key needed) normally returns in well
    // under a minute; a timeout here means the spawned `claude` process
    // itself stalled in the server context (e.g. token refresh with no TTY,
    // or a different PATH/env than your shell) — not a missing API key.
    const SMART_ADD_TIMEOUT_MS = 240_000;
    const startedAt = Date.now();
    console.log(`[smart-add-preview] spawn`, { binPath, binArgs, cwd: ctx.projectDir });
    const cliResult = await foundationExec(binPath, binArgs, {
      cwd: ctx.projectDir,
      timeout: SMART_ADD_TIMEOUT_MS,
      maxBuffer: 10 * 1024 * 1024,
      env: process.env,
    });
    const elapsedMs = Date.now() - startedAt;
    console.log(`[smart-add-preview] finished in ${elapsedMs}ms`, {
      exitCode: cliResult.exitCode,
      stdoutBytes: cliResult.stdout.length,
      stderrBytes: cliResult.stderr.length,
    });
    if (cliResult.stderr.trim()) {
      console.log(`[smart-add-preview] stderr:\n${cliResult.stderr.trim()}`);
    }

    if (cliResult.error && !cliResult.stdout.trim()) {
      if (cliResult.exitCode === null) {
        throw new Error(
          `Smart add timed out after ${SMART_ADD_TIMEOUT_MS / 1000}s — the LLM call never returned. ` +
            `The Claude CLI provider is in use (this is normal without an API key). ` +
            `Verify the CLI works from the environment that launched the dashboard: ` +
            `\`time claude -p "hi"\`. If that hangs, the \`claude\` CLI isn't usable there ` +
            `(re-auth with \`claude\`, or run \`ndx start\` from a shell where it works). ` +
            `An API key (\`ndx config credentials.claude\`, then \`ndx config llm.claude.auth api\`) is an optional faster path, not required.` +
            (cliResult.stderr.trim() ? `\n\nstderr:\n${cliResult.stderr.trim()}` : ""),
        );
      }
      throw new Error(cliResult.stderr || cliResult.error.message);
    }

    try {
      const parsed = JSON.parse(cliResult.stdout);

      // On a v2 tree there are no proposals to read — reading only `proposals`
      // showed the user an empty preview and no way to add. Forward the
      // changes instead; the viewer renders them when `preview` is set and
      // accepts through POST /api/rex/smart-add-accept.
      const changes = v2PreviewChanges(parsed);
      if (changes) {
        jsonResponse(res, 200, {
          preview: true,
          changes: await withPreviewPlacements(ctx, changes, area),
          proposals: [],
          confidence: 0,
          qualityIssues: (parsed as RexAddOutput).qualityIssues ?? [],
        });
        return true;
      }

      const proposals = (parsed as RexAddOutput).proposals ?? [];

      // Compute a confidence score based on proposal quality
      const confidence = computeConfidence(Array.isArray(proposals) ? proposals : []);

      jsonResponse(res, 200, {
        proposals: Array.isArray(proposals) ? proposals : [],
        confidence,
        qualityIssues: (parsed as RexAddOutput).qualityIssues ?? [],
      });
    } catch {
      // Non-JSON output — return empty
      jsonResponse(res, 200, { proposals: [], confidence: 0, qualityIssues: [] });
    }
  } catch (err) {
    errorResponse(res, 500, errorMessage(err));
  }
  return true;
}

/**
 * Handle POST /api/rex/smart-add-accept — create the changes a v2 preview showed.
 *
 * Re-runs the preview's own command with `--accept` rather than replaying a
 * payload the browser round-tripped: a v2 add is deterministic (a change's
 * title is its description's first line, with no LLM call and no decomposition
 * — `packages/rex/src/cli/commands/add-change.ts`), so the same text writes
 * the changes the preview named. The CLI takes the PRD lock itself, for the
 * workspace this request addressed, which is why this route does not open a
 * store transaction of its own.
 *
 * The v1 accept path (`proposals/accept-edited`) writes epics, features and
 * tasks and has no meaning here.
 */
async function handleSmartAddAccept(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: ServerContext,
  broadcast?: WebSocketBroadcaster,
): Promise<boolean> {
  try {
    const body = await readBody(req, res);
    const input = JSON.parse(body) as { text: string; parentId?: string; summary?: string; shortTitle?: string };

    const description = typeof input.text === "string" ? input.text.trim() : "";
    // The preview's summary, as the card showed it: one line, capped like rex caps it.
    const summary = typeof input.summary === "string" ? input.summary.replace(/\s+/g, " ").trim().slice(0, 400) : "";
    // The short title the preview's call drafted. Rex bounds it to ten words
    // and drops it, rather than refusing the add, when an open item shows it.
    const shortTitle = typeof input.shortTitle === "string" ? input.shortTitle.replace(/\s+/g, " ").trim().slice(0, 200) : "";
    if (!description) {
      errorResponse(res, 400, "Text is required");
      return true;
    }
    const parentId = requestedParentIdOr400(ctx, res, input.parentId);
    if (parentId === null) return true;

    // The description goes to rex through a file, the way batch import already
    // sends its items, rather than as a `--description` argv token: the text
    // is whatever the user typed, and argv is the wrong place for it — a value
    // starting with `-` reads as a flag, and Windows caps a command line at
    // 32 KB, which a pasted spec can exceed. The file is the server's own
    // path, so the command line carries nothing from the request.
    const tmpDir = mkdtempSync(join(tmpdir(), "rex-quick-add-"));
    try {
      const descriptionFile = join(tmpDir, "description.txt");
      writeFileSync(descriptionFile, description, "utf-8");

      // `--no-short-title`: the child must not wait on a model to name the
      // change; this process does that after answering (nameInBackground).
      const args = ["add", "--format=json", "--accept", "--no-short-title", `--file=${descriptionFile}`];
      // `--key=value` in one token: a summary starting with "-" stays a value.
      if (summary) args.push(`--summary=${summary}`);
      if (shortTitle) args.push(`--generated-short-title=${shortTitle}`);
      if (parentId !== undefined) args.push("--parent", parentId);
      args.push(ctx.projectDir);

      const { binPath, prefixArgs } = resolveRexCli(ctx.projectDir);
      const cliResult = await foundationExec(binPath, [...prefixArgs, ...args], {
        cwd: ctx.projectDir,
        timeout: resolveEffectiveCliTimeoutMs(ctx.projectDir, "add"),
        maxBuffer: 10 * 1024 * 1024,
        env: process.env,
      });

      if (cliResult.error && !cliResult.stdout.trim()) {
        throw new Error(cliResult.stderr || cliResult.error.message);
      }

      let changes: RexChangeRow[] | null = null;
      try {
        changes = v2AcceptedChanges(JSON.parse(cliResult.stdout));
      } catch {
        /* reported below as non-JSON output */
      }
      if (!changes) {
        throw new Error(
          `rex add did not report the changes it created: ${cliResult.stdout.trim() || cliResult.stderr.trim()}`,
        );
      }

      appendLog(ctx, {
        timestamp: new Date().toISOString(),
        event: "smart_add_accept",
        detail: `Added ${changes.length} change${changes.length === 1 ? "" : "s"} from Quick Add: ${changes
          .map((c) => c.title)
          .join(", ")}`,
      });

      broadcastPrdChanged(broadcast);
      void nameInBackground(ctx, changes.filter((c) => !c.shortTitle).map((c) => ({ id: c.id, title: c.title })), broadcast);

      jsonResponse(res, 200, { ok: true, changes });
    } finally {
      try { rmSync(tmpDir, { recursive: true, force: true }); } catch { /* ignore */ }
    }
  } catch (err) {
    errorResponse(res, 500, errorMessage(err));
  }
  return true;
}

/** Handle POST /api/rex/batch-import — process multiple ideas with consolidated review */
async function handleBatchImport(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: ServerContext,
  broadcast?: WebSocketBroadcaster,
): Promise<boolean> {
  const doc = loadPRDOr404(ctx, res);
  if (!doc) return true;

  try {
    const body = await readBody(req, res);
    const input = JSON.parse(body) as {
      items: Array<{
        content: string;
        format?: "text" | "markdown" | "json";
        source?: string;
      }>;
      parentId?: string;
      /** If true, accept proposals immediately without returning for review. */
      accept?: boolean;
    };

    if (!Array.isArray(input.items) || input.items.length === 0) {
      errorResponse(res, 400, "At least one import item is required");
      return true;
    }

    // Validate items
    for (let i = 0; i < input.items.length; i++) {
      const item = input.items[i];
      if (!item.content || typeof item.content !== "string" || item.content.trim().length === 0) {
        errorResponse(res, 400, `Item ${i + 1} has empty content`);
        return true;
      }
    }

    const parentId = requestedParentIdOr400(ctx, res, input.parentId);
    if (parentId === null) return true;

    // Write items to temp files and build --file args for rex CLI
    const tmpDir = mkdtempSync(join(tmpdir(), "rex-batch-"));
    const filePaths: string[] = [];
    const itemSources: string[] = [];

    try {
      for (let i = 0; i < input.items.length; i++) {
        const item = input.items[i];
        const format = item.format ?? "text";
        const ext = BATCH_FORMAT_EXT[format] ?? ".txt";
        const fileName = `batch-${i}${ext}`;
        const filePath = join(tmpDir, fileName);
        writeFileSync(filePath, item.content, "utf-8");
        filePaths.push(filePath);
        itemSources.push(item.source ?? fileName);
      }

      // Build rex CLI args: add --format=json --file=<f1> --file=<f2> ...
      const args = ["add", "--format=json"];
      if (parentId !== undefined) args.push("--parent", parentId);
      if (input.accept) args.push("--accept");
      for (const fp of filePaths) {
        args.push(`--file=${fp}`);
      }
      args.push(ctx.projectDir);

      const { binPath, prefixArgs } = resolveRexCli(ctx.projectDir);
      const binArgs = [...prefixArgs, ...args];

      // Batch import runs an LLM round-trip per item (same underlying `rex
      // add` smart-parsing as handleSmartAddPreview), so a fixed short
      // timeout under-serves larger batches — honor the user's configured
      // "CLI Timeouts" settings the same way handleAnalyze now does.
      const cliResult = await foundationExec(binPath, binArgs, {
        cwd: ctx.projectDir,
        timeout: resolveEffectiveCliTimeoutMs(ctx.projectDir, "add"),
        maxBuffer: 10 * 1024 * 1024,
      });

      if (cliResult.error && !cliResult.stdout.trim()) {
        throw new Error(cliResult.stderr || cliResult.error.message);
      }

      // Parse the JSON output from rex CLI
      let parsed: unknown;
      try {
        parsed = JSON.parse(cliResult.stdout);
      } catch {
        jsonResponse(res, 200, {
          proposals: [],
          confidence: 0,
          qualityIssues: [],
          itemCount: input.items.length,
          itemSources,
        });
        return true;
      }

      // A v2 tree answers in changes, not level-based proposals: a preview
      // without --accept, the rows it created with it. Reading only
      // `proposals` left the preview empty and, on accept, dropped both the
      // log line and the refresh broadcast for work that had been written.
      const changes = input.accept ? v2AcceptedChanges(parsed) : v2PreviewChanges(parsed);
      if (changes) {
        if (input.accept) {
          appendLog(ctx, {
            timestamp: new Date().toISOString(),
            event: "batch_import_accept",
            detail: `Batch imported ${input.items.length} items (${changes.length} changes added) from: ${itemSources.join(", ")}`,
          });

          broadcastPrdChanged(broadcast);
        }

        jsonResponse(res, 200, {
          ...(input.accept ? { ok: true } : { preview: true }),
          changes,
          proposals: [],
          confidence: 0,
          qualityIssues: [],
          itemCount: input.items.length,
          itemSources,
          added: input.accept ? changes.length : 0,
        });
        return true;
      }

      const output = parsed as RexAddOutput;
      const proposals = output.proposals ?? [];
      const proposalArray = Array.isArray(proposals) ? proposals : [];
      const confidence = computeConfidence(proposalArray as Record<string, unknown>[]);

      // If accept mode was used, proposals were already committed
      if (input.accept && output.added) {
        appendLog(ctx, {
          timestamp: new Date().toISOString(),
          event: "batch_import_accept",
          detail: `Batch imported ${input.items.length} items (${output.added} PRD items added) from: ${itemSources.join(", ")}`,
        });

        broadcastPrdChanged(broadcast);
      }

      jsonResponse(res, 200, {
        proposals: proposalArray,
        confidence,
        qualityIssues: output.qualityIssues ?? [],
        itemCount: input.items.length,
        itemSources,
        added: output.added ?? 0,
      });
    } finally {
      // Clean up temp files
      try { rmSync(tmpDir, { recursive: true, force: true }); } catch { /* ignore */ }
    }
  } catch (err) {
    errorResponse(res, 500, errorMessage(err));
  }
  return true;
}
