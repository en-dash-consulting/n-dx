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

/** The query parameter the dashboard's session script exchanges (shared/auth.ts `NONCE_QUERY_PARAM`). */
export const NONCE_QUERY_PARAM = "ndx_nonce";

export function hubOrigin(port: number): string {
  return `http://127.0.0.1:${port}`;
}

/** `/p/<id>/[w/<key>/]<view>`, with each segment encoded. */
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
  return nonce ? `${url}?${NONCE_QUERY_PARAM}=${encodeURIComponent(nonce)}` : url;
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

export function sameSelection(a: Selection | null, b: Selection | null): boolean {
  if (a === null || b === null) return a === b;
  return a.projectId === b.projectId && a.worktreeKey === b.worktreeKey;
}
