/**
 * Static asset routes — serves the viewer HTML and image assets.
 */

import type { IncomingMessage, ServerResponse } from "node:http";
import { readFileSync, existsSync, realpathSync } from "node:fs";
import { resolve, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ServerContext } from "./types.js";
import { handleAppPagesRoute } from "./routes-app-pages.js";
import { isKnownViewPath, buildValidViews, resolveViewAliasRoute } from "../shared/view-routing.js";
import { OAUTH_CALLBACK_PATH, injectSessionScript } from "../shared/index.js";

const LIVE_RELOAD_SNIPPET = `<script>
(function(){
  var proto = location.protocol === "https:" ? "wss:" : "ws:";
  var url = proto + "//" + location.host;
  var reconnectDelay = 1000;
  function connect() {
    // The handshake needs a ticket on a token-protected server (see
    // shared/browser-session.ts); without the helper the plain URL is used.
    var withTicket = window.ndxAuth ? window.ndxAuth.socketUrl(url) : Promise.resolve(url);
    withTicket.then(open);
  }
  function open(url) {
    var ws = new WebSocket(url);
    ws.onmessage = function(e) {
      try {
        var msg = JSON.parse(e.data);
        if (msg.type === "viewer:reload") location.reload();
      } catch(err) {}
    };
    ws.onclose = function() {
      setTimeout(connect, reconnectDelay);
    };
  }
  connect();
})();
</script>`;

export interface StaticAssets {
  viewerPath: string;
  viewerDir: string;
  resolvedViewerDir: string;
  resolvedPackageRoot: string;
  getViewerHtml: () => string;
  getLandingHtml: () => string | null;
  /** The drawer-only hub session page, built beside the viewer; null when it is not there. */
  getHubSessionHtml: () => string | null;
  findAssetPath: (filename: string) => string | null;
}

function resolveDirRealpath(dir: string): string {
  try {
    return realpathSync(dir);
  } catch {
    return dir;
  }
}

/** Locate and prepare static assets. Returns null if viewer HTML is not found. */
export function resolveStaticAssets(dev: boolean): StaticAssets | null {
  const thisDir = dirname(fileURLToPath(import.meta.url));

  const viewerCandidates = [
    resolve(thisDir, "../viewer/index.html"),
    resolve(thisDir, "../../src/viewer/index.html"),
  ];

  let viewerPath: string | null = null;
  for (const p of viewerCandidates) {
    if (existsSync(p)) {
      viewerPath = p;
      break;
    }
  }

  if (!viewerPath) return null;

  const viewerDir = dirname(viewerPath);
  const packageRoot = resolve(thisDir, "../..");
  const resolvedViewerDir = resolveDirRealpath(viewerDir);
  const resolvedPackageRoot = resolveDirRealpath(packageRoot);

  // Every document this server sends signs itself in first: the session
  // script goes at the top of <head>, ahead of the bundle (see
  // shared/browser-session.ts).
  let cachedViewerHtml: string | null = dev ? null : injectSessionScript(readFileSync(viewerPath, "utf-8"));

  const vp = viewerPath;
  function getViewerHtml(): string {
    if (dev) {
      let html = readFileSync(vp, "utf-8");
      html = html.replace("</body>", `${LIVE_RELOAD_SNIPPET}</body>`);
      return injectSessionScript(html);
    }
    return cachedViewerHtml!;
  }

  // Resolve landing page HTML (parallel to viewer)
  const landingCandidates = [
    resolve(thisDir, "../landing/index.html"),
    resolve(thisDir, "../../src/landing/index.html"),
  ];
  let landingPath: string | null = null;
  for (const p of landingCandidates) {
    if (existsSync(p)) {
      landingPath = p;
      break;
    }
  }

  let cachedLandingHtml: string | null = landingPath && !dev ? injectSessionScript(readFileSync(landingPath, "utf-8")) : null;

  const lp = landingPath;
  function getLandingHtml(): string | null {
    if (!lp) return null;
    if (dev) {
      let html = readFileSync(lp, "utf-8");
      html = html.replace("</body>", `${LIVE_RELOAD_SNIPPET}</body>`);
      return injectSessionScript(html);
    }
    return cachedLandingHtml;
  }

  // Beside whichever index.html was found: built in dist/viewer/, the unbuilt template in src/viewer/.
  const hubSessionPath = resolve(viewerDir, "hub-session.html");
  let cachedHubSessionHtml: string | null | undefined;
  function getHubSessionHtml(): string | null {
    if (dev || cachedHubSessionHtml === undefined) {
      cachedHubSessionHtml = existsSync(hubSessionPath) ? readFileSync(hubSessionPath, "utf-8") : null;
    }
    return cachedHubSessionHtml;
  }

  function findAssetPath(filename: string): string | null {
    const inViewer = resolve(resolvedViewerDir, filename);
    const inRoot = resolve(resolvedPackageRoot, filename);
    return existsSync(inViewer) ? inViewer : existsSync(inRoot) ? inRoot : null;
  }

  return {
    viewerPath,
    viewerDir,
    resolvedViewerDir,
    resolvedPackageRoot,
    getViewerHtml,
    getLandingHtml,
    getHubSessionHtml,
    findAssetPath,
  };
}

/** Check if the project has been initialized (any tool directory exists). */
export function isProjectInitialized(ctx: ServerContext): boolean {
  return (
    existsSync(join(ctx.svDir, "manifest.json")) ||
    existsSync(join(ctx.rexDir, "prd.json")) ||
    existsSync(join(ctx.rexDir, "prd_tree"))
  );
}

/** Handle static asset requests. Returns true if the request was handled. */
export function handleStaticRoute(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: ServerContext,
  assets: StaticAssets,
): boolean {
  const url = req.url || "/";
  // Every match below is on the pathname: a query string must not turn a
  // known path into a 404. `/?ndx_nonce=…` is the URL `ndx start` prints; the
  // page's session script exchanges the nonce and drops it from the address.
  const [pathOnly, queryString] = url.split("?");

  // The desktop app's pages, before the aliases and the SPA catch-all.
  if (handleAppPagesRoute(req, res)) return true;

  // Root: dashboard if initialized, landing page otherwise
  if (pathOnly === "/" || pathOnly === "/index.html") {
    if (isProjectInitialized(ctx)) {
      res.writeHead(200, { "Content-Type": "text/html", "Cache-Control": "no-cache" });
      res.end(assets.getViewerHtml());
      return true;
    }
    const landingHtml = assets.getLandingHtml();
    if (landingHtml) {
      res.writeHead(200, { "Content-Type": "text/html", "Cache-Control": "no-cache" });
      res.end(landingHtml);
      return true;
    }
    // No landing page available — serve viewer anyway
    res.writeHead(200, { "Content-Type": "text/html", "Cache-Control": "no-cache" });
    res.end(assets.getViewerHtml());
    return true;
  }

  // Backward compat: /landing → redirect to /
  if (pathOnly === "/landing" || pathOnly === "/landing/") {
    res.writeHead(301, { Location: "/" });
    res.end();
    return true;
  }

  // Redirect aliases: view paths merged into a stage in 0.8.0 (e.g.
  // /overview -> /analyze). Must come before the SPA catch-all below, which
  // would otherwise serve the old path directly — /overview and /rex-dashboard
  // are still registered ViewIds so a scoped standalone viewer can keep one as
  // its own page (resolveViewAlias returns null there, and the request falls
  // through unchanged). Any sub-path and query string survive the redirect.
  const aliasSegment = pathOnly.slice(1).split("/")[0];
  const alias = resolveViewAliasRoute(aliasSegment, buildValidViews(ctx.scope ?? null));
  if (alias) {
    const aliasTarget = alias.view;
    const typed = pathOnly.slice(1 + aliasSegment.length);
    const rest = typed || (alias.sub ? `/${alias.sub}` : "");
    // Relative, not root-relative: start.ts strips a /w/<key>/ workspace slot
    // from req.url before this runs, and the hub proxy re-prefixes only
    // /p/<id>/, so "/analyze" would drop the slot and land on the anchor.
    // One "../" per sub-path segment climbs back to the alias's directory.
    // Only the sub-path the caller typed counts; one the alias adds is below the target.
    const up = "../".repeat((typed.match(/\//g) ?? []).length);
    const location = `${up}${aliasTarget}${rest}${queryString ? `?${queryString}` : ""}`;
    // 302, not 301: a browser caches a 301 per URL indefinitely, and the same
    // localhost URL may later be a rex-scoped viewer or a build without the alias.
    res.writeHead(302, { Location: location });
    res.end();
    return true;
  }

  // PNG assets (must come before SPA catch-all)
  if (pathOnly.endsWith(".png") && /^\/[\w-]+\.png$/.test(pathOnly)) {
    const filename = pathOnly.slice(1);
    const pngPath = assets.findAssetPath(filename);
    if (pngPath) {
      const content = readFileSync(pngPath);
      res.writeHead(200, { "Content-Type": "image/png", "Cache-Control": "public, max-age=86400" });
      res.end(content);
    } else {
      res.writeHead(404);
      res.end("Not found");
    }
    return true;
  }

  // A connection sign-in's fixed callback: the viewer reads the code, state
  // and iss and posts them with its session (views/connections.ts).
  if (pathOnly === OAUTH_CALLBACK_PATH) {
    res.writeHead(200, { "Content-Type": "text/html", "Cache-Control": "no-store" });
    res.end(assets.getViewerHtml());
    return true;
  }

  // SPA catch-all: known view paths serve the viewer HTML
  // Also match deep-link paths like "hench-runs/RUNID"
  const segment = pathOnly.slice(1);
  const baseSegment = segment.split("/")[0];
  if (isKnownViewPath(segment) || isKnownViewPath(baseSegment)) {
    res.writeHead(200, { "Content-Type": "text/html", "Cache-Control": "no-cache" });
    res.end(assets.getViewerHtml());
    return true;
  }

  return false;
}
