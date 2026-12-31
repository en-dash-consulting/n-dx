/**
 * The desktop app's pages (`packages/app`), served under `/app/`.
 *
 * `build.js` copies the built site to `dist/app/`: one page and its hashed
 * files. The page is the answer for `/app/` and every path below it, because
 * the app routes in the browser. It is as public as the dashboard page and
 * signs itself in the same way, so it holds nothing about a project.
 */

import type { IncomingMessage, ServerResponse } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { injectSessionScript } from "../shared/index.js";

const APP_PATH = "/app";
const ASSETS = "assets/";

/** From `dist/server/` and from `src/server/` alike: the built copy is the only one there is. */
const BUILT_PAGES = resolve(dirname(fileURLToPath(import.meta.url)), "../../dist/app");

const CONTENT_TYPES: Record<string, string> = {
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
};

/** Shown when this copy of n-dx was built without the pages. */
const NOT_BUILT =
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>n-dx</title></head>` +
  `<body><main><h1>These pages are not in this copy of n-dx.</h1></main></body></html>`;

/**
 * Handle `/app` and everything below it. Returns true when the request was
 * answered.
 *
 * Every address sent is relative. The dispatcher strips `/w/<key>/` and the
 * hub strips `/p/<id>/` before this runs, so the server cannot name the
 * address the browser asked for, but it knows how far below `/app/` it is.
 */
export function handleAppPagesRoute(req: IncomingMessage, res: ServerResponse, pagesDir = BUILT_PAGES): boolean {
  const [path, query] = (req.url || "/").split("?");
  if (path !== APP_PATH && !path.startsWith(`${APP_PATH}/`)) return false;
  if (req.method !== "GET" && req.method !== "HEAD") return false;

  if (path === APP_PATH) {
    // The query survives: it may carry the sign-in nonce the page exchanges.
    res.writeHead(302, { Location: `app/${query ? `?${query}` : ""}` });
    res.end();
    return true;
  }

  const below = path.slice(APP_PATH.length + 1);
  if (below.startsWith(ASSETS)) {
    sendAsset(res, pagesDir, below.slice(ASSETS.length));
    return true;
  }

  const pagePath = join(pagesDir, "index.html");
  if (!existsSync(pagePath)) {
    res.writeHead(503, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
    res.end(NOT_BUILT);
    return true;
  }
  // The build links its files as "./assets/…", which is right for /app/ alone:
  // each folder further down needs one step more back up.
  const up = "../".repeat(below.split("/").length - 1) || "./";
  const html = readFileSync(pagePath, "utf-8").replaceAll(`"./${ASSETS}`, `"${up}${ASSETS}`);
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache" });
  res.end(injectSessionScript(html));
  return true;
}

/** One built file. Its name changes with its content, so a browser may keep it for good. */
function sendAsset(res: ServerResponse, pagesDir: string, name: string): void {
  // The build writes them all in one folder, so a name with a slash, an escape or a leading dot is none of them.
  const file = /^[\w-][\w.-]*$/.test(name) ? join(pagesDir, ASSETS, name) : null;
  if (!file || !existsSync(file)) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
    res.end("Not found");
    return;
  }
  res.writeHead(200, {
    "Content-Type": CONTENT_TYPES[extname(name)] ?? "application/octet-stream",
    "Cache-Control": "public, max-age=31536000, immutable",
  });
  res.end(readFileSync(file));
}
