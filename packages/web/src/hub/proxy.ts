/**
 * Reverse proxy from the hub to project servers.
 *
 * Two shapes of address reach a project:
 *
 * - `/p/<id>/…` — explicit. The prefix is stripped and the rest is forwarded
 *   to that project's server, so the server keeps seeing root-relative paths
 *   and every single-project assumption in it holds. The viewer served this
 *   way derives the same prefix from `location.pathname` and puts it back on
 *   everything it requests (see viewer/base-path.ts); the two use one helper
 *   in src/shared so they cannot disagree about where the prefix ends.
 * - root — the compatibility alias. With exactly one project registered,
 *   `/`, `/api/*`, `/data/*`, `/mcp/*` and the WebSocket upgrade all go to
 *   it unchanged, so a single-project user (and the existing e2e suites)
 *   notice nothing. With several, `/` answers with the home page (one card
 *   per project, see home.ts) and everything else is a 409 naming the ids —
 *   a request that could mean two different repositories must not be
 *   guessed at.
 *
 * `/x/<name>/…` is neither: it is an extension's sidecar, started on the
 * first request (sidecars.ts) and forwarded with the prefix stripped. The
 * token was checked at the hub's boundary (request-guard.ts) and is removed
 * from what the sidecar receives — extension code never sees the per-user
 * credential — and `X-Ndx-Base-Path` tells the app its mount.
 * The bare `/x/<name>` redirects to `/x/<name>/` so the app's relative links
 * resolve under the mount. `/x/<name>/~f/<key>/…` is the same sidecar reached
 * by a Sidecar drawer tab: the key stood in for the token at the boundary
 * (frame-keys.ts), the mount includes it, and every answer is sandboxed
 * ({@link FRAME_CSP}).
 *
 * A browser cannot put a header on a page's scripts, styles and images, so
 * with the token on, a sidecar is also mounted under a key:
 * `/x/<name>/~<key>/…` ({@link SidecarManager.mountBase}), and that path is
 * its own credential for that one sidecar. A navigation to `/x/<name>/…`
 * without a credential gets {@link sidecarBootstrapPage} — the hub's page,
 * not the extension's — which signs in, asks `POST /api/hub/mounts/<name>`
 * for the keyed mount, and moves there. The extension's own pages are never
 * given the session script.
 *
 * `/hub` is the exception to both: it is the hub's own, and it serves the
 * chooser whatever is registered. That matters because `/` is overloaded —
 * the sole project's dashboard with one registered, the chooser with several
 * — which leaves a dashboard no stable address to link back to.
 *
 * `/hub/session/…` is the hub-scope Sidecar session: forwarded, HTTP and
 * WebSocket alike, to `/api/sidecar/hub/…` on the project server hosting it
 * (session-host.ts). Like everything here it is reached only past the hub's
 * request guard, so the token and origin checks have already run.
 *
 * Plain `node:http` and `node:net`: HTTP bodies stream in both directions;
 * a WebSocket upgrade is forwarded by writing the client's request head to
 * the upstream socket and piping the two sockets together.
 *
 * @module web/hub/proxy
 */

import { request as httpRequest } from "node:http";
import type { ClientRequest, IncomingHttpHeaders, IncomingMessage, OutgoingHttpHeaders, ServerResponse } from "node:http";
import { connect } from "node:net";
import { realpathSync } from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";
import type { Duplex } from "node:stream";
import {
  APP_STATE_PATH,
  AUTH_HEADER_NAME,
  FEATURE_DISABLED_HEADER,
  HUB_ADMISSION_HEADER,
  HUB_PATH,
  checkRunOptions,
  detectBasePath,
  formatHubAdmissionHeader,
  isHubChooserPath,
  isLoopbackOriginOnPort,
  loopbackOrigin,
  projectIdFromBasePath,
  stripBasePath,
  stripWorkspaceSlot,
  checkRunMode,
  hubSessionUpstreamPath,
  HUB_SESSION_ROUTES,
  HUB_SIDECAR_API_PREFIX,
  splitQueryParam,
  authRequiredPage,
  wantsHtml,
  injectSessionScript,
  authRequiredBody,
  BEARER_CHALLENGE,
  TICKET_QUERY_PARAM,
  removeTokenParam,
  tokensEqual,
  isRecord,
} from "../shared/index.js";
import type { RunMode, RunOptions, CredentialStore } from "../shared/index.js";
import type { HubHost } from "./hub-host.js";
import type { ProjectView } from "./project-view.js";
import { replayedRunFields } from "./admission.js";
import { buildHubOverview, fetchChildSnapshot } from "./overview.js";
import { HOME_EXTENSIONS_WAIT_MS, renderHomePage } from "./home.js";
import { buildExtensionsAnswer } from "./extensions.js";
import type { ExtensionView } from "./extensions.js";
import { suggestedParentDir } from "./new-project.js";
import { hubRoutePath } from "./request-guard.js";
import { SidecarManager } from "./sidecars.js";
import { HUB_SESSION_FEATURE, probeHubLens } from "./session-host.js";
import { readHubUsageTotals } from "./usage-ledger.js";
import type { EnsureResult } from "./sidecars.js";
import { FRAME_KEY_SEGMENT, parseKeyedPath } from "./frame-keys.js";

const UPSTREAM_HOST = "127.0.0.1";
/** `ndx refresh --live-server` posts here; with several projects the body's `dir` picks one. */
const RELOAD_PATH = "/api/reload";
const MAX_RELOAD_BODY_BYTES = 64 * 1024;
/** The execute request the admission gate stands in front of. */
const EXECUTE_PATH = "/api/hench/execute";
const MAX_EXECUTE_BODY_BYTES = 64 * 1024;
/** A hub session request is buffered so it can be replayed on the next host; a larger body is refused with 413. */
export const MAX_HUB_SESSION_BODY_BYTES = 1024 * 1024;
/** Header telling the project server which prefix the client used, for anything that builds absolute links. */
const FORWARDED_PREFIX_HEADER = "x-forwarded-prefix";
/** The Live overview: its agent-slots tile reports the machine's admission state when served through the hub. */
const LIVE_PATH = "/api/live";
/** The Prepare task modal's read: its admission strip reports the same gate state. */
const PREP_PATH = /^\/api\/hench\/prep\/[^/]+$/;
/** `/x/<name>` and everything under it: an extension's sidecar. */
const SIDECAR_PATH_PREFIX = "/x/";
const SIDECAR_PATH = /^\/x\/([^/]*)(\/.*)?$/;
/** The mount-key segment right after `/x/<name>`: `/~<key>` and the rest of the path. */
const MOUNT_KEY_SEGMENT = /^\/~([A-Za-z0-9_-]{16,})(\/.*)?$/;
/** Tells a sidecar the mount it is served under, trailing slash included, so it can build links. */
export const SIDECAR_BASE_PATH_HEADER = "x-ndx-base-path";
/**
 * On every frame-keyed response: an opaque origin even when the page is opened
 * full-window, so it never runs same-origin with a dashboard or the hub. No
 * `allow-same-origin`, no `allow-top-navigation`.
 */
export const FRAME_CSP = "sandbox allow-scripts allow-forms allow-popups allow-downloads";
/** Headers a frame-keyed response carries; the key in the URL must not leave in a Referer. */
const FRAME_RESPONSE_HEADERS = { "Content-Security-Policy": FRAME_CSP, "Referrer-Policy": "no-referrer" } as const;

/**
 * A whole HTTP response with no body, written straight to a socket — how an
 * upgrade is refused, since there is no `ServerResponse` to answer it with.
 * `statusLine` is the code and reason, `"403 Forbidden"`.
 */
export function bareResponse(statusLine: string): string {
  return `HTTP/1.1 ${statusLine}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`;
}

/** Put {@link FRAME_RESPONSE_HEADERS} on a keyed response before anything answers it, refusals included. */
export function setFrameResponseHeaders(res: ServerResponse): void {
  for (const [name, value] of Object.entries(FRAME_RESPONSE_HEADERS)) res.setHeader(name, value);
}

/** What to do with a request that is not the hub's own API. */
export type ProxyDecision =
  | { kind: "proxy"; project: ProjectView; path: string; prefix: string }
  /**
   * An extension sidecar, started on demand by the hub's {@link SidecarManager}.
   * `mountKey` is the key the path carried (`/x/<name>/~<key>/…`), not yet
   * checked; {@link mountKeyAdmits} checks it. `frameKey` is set for
   * `/x/<name>/~f/<key>/…`, and the prefix then ends with `/~f/<key>`; it is
   * checked at the hub's boundary.
   */
  | { kind: "sidecar"; name: string; path: string; prefix: string; mountKey?: string; frameKey?: string }
  /**
   * `/hub/session/…`: the hub-scope Sidecar, on the project server the hub
   * picks as its host (session-host.ts). `path` is the host's path for it.
   */
  | { kind: "hub-session"; path: string }
  /** The bare `/x/<name>`: the mount with its trailing slash. */
  | { kind: "redirect"; location: string }
  | { kind: "json"; status: number; body: unknown }
  | { kind: "html"; status: number; html: string }
  /**
   * The hub's own home page. A decision rather than rendered HTML because the
   * page joins every child's live status onto the registry, and `decideProxy`
   * is pure — the rendering happens in {@link handleProxyRequest}, which can
   * await.
   */
  | { kind: "home" };

/**
 * Decide where a request goes. Pure over the hub's project list, so the
 * routing rules are testable without sockets.
 *
 * @param upgrade true for a WebSocket upgrade — there is no page to serve, so
 *   the multi-project `/` case is a 409 rather than the project list.
 */
export function decideProxy(hub: HubHost, url: string, upgrade = false): ProxyDecision {
  const queryIdx = url.indexOf("?");
  const pathname = queryIdx === -1 ? url : url.slice(0, queryIdx);
  const query = queryIdx === -1 ? "" : url.slice(queryIdx);

  // `/x/` is the extensions' reserved prefix, checked first so neither a
  // project nor the root alias can claim it.
  const sidecar = SIDECAR_PATH.exec(pathname);
  if (sidecar) {
    const name = sidecar[1];
    const sidecarQuery = withoutTokenParam(query);
    if (!SidecarManager.isName(name)) {
      return { kind: "json", status: 404, body: { error: `No extension sidecar is named "${name}"`, reason: "none" } };
    }
    // A drawer tab's page: the key is part of the mount, so the app's
    // relative links keep it, and it is stripped before forwarding.
    const framed = parseKeyedPath(pathname);
    if (framed) {
      const prefix = `${SIDECAR_PATH_PREFIX}${name}/${FRAME_KEY_SEGMENT}/${framed.key}`;
      if (framed.rest === undefined && !upgrade) return { kind: "redirect", location: `${prefix}/${sidecarQuery}` };
      return { kind: "sidecar", name, path: (framed.rest || "/") + sidecarQuery, prefix, frameKey: framed.key };
    }
    const keyed = sidecar[2] === undefined ? null : MOUNT_KEY_SEGMENT.exec(sidecar[2]);
    if (keyed) {
      const mount = `${SIDECAR_PATH_PREFIX}${name}/~${keyed[1]}`;
      if (keyed[2] === undefined && !upgrade) return { kind: "redirect", location: `${mount}/${sidecarQuery}` };
      return { kind: "sidecar", name, path: (keyed[2] || "/") + sidecarQuery, prefix: mount, mountKey: keyed[1] };
    }
    // A WebSocket has no page to resolve relative links in, so it is served as "/".
    if (sidecar[2] === undefined && !upgrade) {
      return { kind: "redirect", location: `${SIDECAR_PATH_PREFIX}${name}/${sidecarQuery}` };
    }
    return { kind: "sidecar", name, path: (sidecar[2] || "/") + sidecarQuery, prefix: `${SIDECAR_PATH_PREFIX}${name}` };
  }

  const prefix = detectBasePath(pathname);
  if (prefix) {
    const id = projectIdFromBasePath(prefix) ?? "";
    const project = hub.getProject(id);
    if (!project) {
      return { kind: "json", status: 404, body: { error: `No project registered as "${id}"`, projects: projectIds(hub) } };
    }
    if (project.port === null) return { kind: "json", status: 503, body: noRunningServer(project) };
    return { kind: "proxy", project, path: stripBasePath(prefix, pathname) + query, prefix };
  }

  // The hub session, above every project like the chooser: forwarded to
  // whichever project server hosts it, picked when the request is handled.
  // An upgrade's ticket was spent by upgradeRefusal; the host gets the token.
  const hubSession = hubSessionUpstreamPath(pathname);
  if (hubSession !== null) {
    return { kind: "hub-session", path: splitQueryParam(hubSession + withoutTokenParam(query), TICKET_QUERY_PARAM).url };
  }

  // The chooser's fixed address, checked before the project rules so it
  // answers the same way at every project count. `/` cannot serve this
  // purpose: with one project registered it is that project's dashboard, so
  // the page has no stable address to link back to. Checked after the prefix
  // block above, so `/p/<id>/hub` remains that project's own path.
  if (isHubChooserPath(pathname)) {
    // Nothing to upgrade on a page the hub renders itself. Falling through
    // would hand the socket to the sole project, which never served it.
    if (upgrade) return { kind: "json", status: 404, body: { error: `No WebSocket endpoint at ${HUB_PATH}` } };
    return { kind: "home" };
  }

  const projects = hub.listProjects();
  if (projects.length === 1) {
    const project = projects[0];
    if (project.port === null) return { kind: "json", status: 503, body: noRunningServer(project) };
    return { kind: "proxy", project, path: url, prefix: "" };
  }

  if (pathname === "/" && !upgrade) {
    return { kind: "home" };
  }
  if (projects.length === 0) {
    return { kind: "json", status: 404, body: { error: "No project is registered with the hub", projects: [] } };
  }
  return {
    kind: "json",
    status: 409,
    body: {
      error: "Several projects are registered; address one as /p/<id>/…",
      projects: projects.map((p) => p.id),
    },
  };
}

/**
 * `query` (empty or starting with `?`) without `ndx_token`. A safe-method
 * navigation carrying it is redirected before routing, but a POST or a
 * WebSocket upgrade is not, and a sidecar must never see the credential.
 * Returned unchanged when the parameter is absent.
 */
function withoutTokenParam(query: string): string {
  if (!query) return query;
  const { token, rest } = removeTokenParam(query.slice(1));
  if (token === null) return query;
  return rest ? `?${rest}` : "";
}

function projectIds(hub: HubHost): string[] {
  return hub.listProjects().map((p) => p.id);
}

/**
 * The 503 body for a registered project with no server the hub routes to: none
 * is running, or the one running is withheld until it is replaced. The
 * supervisor's last error says which, and why.
 */
function noRunningServer(project: ProjectView): { error: string; status: ProjectView["status"] } {
  const why = project.status.lastError ? `: ${project.status.lastError}` : "";
  return { error: `Project "${project.id}" has no running server${why}`, status: project.status };
}

/**
 * Realpath a path that may not exist yet: the deepest existing ancestor is
 * resolved and the missing tail re-appended, so `/var/…/repo/new-dir` and
 * `/private/var/…/repo` still compare as the same tree.
 */
function canonical(path: string): string {
  const absolute = resolve(path);
  let probe = absolute;
  const tail: string[] = [];
  for (;;) {
    try {
      return join(realpathSync.native(probe), ...tail);
    } catch {
      const parent = dirname(probe);
      if (parent === probe) return absolute;
      tail.unshift(basename(probe));
      probe = parent;
    }
  }
}

/**
 * The project whose repository root or a registered worktree contains `dir`.
 *
 * `ndx refresh --live-server` runs in some checkout of some repository and
 * knows only its own directory; the hub knows which registered project that
 * directory belongs to. Deepest match wins so a worktree registered inside
 * another project's tree resolves to itself. Pure over the project list.
 */
export function matchProjectByDir(projects: ProjectView[], dir: string): ProjectView | null {
  const target = canonical(dir);
  let best: { project: ProjectView; depth: number } | null = null;
  for (const project of projects) {
    for (const root of [project.repoRoot, ...project.worktrees]) {
      const rootPath = canonical(root);
      if (target === rootPath || target.startsWith(rootPath + sep)) {
        const depth = rootPath.length;
        if (!best || depth > best.depth) best = { project, depth };
      }
    }
  }
  return best?.project ?? null;
}

/**
 * @param destroyOnLimit False keeps the socket open past the limit (the rest of
 *   the body is drained and dropped) so the caller can still answer the client.
 */
function readBody(req: IncomingMessage, limit: number, destroyOnLimit = true): Promise<Buffer> {
  return new Promise((resolvePromise, reject) => {
    const chunks: Buffer[] = [];
    let bytes = 0;
    let over = false;
    req.on("data", (chunk: Buffer) => {
      if (over) return;
      bytes += chunk.length;
      if (bytes > limit) {
        over = true;
        chunks.length = 0;
        reject(new Error(`request body exceeds ${limit} bytes`));
        if (destroyOnLimit) req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolvePromise(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

/**
 * The reload signal when several projects are registered: the caller says
 * which directory it refreshed, and the hub forwards to that project's server
 * with the body it already consumed. Returns false when this request is not
 * such a signal and the general routing should proceed.
 */
async function handleReloadSignal(req: IncomingMessage, res: ServerResponse, hub: HubHost): Promise<boolean> {
  const pathname = (req.url || "/").split("?")[0];
  if (pathname !== RELOAD_PATH || (req.method || "GET") !== "POST") return false;
  const projects = hub.listProjects();
  // Zero or one project: the general rules (404, or the root alias) apply.
  if (projects.length < 2) return false;

  let body: Buffer;
  try {
    body = await readBody(req, MAX_RELOAD_BODY_BYTES);
  } catch (err) {
    writeJson(res, 400, { error: (err as Error).message });
    return true;
  }
  let dir: string | null = null;
  try {
    const parsed = JSON.parse(body.toString("utf-8") || "{}") as { dir?: unknown };
    if (typeof parsed.dir === "string" && parsed.dir) dir = parsed.dir;
  } catch {
    writeJson(res, 400, { error: "reload body is not valid JSON" });
    return true;
  }
  if (!dir) {
    writeJson(res, 409, {
      error: "Several projects are registered; send { dir } so the hub can pick one, or address /p/<id>/api/reload",
      projects: projects.map((p) => p.id),
    });
    return true;
  }
  const project = matchProjectByDir(projects, dir);
  if (!project) {
    writeJson(res, 404, { error: `No registered project contains ${dir}`, projects: projects.map((p) => p.id) });
    return true;
  }
  if (project.port === null) {
    writeJson(res, 503, noRunningServer(project));
    return true;
  }
  proxyHttp(req, res, project.port, RELOAD_PATH, "", body, upstreamAuth(hub));
  return true;
}

/**
 * The Origin to forward to the child on `childPort`: this hub's own origin
 * (loopback on `hubPort`) becomes the child's, anything else passes unchanged
 * so the child can still tell a foreign page from the dashboard.
 */
export function forwardedOrigin(origin: string | undefined, hubPort: number | undefined, childPort: number): string | undefined {
  if (origin === undefined) return undefined;
  return isLoopbackOriginOnPort(origin, hubPort) ? loopbackOrigin(childPort) : origin;
}

function restateOrigin(origin: string | string[] | number | undefined, req: IncomingMessage, port: number): string | undefined {
  return forwardedOrigin(origin === undefined ? undefined : String(origin), req.socket?.localPort, port);
}

/**
 * How a request to an extension sidecar differs from one to a project server:
 * the per-user credential stays at the hub, and the app is told its mount.
 */
export interface SidecarForward {
  /** Per-launch credential, independent of the user token. */
  secret: string;
  /** `/x/<name>/`, sent as `X-Ndx-Base-Path`. */
  basePath: string;
  /** The hub's token; an `Authorization: Bearer` carrying it is dropped. */
  token: string | null;
  /** Browser sessions belong to the hub and must not reach extension code. */
  credentials?: CredentialStore | null;
  /** A frame-keyed request: the response gets {@link FRAME_CSP} and `Referrer-Policy: no-referrer`. */
  frame?: boolean;
}

/**
 * A frame-keyed response's headers. The sidecar's own CSP is kept beside the
 * sandbox one — the browser enforces both, so it can only narrow — and its
 * Referrer-Policy is replaced.
 */
function withFrameHeaders(headers: IncomingHttpHeaders, opaqueOrigin: boolean): OutgoingHttpHeaders {
  const own = headers["content-security-policy"];
  // A comma separates policies in one header value (CSP3, serialized-policy-list).
  const policies = own ? `${FRAME_CSP}, ${own}` : FRAME_CSP;
  const out: OutgoingHttpHeaders = { ...headers, "content-security-policy": policies, "referrer-policy": "no-referrer" };
  if (!opaqueOrigin) return out;
  // The hub owns CORS for a page with an opaque origin (guardFrameKeyRequest):
  // the sidecar's own allow-origin and credentials headers are replaced.
  const vary = headers.vary;
  out["access-control-allow-origin"] = "null";
  // `Vary: *` already covers Origin, and narrowing it would let a cache reuse
  // an answer the sidecar declared unreusable.
  out.vary = vary === "*" ? "*" : vary ? `${vary}, Origin` : "Origin";
  delete out["access-control-allow-credentials"];
  return out;
}

/**
 * The value a sidecar receives for one request header, or null to drop it.
 * Removes every place the per-user token rides (auth.ts): `X-Ndx-Token`, the
 * `ndx_token` cookie (other cookies kept), and a bearer header carrying it — a
 * bearer for the extension's own scheme passes through.
 */
export function sidecarHeaderValue(lowerName: string, value: string, forward: SidecarForward): string | null {
  if (lowerName === "x-ndx-sidecar-secret" || lowerName === AUTH_HEADER_NAME || lowerName === SIDECAR_BASE_PATH_HEADER) return null;
  if (lowerName === "cookie") {
    const kept = value
      .split(";")
      .map((part) => part.trim())
      .filter((part) => part && !["ndx_session", "ndx_token"].includes(part.split("=", 1)[0].trim()));
    return kept.length > 0 ? kept.join("; ") : null;
  }
  if (lowerName === "authorization") {
    const bearer = /^Bearer\s+(\S+)\s*$/i.exec(value);
    if (bearer && ((forward.token !== null && tokensEqual(bearer[1], forward.token)) || forward.credentials?.isSession(bearer[1]))) return null;
  }
  return value;
}

/**
 * Stream one HTTP request to a project server and its response back.
 *
 * @param body When the hub already consumed the request body (to route on it),
 *   it is sent upstream in place of piping the request.
 * @param sidecar Set when the upstream is an extension sidecar.
 * @param onUpstreamError Called when the upstream cannot be reached.
 * @param onUpstreamHeaders Called with the upstream's status line and headers
 *   before anything is written to the client. Returning true takes the answer
 *   over: the upstream's response is discarded and nothing is sent to `res`.
 * @returns The upstream request; it emits `close` once the exchange with the
 *   upstream is over, however it ended.
 */
export function proxyHttp(
  req: IncomingMessage,
  res: ServerResponse,
  port: number,
  path: string,
  prefix: string,
  body?: Buffer,
  extraHeaders: OutgoingHttpHeaders = {},
  sidecar?: SidecarForward,
  onUpstreamError?: () => void,
  onUpstreamHeaders?: (status: number, headers: IncomingHttpHeaders) => boolean | void,
): ClientRequest {
  const headers: OutgoingHttpHeaders = { ...req.headers, host: `${UPSTREAM_HOST}:${port}` };
  // Only the hub states its admission state; a client's copy never reaches the child.
  delete headers[HUB_ADMISSION_HEADER];
  if (!sidecar) {
    // The hub judged the client's credential already. A browser session is the
    // hub's, and means nothing to the child, so it never travels; an
    // authenticated request goes on with the per-user token instead (passed in
    // `extraHeaders` by the caller, see upstreamAuth), a public one with none.
    delete headers.authorization;
    delete headers["x-ndx-token"];
  } else {
    for (const [name, value] of Object.entries(headers)) {
      if (typeof value !== "string") continue;
      const kept = sidecarHeaderValue(name, value, sidecar);
      if (kept === null) delete headers[name];
      else headers[name] = kept;
    }
    headers[SIDECAR_BASE_PATH_HEADER] = sidecar.basePath;
    headers["x-ndx-sidecar-secret"] = sidecar.secret;
  }
  Object.assign(headers, extraHeaders);
  if (prefix) headers[FORWARDED_PREFIX_HEADER] = prefix;
  // The browser's Origin names the HUB's port, and the child compares Origin
  // against its own ephemeral one — so a verbatim forward made the child read
  // every dashboard mutation as cross-origin and answer 403. A trusted origin
  // (this hub's own) is restated as the child's, which is what it is once the
  // proxy hop is accounted for. Any other origin is forwarded unchanged: the
  // hub's gate lets a foreign origin through on safe methods, and a child
  // route that judges its own GETs must still see it. Absent stays absent: a
  // CLI request must not acquire one here.
  headers.origin = restateOrigin(headers.origin, req, port);
  if (headers.origin === undefined) delete headers.origin;
  if (body) {
    headers["content-length"] = String(body.length);
    delete headers["transfer-encoding"];
  }

  const upstream = httpRequest(
    { host: UPSTREAM_HOST, port, method: req.method, path, headers },
    (upstreamRes) => {
      if (onUpstreamHeaders?.(upstreamRes.statusCode ?? 502, upstreamRes.headers) === true) {
        upstreamRes.resume();
        return;
      }
      const outHeaders = sidecar?.frame ? withFrameHeaders(upstreamRes.headers, req.headers.origin === "null") : { ...upstreamRes.headers };
      // A redirect the project server issues is root-relative from its point
      // of view; the client is under the prefix. A sidecar's may already be
      // under it, built from X-Ndx-Base-Path as the extension docs advise.
      const location = outHeaders.location;
      const underMount = typeof location === "string" && location.startsWith(prefix) && (location.length === prefix.length || "/?#".includes(location[prefix.length]));
      if (prefix && typeof location === "string" && location.startsWith("/") && !location.startsWith("//") && !(sidecar && underMount)) {
        outHeaders.location = `${prefix}${location}`;
      }
      res.writeHead(upstreamRes.statusCode ?? 502, outHeaders);
      upstreamRes.pipe(res);
    },
  );

  upstream.on("error", (err) => {
    onUpstreamError?.();
    if (!res.headersSent) {
      writeJson(res, 502, { error: `Project server unreachable: ${err.message}` });
    } else {
      res.destroy();
    }
  });
  req.on("aborted", () => upstream.destroy());
  if (body) upstream.end(body);
  else req.pipe(upstream);
  return upstream;
}

/**
 * Lets the caller judge the upstream's answer to an upgrade before the client
 * sees any of it. When `refuses` says yes, the upstream is dropped, the client's
 * socket is left untouched, and `onRefused` runs.
 */
export interface UpgradeGate {
  refuses(status: number, headers: IncomingHttpHeaders): boolean;
  onRefused(): void;
}

/** Forward a WebSocket upgrade: replay the request head upstream, then pipe both sockets. */
export function proxyUpgrade(
  req: IncomingMessage,
  socket: Duplex,
  head: Buffer,
  port: number,
  path: string,
  prefix: string,
  credential: string | SidecarForward | null = null,
  onUpstreamError?: () => void,
  gate?: UpgradeGate,
): void {
  const sidecar = credential && typeof credential === "object" ? credential : undefined;
  const upstreamToken = typeof credential === "string" ? credential : null;
  const upstream = connect(port, UPSTREAM_HOST);

  const fail = (): void => {
    onUpstreamError?.();
    if (socket.writable) {
      socket.write(bareResponse("502 Bad Gateway"));
    }
    socket.destroy();
    upstream.destroy();
  };

  upstream.once("connect", () => {
    const lines = [`${req.method ?? "GET"} ${path} HTTP/${req.httpVersion || "1.1"}`];
    const raw = req.rawHeaders;
    for (let i = 0; i + 1 < raw.length; i += 2) {
      const name = raw[i];
      const value = raw[i + 1];
      const lower = name.toLowerCase();
      if (lower === "host") {
        lines.push(`Host: ${UPSTREAM_HOST}:${port}`);
      } else if (!sidecar && (lower === "authorization" || lower === "x-ndx-token")) {
        // Judged by the hub already (upgradeRefusal); restated below.
        continue;
      } else if (lower === "origin") {
        // Same rule as proxyHttp: a trusted origin is restated as the child's
        // own, an untrusted one is forwarded as it came.
        lines.push(`Origin: ${restateOrigin(value, req, port) ?? value}`);
      } else {
        const kept = sidecar ? sidecarHeaderValue(lower, value, sidecar) : value;
        if (kept !== null) lines.push(`${name}: ${kept}`);
      }
    }
    if (prefix) lines.push(`X-Forwarded-Prefix: ${prefix}`);
    if (upstreamToken) lines.push(`X-Ndx-Token: ${upstreamToken}`);
    if (sidecar) {
      lines.push(`X-Ndx-Base-Path: ${sidecar.basePath}`);
      if (sidecar.secret) lines.push(`X-Ndx-Sidecar-Secret: ${sidecar.secret}`);
    }
    upstream.write(`${lines.join("\r\n")}\r\n\r\n`);
    if (head.length > 0) upstream.write(head);
    if (!gate) {
      upstream.pipe(socket);
      socket.pipe(upstream);
      return;
    }
    // Hold the upstream's answer until its head is complete: a refusal is
    // swallowed, anything else is released to the client and piped from then on.
    let buffered = Buffer.alloc(0);
    const onData = (chunk: Buffer): void => {
      buffered = Buffer.concat([buffered, chunk]);
      const end = buffered.indexOf("\r\n\r\n");
      if (end === -1 && buffered.length < MAX_UPGRADE_HEAD_BYTES) return;
      upstream.off("data", onData);
      upstream.pause();
      const { status, headers } = end === -1 ? { status: 0, headers: {} } : parseResponseHead(buffered.subarray(0, end).toString("latin1"));
      if (gate.refuses(status, headers)) {
        refused = true;
        upstream.destroy();
        gate.onRefused();
        return;
      }
      socket.write(buffered);
      upstream.pipe(socket);
      socket.pipe(upstream);
    };
    upstream.on("data", onData);
  });

  let refused = false;
  upstream.once("error", () => {
    if (!refused) fail();
  });
  socket.once("error", () => upstream.destroy());
  socket.once("close", () => upstream.destroy());
  upstream.once("close", () => {
    if (!refused) socket.destroy();
  });
}

/** Longest response head held back while waiting for its blank line. */
const MAX_UPGRADE_HEAD_BYTES = 16 * 1024;

/** The status code and lower-cased headers of a response head (without its closing blank line). */
function parseResponseHead(text: string): { status: number; headers: IncomingHttpHeaders } {
  const [statusLine, ...rest] = text.split("\r\n");
  const headers: IncomingHttpHeaders = {};
  for (const line of rest) {
    const colon = line.indexOf(":");
    if (colon > 0) headers[line.slice(0, colon).trim().toLowerCase()] = line.slice(colon + 1).trim();
  }
  return { status: Number(statusLine.split(" ")[1]) || 0, headers };
}

const NO_HUB_SESSION_HOST = "No registered project server is healthy to host the hub session";

/** The credential an authenticated request carries on to a project server: the per-user token. */
function upstreamAuth(hub: HubHost): OutgoingHttpHeaders {
  return hub.token ? { "x-ndx-token": hub.token } : {};
}

/** The host's path for the drawer page: the one hub-session path a navigation may load without a credential. */
const HUB_DRAWER_UPSTREAM = `${HUB_SIDECAR_API_PREFIX}${HUB_SESSION_ROUTES.drawer}`;

/**
 * Route one `/hub/session/…` request: to the host the picker names, through
 * {@link proxyHubSession} (which moves past a host whose web.sidecar is off),
 * or a refusal when no project can host.
 */
async function routeHubSession(req: IncomingMessage, res: ServerResponse, hub: HubHost, path: string): Promise<void> {
  const host = hub.sessionHosts.pick(hub.listProjects());
  if (!host) {
    if (hub.sessionHosts.sidecarOffEverywhere(hub.listProjects())) {
      writeSidecarOffEverywhere(res);
      return;
    }
    writeJson(res, 503, { error: NO_HUB_SESSION_HOST });
    return;
  }
  await proxyHubSession(req, res, hub, path, host);
}

/**
 * Whether `url` addresses a sidecar under its valid mount key — the
 * credential a browser's subresource requests to that sidecar carry. The gate
 * (request-guard.ts) admits such a request, of any method and on an upgrade,
 * for that sidecar alone.
 */
export function mountKeyAdmits(hub: Pick<HubHost, "sidecars">, url: string): boolean {
  const pathname = url.split("?")[0];
  const sidecar = SIDECAR_PATH.exec(pathname);
  if (!sidecar || sidecar[2] === undefined) return false;
  const keyed = MOUNT_KEY_SEGMENT.exec(sidecar[2]);
  return keyed !== null && hub.sidecars.isMountKey(sidecar[1], keyed[1]);
}

/**
 * The hub's page for a navigation to `/x/<name>/…` that carries no
 * credential: sign in (the session script, from this tab or another signed-in
 * one), ask for the keyed mount, and move there with the rest of the path.
 * A page of the hub's own, so the session script on it hands nothing to the
 * extension; the extension's pages are served without it. No backslash in
 * the script: it is a template literal, which would eat it.
 */
export function sidecarBootstrapPage(name: string): string {
  return injectSessionScript(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>n-dx extension</title></head>
<body><p id="ndx-status" style="font:15px system-ui,sans-serif;margin:2rem">Signing in…</p>
<script>
(function () {
  var auth = window.ndxAuth;
  if (!auth) return;
  var name = ${JSON.stringify(name)};
  function say(text) { var el = document.getElementById("ndx-status"); if (el) el.textContent = text; }
  auth.ready.then(function (state) {
    if (!state.ok) return;
    return fetch("/api/hub/mounts/" + encodeURIComponent(name), { method: "POST", cache: "no-store" })
      .then(function (res) {
        if (!res.ok) { say("This extension cannot be opened (HTTP " + res.status + ")."); return null; }
        return res.json();
      })
      .then(function (body) {
        if (!body || typeof body.path !== "string") return;
        var prefix = "/x/" + name + "/";
        var rest = location.pathname.indexOf(prefix) === 0 ? location.pathname.slice(prefix.length) : "";
        if (rest.charAt(0) === "~") { var cut = rest.indexOf("/"); rest = cut === -1 ? "" : rest.slice(cut + 1); }
        location.replace(body.path + rest + location.search + location.hash);
      });
  });
})();
</script></body></html>`);
}

function refusePublic(req: IncomingMessage, res: ServerResponse): void {
  const html = wantsHtml(req.headers);
  res.writeHead(401, {
    "Content-Type": html ? "text/html; charset=utf-8" : "application/json",
    "Cache-Control": "no-store",
    "WWW-Authenticate": BEARER_CHALLENGE,
  });
  res.end(html ? authRequiredPage() : JSON.stringify(authRequiredBody()));
}

/**
 * A request the gate passed without a credential (a GET or HEAD). The hub's
 * own API, and any answer that names projects, needs a credential; the home
 * page is sent as a shell whose script signs in and then loads the cards, and
 * its drawer frame's page is fetched from the hub session's host; a
 * project path is proxied with no credential at all, so the project server
 * answers it with its own public shell or a 401.
 */
export async function handlePublicHubRequest(req: IncomingMessage, res: ServerResponse, hub: HubHost): Promise<void> {
  const path = hubRoutePath(req.url || "/");
  if (path === "/api/hub" || path.startsWith("/api/hub/")) {
    refusePublic(req, res);
    return;
  }
  const decision = decideProxy(hub, req.url || "/");
  if (decision.kind === "proxy") {
    proxyHttp(req, res, decision.project.port!, decision.path, decision.prefix);
    return;
  }
  // A page navigation to an extension: the hub's sign-in page, which moves
  // on to the keyed mount. Anything else under `/x/` needs a credential.
  const sidecarName = SIDECAR_PATH.exec(path)?.[1];
  if (
    sidecarName !== undefined
    && SidecarManager.isName(sidecarName)
    && (decision.kind === "sidecar" || decision.kind === "redirect")
    && wantsHtml(req.headers)
  ) {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
    res.end(req.method === "HEAD" ? undefined : sidecarBootstrapPage(sidecarName));
    return;
  }
  // The hub home's drawer frame: a navigation carries no credential, and the
  // page holds only its static paths config; its session script signs it in
  // from the tab before it reads anything. The query is dropped, so only that
  // one page is reachable this way.
  if (
    decision.kind === "hub-session"
    && decision.path.split("?")[0] === HUB_DRAWER_UPSTREAM
    && req.method === "GET"
    && wantsHtml(req.headers)
  ) {
    await routeHubSession(req, res, hub, HUB_DRAWER_UPSTREAM);
    return;
  }
  if (decision.kind === "home") {
    writeHtml(res, 200, renderHomePage({ projects: [], generatedAt: new Date().toISOString() }, "", [], { deferred: true }));
    return;
  }
  refusePublic(req, res);
}

function writeJson(res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.writeHead(status, { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(text) });
  res.end(text);
}

/** A page the hub renders itself; revalidated on every load, since its cards are live. */
function writeHtml(res: ServerResponse, status: number, html: string): void {
  res.writeHead(status, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache" });
  res.end(html);
}

type SessionHost = NonNullable<ReturnType<HubHost["sessionHosts"]["pick"]>>;

function isSidecarRefusal(status: number, headers: IncomingHttpHeaders): boolean {
  return status === 403 && headers[FEATURE_DISABLED_HEADER] === HUB_SESSION_FEATURE;
}

function writeSidecarOffEverywhere(res: ServerResponse): void {
  writeJson(res, 403, {
    error: `The feature "${HUB_SESSION_FEATURE}" is turned off in every healthy project, so the hub session has no host.`,
    feature: HUB_SESSION_FEATURE,
    kind: "feature_disabled",
    suggestion: `Enable ${HUB_SESSION_FEATURE} in one project's feature flags, or set features.${HUB_SESSION_FEATURE} to true in its .n-dx.json.`,
  });
}

/**
 * Forward a hub session request. The body is buffered (up to
 * {@link MAX_HUB_SESSION_BODY_BYTES}) so a host refusing for web.sidecar can be
 * passed over and the same request replayed on the next healthy one: the client
 * sees only the answer of the host that served it, or the 403 when none is left.
 */
async function proxyHubSession(req: IncomingMessage, res: ServerResponse, hub: HubHost, path: string, first: SessionHost): Promise<void> {
  const tooLarge = { error: `Hub session request bodies are limited to ${MAX_HUB_SESSION_BODY_BYTES} bytes` };
  if (Number(req.headers["content-length"]) > MAX_HUB_SESSION_BODY_BYTES) {
    req.resume();
    writeJson(res, 413, tooLarge);
    return;
  }
  let body: Buffer;
  try {
    body = await readBody(req, MAX_HUB_SESSION_BODY_BYTES, false);
  } catch {
    // A chunked body that outgrew the limit; the rest is drained and dropped.
    writeJson(res, 413, tooLarge);
    return;
  }
  // Each refusal marks one project, so the loop ends after at most one pass per project.
  let host: SessionHost | null = first;
  while (host) {
    const target: SessionHost = host;
    const refused = await new Promise<boolean>((settle) => {
      proxyHttp(
        req, res, target.port, path, "", body, upstreamAuth(hub), undefined,
        () => {
          hub.sessionHosts.markUnreachable(target.project);
          settle(false);
        },
        (status, headers) => {
          const refusal = isSidecarRefusal(status, headers);
          if (refusal) hub.sessionHosts.markSidecarOff(target.project);
          settle(refusal);
          return refusal;
        },
      );
    });
    if (!refused) return;
    host = hub.sessionHosts.pick(hub.listProjects());
  }
  writeSidecarOffEverywhere(res);
}

/** Forward a hub session WebSocket upgrade, retrying on the next healthy host while one refuses for web.sidecar. */
async function upgradeHubSession(req: IncomingMessage, socket: Duplex, head: Buffer, hub: HubHost, path: string): Promise<void> {
  let host = hub.sessionHosts.pick(hub.listProjects());
  while (host) {
    const target: SessionHost = host;
    const refused = await new Promise<boolean>((settle) => {
      proxyUpgrade(req, socket, head, target.port, path, "", hub.token, () => hub.sessionHosts.markUnreachable(target.project), {
        refuses: isSidecarRefusal,
        onRefused: () => {
          hub.sessionHosts.markSidecarOff(target.project);
          settle(true);
        },
      });
      // Settled false once the upgrade went through (or failed): the socket is the upstream's from here.
      socket.once("close", () => settle(false));
    });
    if (!refused) return;
    host = hub.sessionHosts.pick(hub.listProjects());
  }
  if (hub.sessionHosts.sidecarOffEverywhere(hub.listProjects())) {
    socket.end(bareResponse("403 Forbidden"));
  } else {
    socket.end(bareResponse("503 Service Unavailable"));
  }
}

function isReadMethod(req: IncomingMessage): boolean {
  const method = req.method || "GET";
  return method === "GET" || method === "HEAD" || method === "OPTIONS";
}

/**
 * After the hand-over for an update (`Hub.handOver`) the hub forwards nothing
 * that could start work — no execute, command or MCP request, nothing to the
 * hub-scope Sidecar — until it exits, or the hold that sealed it ends. Reads
 * still pass, so open tabs keep rendering until the hub goes.
 */
function refuseWhileSealed(req: IncomingMessage, res: ServerResponse, hub: HubHost): boolean {
  if (isReadMethod(req) || !hub.admission.sealed) return false;
  writeJson(res, 503, { error: "n-dx is about to restart for an update; nothing new starts until it is back.", held: true });
  return true;
}

/**
 * Project-server routes only the hub calls, on loopback with the per-user
 * token: taking and restoring held runs, exporting and restoring paused
 * epic-by-epic runs. The proxy replaces a browser's credential with that
 * same token, so the server cannot tell the two apart; they are refused here
 * instead, whatever the caller presented.
 */
const HUB_ONLY_SERVER_PATH = /^\/api\/(hench\/execute\/held|rex\/execute\/handover)(\/|$)/;

function refuseHubOnlyPath(res: ServerResponse, path: string): boolean {
  if (!HUB_ONLY_SERVER_PATH.test(stripWorkspaceSlot(path.split("?")[0]).url)) return false;
  writeJson(res, 403, { error: "Only the hub calls this route" });
  return true;
}

/** Handle any request that is not `/api/hub/*`. Always responds. */
export async function handleProxyRequest(req: IncomingMessage, res: ServerResponse, hub: HubHost): Promise<void> {
  if (await handleReloadSignal(req, res, hub)) return;
  const decision = decideProxy(hub, req.url || "/");
  // Every keyed answer — redirect, refusal or the sidecar's own — is sandboxed.
  if (parseKeyedPath((req.url || "/").split("?")[0])) setFrameResponseHeaders(res);
  if ((decision.kind === "proxy" || decision.kind === "hub-session") && refuseWhileSealed(req, res, hub)) return;
  if (decision.kind === "proxy" && refuseHubOnlyPath(res, decision.path)) return;
  // A write in flight — a run start, or a Sidecar turn — keeps the hub from reading quiet.
  if ((decision.kind === "proxy" || decision.kind === "hub-session") && !isReadMethod(req)) res.once("close", hub.beginForward());
  switch (decision.kind) {
    case "sidecar": {
      // A cold start can take seconds; a client gone by its end is neither
      // counted (the count would never fall, and the sidecar never idle out)
      // nor forwarded. upgradeSidecar's `gone` is the same guard.
      let gone = false;
      res.once("close", () => { gone = true; });
      const started = await hub.sidecars.ensure(decision.name);
      if (gone) return;
      if (!started.ok) {
        revokeOnRefusal(hub, decision.name, started);
        writeJson(res, started.status, sidecarRefusalBody(started));
        return;
      }
      // The key was live at the boundary; a disable during the start dropped it.
      if (decision.frameKey !== undefined && !hub.frameKeys.isLive(decision.name, decision.frameKey)) {
        writeJson(res, 401, { error: "The frame key is no longer valid" });
        return;
      }
      res.once("close", hub.sidecars.beginRequest(decision.name));
      proxyHttp(req, res, started.port, decision.path, decision.prefix, undefined, {}, sidecarForward(hub, decision));
      return;
    }
    case "hub-session":
      await routeHubSession(req, res, hub, decision.path);
      return;
    case "redirect":
      res.writeHead(308, { Location: decision.location, "Content-Length": 0 });
      res.end();
      return;
    case "proxy":
      if (await handleExecuteAdmission(req, res, hub, decision)) return;
      proxyHttp(req, res, decision.project.port!, decision.path, decision.prefix, undefined, { ...upstreamAuth(hub), ...(await admissionHeadersFor(req, hub, decision)) });
      return;
    case "html":
      writeHtml(res, decision.status, decision.html);
      return;
    case "json":
      writeJson(res, decision.status, decision.body);
      return;
    case "home": {
      const projects = hub.listProjects();
      // The token goes on the hub's own probes of each child, exactly as
      // `/api/hub/overview` does it: a child started with `--token-file`
      // answers 401 without it, and every card would render "unreachable"
      // until the page's first client-side refresh corrected itself.
      const [overview, extensions, hubSession] = await Promise.all([
        buildHubOverview(projects, (port) => fetchChildSnapshot(port, 2_000, hub.token)),
        homeExtensionViews(hub),
        // The Hub session toggle shows only when the host the session would go to can run the hub lens.
        probeHubLens(hub.sessionHosts, projects, { token: hub.token }),
      ]);
      // Where the "New project" form offers to create: wherever most of the
      // registered projects already live, else the user's home.
      const html = renderHomePage(overview, suggestedParentDir(projects), extensions, {
        hubSession,
        hubSpend: readHubUsageTotals(hub.hubHome),
      });
      writeHtml(res, 200, html);
      return;
    }
  }
}

/**
 * The extensions for the home page's row: what `GET /api/hub/extensions`
 * answers. A hub that cannot list them (no `--ndx-cli`, a failing or slow CLI)
 * renders the page without the row — the projects are what the page is for.
 */
async function homeExtensionViews(hub: HubHost): Promise<ExtensionView[]> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), HOME_EXTENSIONS_WAIT_MS); });
  try {
    const listed = await Promise.race([hub.listExtensions(), timeout]);
    if (!listed?.ok) return [];
    return buildExtensionsAnswer(listed, hub.sidecars.list()).extensions;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The admission header for a `GET /api/live`, the desktop app's state or a prep read,
 * measured now; none for anything else. Measured rather than read from the gate's last decision, which may be
 * minutes old on an idle machine — the same reason `GET /api/hub/queue` does.
 *
 * The queue rides along narrowed to the project being proxied, the same
 * narrowing `GET /api/hub/queue` applies under `/p/<id>/`: a project's Live
 * view can neither act on nor identify another project's queued task. The
 * counts beside it stay machine-wide, so a project waiting behind another
 * project's run still sees why.
 */
async function admissionHeadersFor(
  req: IncomingMessage,
  hub: HubHost,
  decision: Extract<ProxyDecision, { kind: "proxy" }>,
): Promise<OutgoingHttpHeaders> {
  if ((req.method || "GET") !== "GET") return {};
  const path = stripWorkspaceSlot(decision.path.split("?")[0]).url;
  if (path !== LIVE_PATH && path !== APP_STATE_PATH && !PREP_PATH.test(path)) return {};
  await hub.admission.measure();
  const snapshot = hub.admission.snapshot();
  const projectId = decision.project.id;
  return {
    [HUB_ADMISSION_HEADER]: formatHubAdmissionHeader({
      running: snapshot.running,
      maxSessions: snapshot.limits.maxSessions,
      queued: snapshot.entries.length,
      // The header keeps only each entry's identifying fields (formatHubAdmissionHeader),
      // so the run options a queued entry replays never ride along.
      queue: snapshot.entries.map((entry, i) => ({ ...entry, position: i + 1 })).filter((entry) => entry.projectId === projectId),
      availableBytes: snapshot.availableBytes,
      pressure: snapshot.pressure,
      memoryPaused: snapshot.memoryPaused,
      held: snapshot.held,
    }),
  };
}

/** What the gate reads off an execute body. */
interface ExecuteRequest {
  taskId: string | null;
  /** Absent when the request carried none. */
  options?: RunOptions;
  /** Absent for `single`. */
  mode?: RunMode;
  iterations?: number;
  saveRun?: Record<string, unknown>;
  /** The queue's Run button (`--queue-only`); absent when false. */
  queueOnly?: true;
  /** False when an option, the run mode, `saveRun` or `queueOnly` is one the project server would refuse. */
  valid: boolean;
}

/** Read an execute body's task, run options, mode and settings to save. A body that is not JSON names no task. */
function parseExecuteBody(body: Buffer): ExecuteRequest {
  const request: ExecuteRequest = { taskId: null, valid: true };
  try {
    const parsed = JSON.parse(body.toString("utf-8") || "{}") as {
      taskId?: unknown;
      options?: unknown;
      mode?: unknown;
      iterations?: unknown;
      saveRun?: unknown;
      queueOnly?: unknown;
    };
    if (typeof parsed.taskId === "string" && parsed.taskId) request.taskId = parsed.taskId;
    const checked = checkRunOptions(parsed.options);
    if (checked.ok) {
      if (Object.keys(checked.options).length > 0) request.options = checked.options;
    } else {
      request.valid = false;
    }
    // The same validator the execute route and `execute/check` use, so a mode
    // this forwards is a mode they accept. Judging it here by hand is what let
    // `{ mode: "looop" }` be queued as a single-task run on a busy machine and
    // 400'd on an idle one.
    const checkedMode = checkRunMode(parsed);
    if (checkedMode.ok) {
      if (checkedMode.mode !== "single") request.mode = checkedMode.mode;
      request.iterations = checkedMode.iterations;
    } else {
      // Forwarded, not queued — see handleExecuteAdmission.
      request.valid = false;
    }
    // Settings to save when the run starts. Only the shape is judged here; the
    // project server checks the block (and its version) in `execute/check`
    // before this queues it, and saves it only when the replay starts the run.
    if (parsed.saveRun !== undefined) {
      if (isRecord(parsed.saveRun)) {
        request.saveRun = parsed.saveRun;
      } else {
        request.valid = false;
      }
    }
    // A queued queue run must stay confined to the queue when its turn comes.
    if (parsed.queueOnly === true) request.queueOnly = true;
    else if (parsed.queueOnly !== undefined && typeof parsed.queueOnly !== "boolean") request.valid = false;
  } catch {
    // not JSON — forward and let the server say so
  }
  return request;
}

/** An execute body without `resume`; one that is not a JSON object, or has none, as it came. */
export function withoutResume(body: Buffer): Buffer {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body.toString("utf-8"));
  } catch {
    return body;
  }
  if (!isRecord(parsed) || !Object.hasOwn(parsed, "resume")) return body;
  const rest: Record<string, unknown> = { ...parsed };
  delete rest.resume;
  return Buffer.from(JSON.stringify(rest), "utf-8");
}

/**
 * True when this is an execute request the gate has already answered.
 *
 * The body has to be read here to learn the task id, so it is handed to
 * {@link proxyHttp} rather than streamed — the same thing
 * {@link handleReloadSignal} does one call earlier, for the same reason.
 *
 * Anything unexpected (an unreadable body, no task id) is forwarded
 * untouched: the project server owns the request's validity, and a gate that
 * starts rejecting malformed requests is a second place for that answer to
 * come from.
 */
async function handleExecuteAdmission(
  req: IncomingMessage,
  res: ServerResponse,
  hub: HubHost,
  decision: Extract<ProxyDecision, { kind: "proxy" }>,
): Promise<boolean> {
  if ((req.method || "GET") !== "POST") return false;
  // decision.path is already stripped of the project prefix; the workspace
  // slot may still be on it, and it names the worktree the run executes in.
  const slot = stripWorkspaceSlot(decision.path.split("?")[0]);
  if (slot.url !== EXECUTE_PATH) return false;

  let body: Buffer;
  try {
    body = await readBody(req, MAX_EXECUTE_BODY_BYTES);
  } catch {
    return false; // let the project server answer for its own request
  }

  // Only the hub's own replay of a run paused for an update resumes it, and that
  // goes to the server directly: a client's `resume` would skip the task checks.
  body = withoutResume(body);
  const { taskId, options, mode, iterations, saveRun, queueOnly, valid } = parseExecuteBody(body);
  // A rejected option or run mode is forwarded too: queuing it would turn the
  // server's 400 into a run silently dropped minutes later, when its turn came
  // — or, worse for a mode, into a run that starts and does less than it said.
  if (!taskId || !valid) {
    proxyHttp(req, res, decision.project.port!, decision.path, decision.prefix, body, upstreamAuth(hub));
    return true;
  }

  const header = req.headers["x-ndx-workspace"];
  const fromHeader = Array.isArray(header) ? header[0] : header;
  const workspace = fromHeader || slot.key || null;

  const result = await hub.admission.admit({
    projectId: decision.project.id,
    workspace,
    taskId,
    ...replayedRunFields({ options, mode, iterations, saveRun, queueOnly }),
  });
  if (result.admitted) {
    // Counted as a start until the server has answered: before that it may
    // not have registered the run, and live-work must not read quiet.
    const upstream = proxyHttp(req, res, decision.project.port!, decision.path, decision.prefix, body, upstreamAuth(hub));
    if (result.settle) upstream.once("close", result.settle);
    return true;
  }
  // The server would refuse it when its turn came: say so now, in its words.
  if (result.refused) {
    writeJson(res, result.refused.status, result.refused.body);
    return true;
  }

  const snapshot = hub.admission.snapshot();
  writeJson(res, 202, {
    queued: true,
    position: result.position,
    reason: result.reason,
    taskId,
    projectId: decision.project.id,
    workspace,
    ...(options ? { options } : {}),
    ...(mode ? { mode } : {}),
    ...(iterations !== undefined ? { iterations } : {}),
    queueLength: snapshot.entries.length,
    running: snapshot.running,
    limits: snapshot.limits,
    memoryPaused: snapshot.memoryPaused,
  });
  return true;
}

function sidecarForward(hub: HubHost, decision: Extract<ProxyDecision, { kind: "sidecar" }>): SidecarForward {
  // A drawer tab's page keeps its frame-keyed mount, so the links it builds
  // stay under that key; it is never told the hub-lifetime mount key. Any
  // other request gets the keyed mount whenever there is one, whichever
  // address it used: links the app builds from it must work in a browser,
  // which has nothing else to authenticate a stylesheet or an image with.
  const framed = decision.frameKey !== undefined;
  return {
    basePath: framed ? `${decision.prefix}/` : hub.sidecars.mountBase(decision.name),
    token: hub.token,
    credentials: hub.credentials,
    secret: hub.sidecars.secret(decision.name) ?? "",
    ...(framed ? { frame: true } : {}),
  };
}

/**
 * n-dx refusing the plan (`none`, `refused`: removed, disabled, unapproved)
 * means nothing may be mounted at the name, so its frame keys go too —
 * which is how a revoked approval reaches a key no management command named.
 */
function revokeOnRefusal(hub: HubHost, name: string, result: Extract<EnsureResult, { ok: false }>): void {
  if (result.reason === "none" || result.reason === "refused") hub.frameKeys.revoke(name);
}

/** The JSON a refused `/x/<name>/` answers with: the message, core's reason, and the log file when there is one. */
function sidecarRefusalBody(result: Extract<EnsureResult, { ok: false }>): Record<string, unknown> {
  return {
    error: result.error,
    ...(result.reason !== undefined ? { reason: result.reason } : {}),
    ...(result.logFile ? { log: result.logFile } : {}),
    ...(result.retryAfterSeconds !== undefined ? { retryAfterSeconds: result.retryAfterSeconds } : {}),
  };
}

/** A sidecar upgrade: start it if needed, then pipe — counting the socket, which keeps the sidecar from idling out. */
async function upgradeSidecar(
  req: IncomingMessage,
  socket: Duplex,
  head: Buffer,
  hub: HubHost,
  decision: Extract<ProxyDecision, { kind: "sidecar" }>,
): Promise<void> {
  // After 'upgrade' Node detaches the parser's end handler and the socket
  // allows half-open, so a client that leaves during a cold start leaves it
  // ended, not destroyed: watch for the end as well.
  let gone = false;
  const leave = (): void => { gone = true; };
  socket.once("end", leave);
  socket.once("close", leave);
  const started = await hub.sidecars.ensure(decision.name);
  socket.off("end", leave);
  socket.off("close", leave);
  if (gone || socket.destroyed || socket.readableEnded) {
    socket.destroy();
    return;
  }
  if (!started.ok) {
    revokeOnRefusal(hub, decision.name, started);
    const reason = started.status === 404 ? "Not Found" : "Service Unavailable";
    socket.end(bareResponse(`${started.status} ${reason}`));
    return;
  }
  if (decision.frameKey !== undefined && !hub.frameKeys.isLive(decision.name, decision.frameKey)) {
    socket.end(bareResponse("401 Unauthorized"));
    return;
  }
  socket.once("close", hub.sidecars.openSocket(decision.name));
  proxyUpgrade(req, socket, head, started.port, decision.path, decision.prefix, sidecarForward(hub, decision));
}

/** Handle a WebSocket upgrade on the hub socket. */
export function handleProxyUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer, hub: HubHost): void {
  const decision = decideProxy(hub, req.url || "/", true);
  if (decision.kind === "sidecar") {
    void upgradeSidecar(req, socket, head, hub, decision).catch(() => socket.destroy());
    return;
  }
  if (decision.kind === "proxy") {
    // The ticket was spent by upgradeRefusal; the child gets the token instead.
    const path = splitQueryParam(decision.path, TICKET_QUERY_PARAM).url;
    proxyUpgrade(req, socket, head, decision.project.port!, path, decision.prefix, hub.token);
    return;
  }
  if (decision.kind === "hub-session") {
    // A new Sidecar socket could start a turn the hand-over did not count.
    if (hub.admission.sealed) {
      socket.end(bareResponse("503 Service Unavailable"));
      return;
    }
    void upgradeHubSession(req, socket, head, hub, decision.path);
    return;
  }
  const status = decision.kind === "json" ? decision.status : 404;
  const reason = status === 409 ? "Conflict" : status === 503 ? "Service Unavailable" : "Not Found";
  socket.end(bareResponse(`${status} ${reason}`));
}
