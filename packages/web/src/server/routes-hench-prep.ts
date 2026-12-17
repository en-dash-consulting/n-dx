/**
 * What the Prepare task modal and the Ready to run list read.
 *
 * GET  /api/hench/prep/:taskId          — `ndx work --task=<id> --resolve`'s JSON (hench's
 *                                         defaults and where each came from, refusals, the
 *                                         equivalent command) plus the vendor's model catalog,
 *                                         whether pair review is supported (`pairSupported`),
 *                                         the hub's admission state, the worktree's state, the
 *                                         run's directory (`dir`), the item's header fields
 *                                         (`detail`), and `recommendation: null` (reserved for
 *                                         a later phase)
 * POST /api/hench/prep/:taskId/preview  — body `{options}`; `ndx work --task=<id> --dry-run
 *                                         <flags>`'s output as `{brief}`
 * GET  /api/hench/ready?limit=N&offset=M — a page of every actionable task in the order `ndx work
 *                                         --auto` would pick them (default 10, max 50 a page), with
 *                                         the `total`, each row's change and whether it carries
 *                                         saved run settings. A v2 tree is selected with rex's v2
 *                                         selector, as hench does
 * PUT  /api/hench/prep/:taskId          — body `{run, version}`; saves (or clears) the task's
 *                                         own run settings, which `ndx work` then applies
 *
 * Every route answers for the request's workspace: `ctx` is already the worktree the
 * `/w/<key>/` slot or `X-Ndx-Workspace` named, and the spawned `ndx` runs in
 * `ctx.projectDir`. The dashboard never re-derives hench's defaults — the resolve
 * mode is the single source.
 *
 * The three GET/POST routes write nothing: `--resolve` and `--dry-run` observe
 * claims read-only, which is what lets the GET spawn a process and the preview be
 * called repeatedly. The PUT is the one writer here, and it writes the PRD — so it
 * goes through `store.withTransaction` under the workspace's own PRD lock, like
 * every other PRD-writing route.
 *
 * @module web/server/routes-hench-prep
 */

import type { IncomingMessage, ServerResponse } from "node:http";
import { join } from "node:path";
import {
  REVIEW_MODELS,
  exec,
  getWorktreeRoot,
  listWorktrees,
  parseLLMConfig,
  resolveLayout,
  resolveReviewModel,
} from "@n-dx/llm-client";
import { readConfigSnapshot } from "./effective-agent-config.js";
import type { ServerContext } from "./types.js";
import { refuseWhileRestricted } from "./trust-gate.js";
import { errorResponse, jsonResponse, readBody } from "./response-utils.js";
import { resolveNdxBin } from "./routes-commands.js";
import { isForeignSiteRequest, refuseForeignSite } from "./request-security.js";
import { buildLlmCatalog } from "./routes-llm.js";
import { collectHeldRuns, resolveRunTargets } from "./routes-hench.js";
import { loadHenchConfig } from "./hench-config-fields.js";
import { loadStuckTaskIds, maxFailedAttemptsOf } from "./stuck-tasks.js";
import { validateRunOptions, writeContextNotesFile } from "./run-options.js";
import { PAIR_REVIEW_SUPPORTED } from "./llm-review.js";
import { isV2Tree, loadPRDSync, shortTitleField, summaryField } from "./prd-io.js";
import { checkSavedRun, savedRunVersion, writeTaskRun } from "./task-run-settings.js";
import { indexedUnitRefusal, unitRefusal } from "./runnable-units.js";
import { isRecord, itemTypeOf } from "../shared/index.js";
import {
  collectCompletedIds,
  findItem,
  indexTree,
  findActionableTasks,
  findActionableWork,
  openClaimsStore,
  resolveClaimHolder,
  walkTree,
} from "./rex-gateway.js";
import type { PRDItem, RunSettings, V2Tree } from "./rex-gateway.js";
import type { WebSocketBroadcaster } from "./websocket.js";
import {
  HUB_ADMISSION_HEADER,
  parseHubAdmissionHeader,
  resetsDeferred,
  runOptionArgs,
} from "../shared/index.js";
import type { HubMemoryPressure } from "../shared/index.js";

/** Re-exported: the fingerprint lives with the one save path in task-run-settings.ts. */
export { savedRunVersion };

/** `ndx work --resolve` reads the PRD and config: it answers in well under this. */
export const PREP_RESOLVE_TIMEOUT_MS = 15_000;
/** A dry run assembles the whole brief, so it gets longer. */
export const PREP_PREVIEW_TIMEOUT_MS = 30_000;

/**
 * `ndx` spawns the prep routes may have running at once. Each is a full CLI start
 * (up to {@link PREP_RESOLVE_TIMEOUT_MS} / {@link PREP_PREVIEW_TIMEOUT_MS}), so an
 * unbounded loop of requests would stack processes. Past the cap a request that
 * cannot join an in-flight resolve is answered 429.
 */
export const PREP_MAX_IN_FLIGHT = 4;

export const READY_DEFAULT_LIMIT = 10;
export const READY_MAX_LIMIT = 50;

/** Bytes of stderr kept in a 502: the end of it, where the failure is. */
const STDERR_TAIL_BYTES = 1000;

const PREP_ROUTE = /^\/api\/hench\/prep\/([^/?]+)(\/preview)?$/;
const READY_PATH = "/api/hench/ready";

/** The hub's admission gate as the modal shows it; null when not served through the hub. */
export interface PrepAdmission {
  running: number;
  max: number;
  queued: number;
  availableBytes: number | null;
  pressure: HubMemoryPressure;
  memoryPaused: boolean;
  /** New work is paused for an update. */
  held: boolean;
}

/** The worktree the request addressed, as the modal's header states it. */
export interface PrepWorkspace {
  key: string | null;
  root: string;
  branch: string | null;
  isAnchor: boolean;
  dirty: boolean;
  /** A run recorded in this worktree is live or cannot be confirmed dead. */
  liveRun: boolean;
}

/** One row of the Ready to run list. */
export interface ReadyTask {
  id: string;
  title: string;
  /** Short name the row shows in place of the title when present. */
  shortTitle?: string;
  /** Plain-language summary for non-coders; the row shows it in place of the title when present. */
  summary?: string;
  /**
   * The start of the item's description, whitespace collapsed and cut at
   * {@link READY_DESCRIPTION_MAX} characters; absent when it has none. The card
   * shows it under the title, as the Up next card did.
   */
  description?: string;
  status: string;
  priority: string | null;
  itemType: string;
  /** Ancestor titles, root first. */
  parentChain: string[];
  /** The change the task belongs to (a task-less change is its own); on v1, the nearest ancestor. */
  change: { id: string; title: string } | null;
  criteriaCount: number;
  tags: string[];
  /** In progress with no live run: `ndx work` would pick it up where it stopped. */
  resume: boolean;
  /** A run of this task is live (or cannot be confirmed dead) in some worktree. */
  liveRun: boolean;
  /** Who it is assigned to: the task's own assignee, else its nearest assigned ancestor's. Null when nobody is. */
  assignee: string | null;
  /** The task's saved run tier, when it carries one; null runs on the project default. */
  tier: string | null;
  /** The task carries its own run settings, which `ndx work` applies. */
  saved: boolean;
}

/** Characters of description a ready card carries: two lines at most. */
export const READY_DESCRIPTION_MAX = 200;

function descriptionField(item: { description?: unknown }): { description?: string } {
  const text = typeof item.description === "string" ? item.description.replace(/\s+/g, " ").trim() : "";
  if (!text) return {};
  return { description: text.length > READY_DESCRIPTION_MAX ? `${text.slice(0, READY_DESCRIPTION_MAX - 1).trimEnd()}…` : text };
}

function tail(text: string): string {
  return text.length > STDERR_TAIL_BYTES ? text.slice(-STDERR_TAIL_BYTES) : text;
}

interface NdxRun {
  stdout: string;
  stderr: string;
  failure: string | null;
}

/** Spawns running now, across both routes. */
let inFlight = 0;

/** An identical resolve in flight, joined rather than spawned again. */
interface SharedResolve {
  run: Promise<NdxRun>;
  controller: AbortController;
  waiters: number;
}
const sharedResolves = new Map<string, SharedResolve>();

/**
 * Run `ndx <args>` in the workspace's directory, through the same binary the
 * terminal uses. Aborting `signal` kills the child and its tree.
 */
async function runNdx(ctx: ServerContext, args: string[], timeout: number, signal?: AbortSignal): Promise<NdxRun> {
  const { bin, args: prefixArgs } = resolveNdxBin(ctx);
  inFlight++;
  try {
    const result = await exec(bin, [...prefixArgs, ...args], { cwd: ctx.projectDir, timeout, signal });
    const failure = result.exitCode === 0
      ? null
      : signal?.aborted
        ? "Cancelled: the client disconnected"
        : result.exitCode === null
          ? `Timed out after ${Math.round(timeout / 1000)}s`
          : `Exited with code ${result.exitCode}`;
    return { stdout: result.stdout, stderr: result.stderr, failure };
  } finally {
    inFlight--;
  }
}

/** An AbortController that fires when the client goes away before the response is written. */
function abortOnDisconnect(res: ServerResponse): AbortController {
  const controller = new AbortController();
  res.once("close", () => {
    if (!res.writableEnded) controller.abort();
  });
  return controller;
}

function refuseBusy(res: ServerResponse): true {
  res.setHeader("Retry-After", "2");
  jsonResponse(res, 429, { error: "Too many prepare requests in flight; retry shortly" });
  return true;
}

/** What a caller inside this server is told while {@link PREP_MAX_IN_FLIGHT} spawns are running. */
const BUSY_FAILURE = "too many prepare requests in flight";

/** A failed run for a caller inside this server: the reason, then the tail of stderr when there is any. */
function failureOf(run: NdxRun): string {
  return `${run.failure}${run.stderr.trim() ? `: ${tail(run.stderr)}` : ""}`;
}

/** A run's stdout as a JSON object; null when it is not JSON, or not an object. */
function stdoutObject(run: NdxRun): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(run.stdout);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function admissionOf(req: IncomingMessage): PrepAdmission | null {
  const header = parseHubAdmissionHeader(req.headers[HUB_ADMISSION_HEADER]);
  if (!header) return null;
  return {
    running: header.running,
    max: header.maxSessions,
    queued: header.queued,
    availableBytes: header.availableBytes ?? null,
    pressure: header.pressure ?? "unknown",
    memoryPaused: header.memoryPaused ?? false,
    held: header.held ?? false,
  };
}

async function workspaceOf(
  ctx: ServerContext,
  resolved: Record<string, unknown>,
): Promise<PrepWorkspace> {
  const hench = (resolved["workspace"] ?? {}) as Record<string, unknown>;
  const servedRoot = getWorktreeRoot(ctx.projectDir);
  const worktrees = await listWorktrees(ctx.projectDir);
  const served = worktrees.find((wt) => wt.path === servedRoot);
  // The root run records are filed under, as collectHeldRuns names it: the
  // project's directory in its worktree, or the served directory outside git.
  const root = (await resolveRunTargets(ctx)).find((target) => target.served)?.root ?? ctx.projectDir;
  const held = await collectHeldRuns(ctx);
  return {
    key: ctx.workspace ?? null,
    root,
    branch: served ? served.branch : typeof hench["branch"] === "string" ? hench["branch"] : null,
    // Outside a git repository the served directory is the only workspace.
    isAnchor: served ? served.isMain : true,
    dirty: hench["dirty"] === true,
    liveRun: held.some((run) => run.root === root),
  };
}

/** What the modal offers as one reviewer vendor's review model. */
export interface PrepReviewer {
  models: string[];
  /** The vendor's built-in reviewer. */
  vendorDefault: string;
  /** The reviewer the project's config resolves for this vendor with no task setting. */
  projectDefault: string;
}

/** Vendors a pair review may name (`reviewVendor`'s values). */
const REVIEWER_VENDORS = ["claude", "codex"] as const;

/**
 * The resolved vendor's catalog entry (null when no vendor resolved), and each
 * reviewer vendor's own models: a pair review's model belongs to the reviewer,
 * not the executor.
 */
async function catalogFor(
  ctx: ServerContext,
  resolved: Record<string, unknown>,
): Promise<{ catalog: unknown; reviewers: Record<string, PrepReviewer> }> {
  const settings = (resolved["resolved"] ?? {}) as Record<string, { value?: unknown } | undefined>;
  const vendor = settings["vendor"]?.value;
  const all = await buildLlmCatalog(ctx.projectDir, false);
  const entry = typeof vendor === "string" ? (all as unknown as Record<string, unknown>)[vendor] : undefined;
  const llmConfig = parseLLMConfig(readConfigSnapshot(ctx.projectDir).ndx);
  const reviewers: Record<string, PrepReviewer> = {};
  for (const v of REVIEWER_VENDORS) {
    reviewers[v] = {
      models: all[v].models,
      vendorDefault: REVIEW_MODELS[v],
      projectDefault: resolveReviewModel(v, llmConfig, undefined),
    };
  }
  return { catalog: entry === undefined ? null : { vendor, ...(entry as object) }, reviewers };
}

/** What the modal's header says about the task beyond hench's `task`; null when the PRD has no such item. */
export interface PrepDetail {
  priority: string | null;
  /** Ancestor titles, epic first. */
  parentChain: string[];
  criteriaCount: number;
}

type PrdEntry = NonNullable<ReturnType<typeof findItem>>;

function prdEntryOf(ctx: ServerContext, taskId: string): PrdEntry | null {
  const doc = loadPRDSync(ctx.rexDir);
  return doc ? findItem(doc.items, taskId) : null;
}

/** Eligibility before any resolve/preview spawn or temporary context file. */
function preparationRefusal(ctx: ServerContext, taskId: string): string | null {
  const doc = loadPRDSync(ctx.rexDir);
  if (!doc) return null;
  const entry = findItem(doc.items, taskId);
  if (entry) return unitRefusal(doc.items, doc.product)(entry.item);
  // Known display ids and aliases need the same gate as their canonical id.
  if (isV2Tree(ctx.rexDir)) {
    const index = indexTree({ product: doc.product ?? [], changes: doc.items as unknown as V2Tree["changes"] });
    if (index.resolve(taskId)) return indexedUnitRefusal(index)(taskId);
  }
  // Truly unknown refs retain the CLI's existing resolution diagnostics.
  return null;
}

function detailOf(entry: PrdEntry | null): PrepDetail | null {
  if (!entry) return null;
  return {
    priority: entry.item.priority ?? null,
    parentChain: entry.parents.map((p) => p.title),
    criteriaCount: entry.item.acceptanceCriteria?.length ?? 0,
  };
}

/** `--reset-deferred` when execute would pass it, so resolve and preview describe the run execute starts. */
function resetDeferredArgs(entry: PrdEntry | null): string[] {
  return resetsDeferred(entry?.item.status) ? ["--reset-deferred"] : [];
}

/** The request body as a JSON object, or null once it has answered 400 because it is not one. */
async function readObjectBody(req: IncomingMessage, res: ServerResponse): Promise<Record<string, unknown> | null> {
  try {
    const parsed: unknown = JSON.parse(await readBody(req, res));
    if (!isRecord(parsed)) throw new Error("not an object");
    return parsed;
  } catch {
    errorResponse(res, 400, "Invalid JSON in request body");
    return null;
  }
}

/** PUT /api/hench/prep/:taskId — save or clear the task's own run settings. */
async function handleSave(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: ServerContext,
  taskId: string,
  broadcast?: WebSocketBroadcaster,
): Promise<boolean> {
  const body = await readObjectBody(req, res);
  if (!body) return true;

  const version = body["version"];
  if (typeof version !== "string" || version.length === 0) {
    errorResponse(res, 400, 'Body must carry "version" (the version a GET reported)');
    return true;
  }
  const checked = await checkSavedRun(ctx.projectDir, body["run"]);
  if (!checked.ok) {
    jsonResponse(res, 400, { error: checked.error, ...(checked.key ? { key: checked.key } : {}) });
    return true;
  }

  // The one save path, shared with an execute's `saveRun` (task-run-settings.ts).
  const written = await writeTaskRun(ctx, taskId, { run: checked.run, version }, broadcast);
  if (!written.ok) {
    jsonResponse(res, written.status, written.body);
    return true;
  }

  const workspace = await workspaceOf(ctx, {});
  jsonResponse(res, 200, {
    saved: written.saved,
    version: written.version,
    // The modal says "Saved on branch <name>; lands when the branch merges" off
    // the anchor, so it needs to know which workspace took the write.
    workspace: { key: workspace.key, branch: workspace.branch, isAnchor: workspace.isAnchor },
  });
  return true;
}

/** GET /api/hench/prep/:taskId */
async function handlePrep(req: IncomingMessage, res: ServerResponse, ctx: ServerContext, taskId: string): Promise<boolean> {
  const refusal = preparationRefusal(ctx, taskId);
  if (refusal) { errorResponse(res, 400, refusal); return true; }
  const entry = prdEntryOf(ctx, taskId);
  // Requests for the same task share one spawn; the child is killed only once
  // every request waiting on it has disconnected.
  const key = `${ctx.projectDir}\0${taskId}`;
  let shared = sharedResolves.get(key);
  if (!shared) {
    if (inFlight >= PREP_MAX_IN_FLIGHT) return refuseBusy(res);
    const controller = new AbortController();
    const started = runNdx(
      ctx,
      ["work", `--task=${taskId}`, "--resolve", ...resetDeferredArgs(entry), ctx.projectDir],
      PREP_RESOLVE_TIMEOUT_MS,
      controller.signal,
    ).finally(() => sharedResolves.delete(key));
    shared = { run: started, controller, waiters: 0 };
    sharedResolves.set(key, shared);
  }
  const joined = shared;
  joined.waiters++;
  res.once("close", () => {
    if (res.writableEnded) return;
    if (--joined.waiters === 0) joined.controller.abort();
  });
  const run = await joined.run;
  if (res.destroyed) return true;
  if (run.failure) {
    jsonResponse(res, 502, { error: `Could not resolve the run: ${run.failure}`, stderr: tail(run.stderr) });
    return true;
  }
  const resolved = stdoutObject(run);
  if (!resolved) {
    jsonResponse(res, 502, { error: "Could not resolve the run: the resolve output was not JSON", stderr: tail(run.stderr) });
    return true;
  }
  const [{ catalog, reviewers }, workspace] = await Promise.all([catalogFor(ctx, resolved), workspaceOf(ctx, resolved)]);
  jsonResponse(res, 200, {
    ...resolved,
    // The directory the execute spawn passes, so the modal's command line is the spawned one.
    dir: ctx.projectDir,
    detail: detailOf(entry),
    // What a save must send back, so a PUT can tell "nothing changed since I
    // loaded this" from "someone else saved in between".
    savedVersion: savedRunVersion(entry?.item.run as RunSettings | undefined),
    catalog,
    reviewers,
    // The modal disables its Pair choice on this, as the Robot Wrangler page does.
    pairSupported: PAIR_REVIEW_SUPPORTED,
    admission: admissionOf(req),
    workspace: { ...(resolved["workspace"] as object | undefined), ...workspace },
    recommendation: null,
  });
  return true;
}

/**
 * `ndx work --task=<id> --resolve` for the run `options` would start, for a
 * caller inside this server that renders it: a Sidecar work card. Options are
 * checked as the execute route checks them; a refusal is the failure.
 */
export async function resolveTaskRun(
  ctx: ServerContext,
  taskId: string,
  options: unknown,
  signal?: AbortSignal,
): Promise<{ ok: true; resolution: Record<string, unknown> } | { ok: false; failure: string }> {
  const refusal = preparationRefusal(ctx, taskId);
  if (refusal) return { ok: false, failure: refusal };
  const checked = await validateRunOptions(ctx.projectDir, options);
  if (!checked.ok) return { ok: false, failure: `the run options are refused: ${checked.error}` };
  if (inFlight >= PREP_MAX_IN_FLIGHT) return { ok: false, failure: BUSY_FAILURE };
  const run = await runNdx(
    ctx,
    ["work", `--task=${taskId}`, "--resolve", ...resetDeferredArgs(prdEntryOf(ctx, taskId)), ...runOptionArgs(checked.options), ctx.projectDir],
    PREP_RESOLVE_TIMEOUT_MS,
    signal,
  );
  if (run.failure) return { ok: false, failure: failureOf(run) };
  const resolution = stdoutObject(run);
  return resolution ? { ok: true, resolution } : { ok: false, failure: "the resolve output was not JSON" };
}

/**
 * `ndx work --task=<id> --dry-run` for the run `options` would start, for a
 * caller inside this server that renders it: the Sidecar Describe lens. A
 * refusal or timeout is the failure.
 */
export async function previewTaskRun(
  ctx: ServerContext,
  taskId: string,
  options: unknown,
  signal?: AbortSignal,
): Promise<{ ok: true; brief: string } | { ok: false; failure: string }> {
  const refusal = preparationRefusal(ctx, taskId);
  if (refusal) return { ok: false, failure: refusal };
  const checked = await validateRunOptions(ctx.projectDir, options);
  if (!checked.ok) return { ok: false, failure: `the run options are refused: ${checked.error}` };
  if (inFlight >= PREP_MAX_IN_FLIGHT) return { ok: false, failure: BUSY_FAILURE };
  const run = await runNdx(
    ctx,
    ["work", `--task=${taskId}`, "--dry-run", ...runOptionArgs(checked.options), ...resetDeferredArgs(prdEntryOf(ctx, taskId)), ctx.projectDir],
    PREP_PREVIEW_TIMEOUT_MS,
    signal,
  );
  if (run.failure) return { ok: false, failure: failureOf(run) };
  return { ok: true, brief: run.stdout };
}

/**
 * `hench runs diagnose <run-id> --format=json` through `ndx hench`, for a
 * caller inside this server that renders it: the Sidecar Diagnose run lens,
 * for a run whose record carries no verdict. Hench prints the verdict but does
 * not write it. A refusal (the run is completed, or running with its process
 * alive) or a timeout is the failure. `dir` is the project directory of the
 * worktree the run was made in, whose `.hench/runs/` holds it, as the Runs
 * and Live sweep lists them (`RunTarget.root`).
 */
export async function diagnoseTaskRun(
  ctx: ServerContext,
  runId: string,
  dir: string,
  signal?: AbortSignal,
): Promise<{ ok: true; diagnosis: Record<string, unknown> } | { ok: false; failure: string }> {
  if (inFlight >= PREP_MAX_IN_FLIGHT) return { ok: false, failure: BUSY_FAILURE };
  const run = await runNdx(
    ctx,
    ["hench", "runs", "diagnose", runId, "--format=json", dir],
    PREP_RESOLVE_TIMEOUT_MS,
    signal,
  );
  if (run.failure) return { ok: false, failure: failureOf(run) };
  const diagnosis = stdoutObject(run);
  return diagnosis ? { ok: true, diagnosis } : { ok: false, failure: "the diagnose output was not JSON" };
}

/** POST /api/hench/prep/:taskId/preview */
async function handlePreview(req: IncomingMessage, res: ServerResponse, ctx: ServerContext, taskId: string): Promise<boolean> {
  const refusal = preparationRefusal(ctx, taskId);
  if (refusal) { errorResponse(res, 400, refusal); return true; }
  const body = await readObjectBody(req, res);
  if (!body) return true;
  const checked = await validateRunOptions(ctx.projectDir, body["options"]);
  if (!checked.ok) {
    jsonResponse(res, 400, { error: checked.error, key: checked.key });
    return true;
  }
  const { options } = checked;
  if (inFlight >= PREP_MAX_IN_FLIGHT) return refuseBusy(res);
  const disconnect = abortOnDisconnect(res);
  const contextFile = options.contextNotes ? await writeContextNotesFile(options.contextNotes) : null;
  let run: Awaited<ReturnType<typeof runNdx>>;
  try {
    run = await runNdx(
      ctx,
      [
        "work", `--task=${taskId}`, "--dry-run",
        ...runOptionArgs(options, contextFile?.path),
        // The dry run reads the task as reset without writing it.
        ...resetDeferredArgs(prdEntryOf(ctx, taskId)),
        ctx.projectDir,
      ],
      PREP_PREVIEW_TIMEOUT_MS,
      disconnect.signal,
    );
  } finally {
    await contextFile?.remove();
  }
  if (res.destroyed) return true;
  if (run.failure) {
    // A refusal prints its reason on stdout, so it travels with the failure.
    jsonResponse(res, 502, { error: `Could not preview the run: ${run.failure}`, stderr: tail(run.stderr), brief: run.stdout });
    return true;
  }
  jsonResponse(res, 200, { brief: run.stdout });
  return true;
}

/**
 * The `limit` query parameter: default {@link READY_DEFAULT_LIMIT}, clamped to
 * 1..{@link READY_MAX_LIMIT}. The whole value must be a number and an integer —
 * `Number()` reads `1e9` as a billion, where `parseInt` read it as 1 and `10abc`
 * as 10. Blank, partial or fractional values fall back to the default.
 */
function readyLimit(url: string): number {
  const raw = new URL(url, "http://localhost").searchParams.get("limit");
  const n = raw === null || raw.trim() === "" ? NaN : Number(raw);
  if (!Number.isInteger(n)) return READY_DEFAULT_LIMIT;
  return Math.min(READY_MAX_LIMIT, Math.max(1, n));
}

/**
 * `all=1` asks for every row in one reply. Each request re-reads the claims
 * store and every run record and reselects, so a client that wants the whole
 * list pays for one pass, not one per {@link READY_MAX_LIMIT} rows.
 */
function readyAll(url: string): boolean {
  return new URL(url, "http://localhost").searchParams.get("all") === "1";
}

/** The `offset` query parameter: a whole number from 0, else 0. */
function readyOffset(url: string): number {
  const raw = new URL(url, "http://localhost").searchParams.get("offset");
  const n = raw === null || raw.trim() === "" ? NaN : Number(raw);
  return Number.isInteger(n) && n > 0 ? n : 0;
}

/** An actionable task with the change it belongs to. */
interface ReadyPick {
  item: PRDItem;
  parents: PRDItem[];
  change: ReadyTask["change"];
}

/**
 * Every actionable task, best first. A v2 tree is selected with rex's v2
 * selector (Inbox changes never list, a task-less change is one runnable unit,
 * a change with tasks lists its tasks), a v1 tree with the v1 selector. One
 * selection pass and one walk of the projection, never a lookup per row.
 */
function pickReady(
  rexDir: string,
  doc: NonNullable<ReturnType<typeof loadPRDSync>>,
  excludeIds: ReadonlySet<string>,
  completedIds: Set<string>,
): ReadyPick[] {
  if (isV2Tree(rexDir)) {
    const tree: V2Tree = { product: doc.product ?? [], changes: doc.items as unknown as V2Tree["changes"] };
    const byId = new Map<string, { item: PRDItem; parents: PRDItem[] }>();
    for (const entry of walkTree(doc.items)) byId.set(entry.item.id, entry);
    return findActionableWork(tree, { excludeIds }).flatMap((unit) => {
      const entry = byId.get(unit.node.id);
      return entry ? [{ ...entry, change: { id: unit.change.id, title: unit.change.title } }] : [];
    });
  }
  return findActionableTasks(doc.items, completedIds, Number.MAX_SAFE_INTEGER, { excludeIds }).map(({ item, parents }) => {
    const parent = parents[parents.length - 1];
    return { item, parents, change: parent ? { id: parent.id, title: parent.title } : null };
  });
}

/** GET /api/hench/ready */
async function handleReady(req: IncomingMessage, res: ServerResponse, ctx: ServerContext): Promise<boolean> {
  const doc = loadPRDSync(ctx.rexDir);
  if (!doc) {
    errorResponse(res, 404, "No PRD data found");
    return true;
  }
  const all = readyAll(req.url ?? READY_PATH);
  const limit = all ? Number.POSITIVE_INFINITY : readyLimit(req.url ?? READY_PATH);
  const offset = all ? 0 : readyOffset(req.url ?? READY_PATH);
  const holder = resolveClaimHolder(ctx.projectDir);
  const foreign = await openClaimsStore(ctx.projectDir).claimedElsewhere(holder.worktreeRoot);
  const liveTaskIds = new Set((await collectHeldRuns(ctx)).map((run) => run.taskId));
  const completedIds = collectCompletedIds(doc.items);
  // `--auto` skips stuck tasks and counts them done for their dependents; so does this list.
  const stuckIds = await loadStuckTaskIds(
    join(resolveLayout(ctx.projectDir).henchDir, "runs"),
    maxFailedAttemptsOf(loadHenchConfig(ctx.projectDir)),
  );
  for (const id of stuckIds) completedIds.add(id);

  // The order `ndx work --auto` picks in, in one selection pass. Asking for the
  // next task once per row rebuilt the comparator each time and froze the
  // request thread for seconds. Tasks another worktree holds are excluded.
  const picked = pickReady(ctx.rexDir, doc, new Set([...foreign.keys(), ...stuckIds]), completedIds);
  const tasks: ReadyTask[] = picked.slice(offset, offset + limit).map(({ item, parents, change }) => {
    const liveRun = liveTaskIds.has(item.id);
    return {
      id: item.id,
      title: item.title,
      ...shortTitleField(item),
      ...summaryField(item),
      ...descriptionField(item),
      status: item.status,
      priority: item.priority ?? null,
      itemType: itemTypeOf(item),
      parentChain: parents.map((p) => p.title),
      change,
      criteriaCount: item.acceptanceCriteria?.length ?? 0,
      tags: item.tags ?? [],
      resume: item.status === "in_progress" && !liveRun,
      liveRun,
      assignee: [item, ...[...parents].reverse()].find((i) => typeof i.assignee === "string" && i.assignee.trim() !== "")?.assignee ?? null,
      tier: typeof (item.run as RunSettings | undefined)?.tier === "string" ? (item.run as RunSettings).tier as string : null,
      saved: savedRunVersion(item.run as RunSettings | undefined) !== "none",
    };
  });
  // `dir` is what execute passes `ndx work`, so a copied command matches the run.
  jsonResponse(res, 200, { tasks, limit: all ? picked.length : limit, offset, total: picked.length, dir: ctx.projectDir });
  return true;
}

/** Handle the prep and ready routes. Resolves true if the request was handled. */
export async function handleHenchPrepRoute(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: ServerContext,
  broadcast?: WebSocketBroadcaster,
): Promise<boolean> {
  const url = req.url || "/";
  const path = url.split("?")[0]!;
  const method = req.method || "GET";

  // These GETs make the server work (a spawn, a PRD scan), so a foreign page's
  // <img src> must not be able to trigger them. The browser already blocks the
  // cross-origin read; the work is not blocked, so refuse it here.
  if (path === READY_PATH && method === "GET") {
    return isForeignSiteRequest(req) ? refuseForeignSite(res) : handleReady(req, res, ctx);
  }

  const match = PREP_ROUTE.exec(path);
  if (!match) return false;
  let taskId: string;
  try {
    taskId = decodeURIComponent(match[1]!);
  } catch {
    errorResponse(res, 400, "Task id is not valid URL encoding");
    return true;
  }
  // The preview and the prep GET spawn `ndx work` against this repository's
  // execution config, so both wait until it has been accepted.
  if (match[2]) {
    if (method !== "POST") return false;
    return refuseWhileRestricted(res, ctx.projectDir) ? true : handlePreview(req, res, ctx, taskId);
  }
  // The PUT writes the PRD, so a foreign page must not reach it either — the
  // browser's preflight already blocks the common shapes, but the write is what
  // matters and it is refused here rather than relying on that.
  if (method === "PUT") {
    return isForeignSiteRequest(req) ? refuseForeignSite(res) : handleSave(req, res, ctx, taskId, broadcast);
  }
  if (method !== "GET") return false;
  if (isForeignSiteRequest(req)) return refuseForeignSite(res);
  return refuseWhileRestricted(res, ctx.projectDir) ? true : handlePrep(req, res, ctx, taskId);
}
