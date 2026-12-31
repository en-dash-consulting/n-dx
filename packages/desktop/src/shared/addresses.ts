/**
 * Dashboard addresses on the hub.
 *
 * The hub serves each project's dashboard under `/p/<id>/`, and a worktree
 * other than the anchor under `/p/<id>/w/<key>/` (packages/web/src/shared/
 * base-path.ts, whose patterns this twins: a segment is anything up to the
 * next `/`, `?` or `#`). The worktree is always addressed by its workspace
 * key, never its branch: a branch is a display label and may contain `/`.
 */

/** A repository, and the worktree inside it; `worktreeKey` null means the anchor. */
export interface Selection {
  projectId: string;
  worktreeKey: string | null;
}

/** First visit lands on Work → Now, whose route is `work`. */
export const LANDING_VIEW = "work";

/**
 * One of the new pages (packages/web/src/server/routes-app-pages.ts), the home
 * unless `page` names another ("/result/<id>", encoded), with what the page is
 * told in its query.
 */
export function appView(query = "", page = "/"): string {
  return `app${page}${query ? `?${query}` : ""}`;
}

/** The query parameter the dashboard's session script exchanges (shared/auth.ts `NONCE_QUERY_PARAM`). */
export const NONCE_QUERY_PARAM = "ndx_nonce";

export function hubOrigin(port: number): string {
  return `http://127.0.0.1:${port}`;
}

/** `/p/<id>/[w/<key>/]<view>`; the id and key are encoded here, `view` arrives encoded. */
export function dashboardPath(selection: Selection, view: string = LANDING_VIEW): string {
  const project = `/p/${encodeURIComponent(selection.projectId)}/`;
  const slot = selection.worktreeKey === null ? "" : `w/${encodeURIComponent(selection.worktreeKey)}/`;
  return `${project}${slot}${view.replace(/^\/+/, "")}`;
}

/**
 * The URL a top-level dashboard load uses. `nonce` is a fresh single-use
 * landing nonce, or null where the hub runs without auth. The result is a
 * credential while the nonce is unspent: never log it.
 */
export function dashboardUrl(port: number, selection: Selection, nonce: string | null, view?: string): string {
  const url = `${hubOrigin(port)}${dashboardPath(selection, view)}`;
  // The session script strips only the nonce and keeps the rest of the query (`?run=`).
  return nonce ? `${url}${url.includes("?") ? "&" : "?"}${NONCE_QUERY_PARAM}=${encodeURIComponent(nonce)}` : url;
}

/** What a monitor row opens in its project's dashboard. */
export interface RunTarget {
  projectId: string;
  /** Null for the main checkout. */
  worktreeKey: string | null;
  taskId: string | null;
  /** Null for a queued request, which has no run yet. */
  runId: string | null;
}

/**
 * The dashboard view a monitor row opens:
 * - a run of a task: `live/task/<taskId>?run=<runId>` — the running-task page
 *   selects the run named by `?run=` (packages/web/src/viewer/views/live-task-model.ts `RUN_PARAM`);
 * - a run without a task: `hench-runs/<runId>`, the run's own page (a deep-link
 *   view in packages/web/src/viewer/route-state.ts);
 * - a queued request: `work`, where the project's queue strip lists it.
 */
export function runView(target: RunTarget): string {
  if (!target.runId) return LANDING_VIEW;
  const run = encodeURIComponent(target.runId);
  return target.taskId ? `live/task/${encodeURIComponent(target.taskId)}?run=${run}` : `hench-runs/${run}`;
}

const PROJECT_SLOT = /^\/p\/([^/?#]+)(?:\/w\/([^/?#]+))?/;

function decodeSegment(segment: string): string | null {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

/**
 * Which repository and worktree a dashboard URL shows, or null when it is not
 * a project page on this hub (the hub's own home, another origin, garbage).
 */
export function selectionFromUrl(url: string, origin: string): Selection | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.origin !== origin) return null;
  const match = PROJECT_SLOT.exec(parsed.pathname);
  if (!match) return null;
  const projectId = decodeSegment(match[1]);
  if (projectId === null) return null;
  if (match[2] === undefined) return { projectId, worktreeKey: null };
  const worktreeKey = decodeSegment(match[2]);
  return worktreeKey === null ? null : { projectId, worktreeKey };
}

const APP_PAGES = /^\/p\/[^/]+(?:\/w\/[^/]+)?\/app(?:\/|$)/;

/** Whether a URL is one of a project's new pages on this hub, and not its dashboard. */
export function isAppPage(url: string, origin: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  return parsed.origin === origin && APP_PAGES.test(parsed.pathname);
}

/** Whether a URL shows exactly this new page of this copy of a project. `page` is encoded, as for {@link appView}. */
export function showsAppPage(url: string, origin: string, selection: Selection, page: string): boolean {
  if (!isAppPage(url, origin) || !sameSelection(selectionFromUrl(url, origin), selection)) return false;
  const path = new URL(url).pathname;
  const mount = APP_PAGES.exec(path)?.[0].replace(/\/$/, "") ?? "";
  const plain = (address: string) => decodeSegment(address.replace(/\/+$/, ""));
  const shown = plain(path.slice(mount.length));
  return shown !== null && shown === plain(page);
}

export function sameSelection(a: Selection | null, b: Selection | null): boolean {
  if (a === null || b === null) return a === b;
  return a.projectId === b.projectId && a.worktreeKey === b.worktreeKey;
}
