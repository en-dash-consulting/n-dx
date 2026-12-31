/**
 * The desktop app's pages at `/app/`: one page for every path, its files kept
 * by the browser, and every address relative, because neither `/p/<id>/` nor
 * `/w/<key>/` reaches this handler.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { handleAppPagesRoute } from "../../../src/server/routes-app-pages.js";
import { startRouteTestServer, type RouteTestServer } from "../../helpers/server-route-test-support.js";

// By URL: the suite's `.js` → `.ts` import rewrite would otherwise miss build.js.
const buildScript = pathToFileURL(resolve(import.meta.dirname!, "../../../build.js")).href;
const { copyAppPages } = await import(/* @vite-ignore */ buildScript) as { copyAppPages: (from: string, to: string) => boolean };

const PAGE = `<!doctype html><html><head><script type="module" src="./assets/index-a1.js"></script></head><body></body></html>`;

let dir: string;
let pages: string;
let app: RouteTestServer;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "ndx-app-pages-"));
  pages = join(dir, "app");
  mkdirSync(join(pages, "assets"), { recursive: true });
  writeFileSync(join(pages, "index.html"), PAGE);
  writeFileSync(join(pages, "assets", "index-a1.js"), "export {};");
  writeFileSync(join(pages, "assets", "index-a1.css"), "a{}");
  app = await startRouteTestServer((req, res) => handleAppPagesRoute(req, res, pages));
});
afterAll(async () => {
  await app.close();
  rmSync(dir, { recursive: true, force: true });
});

const get = (path: string) => fetch(app.baseUrl + path, { redirect: "manual" });

describe("GET /app/", () => {
  it("answers every path below it with the page, kept by nobody and signed in like the dashboard's", async () => {
    for (const path of ["/app/", "/app/anything", "/app/result/a-1?x=1"]) {
      const res = await get(path), html = await res.text();
      expect(res.status, path).toBe(200);
      expect(res.headers.get("content-type"), path).toContain("text/html");
      expect(res.headers.get("cache-control"), path).toBe("no-cache");
      expect(html, path).toContain("ndxAuth");
    }
  });

  it("links its files so that they are found from any depth, under any prefix", async () => {
    for (const prefix of ["", "/p/one", "/p/one/w/two"]) {
      for (const path of ["/app/", "/app/usage", "/app/result/a-1", "/app/a/b/"]) {
        const src = /src="([^"]*assets[^"]*)"/.exec(await (await get(path)).text())![1]!;
        expect(new URL(src, `http://x${prefix}${path}`).pathname, prefix + path).toBe(`${prefix}/app/assets/index-a1.js`);
      }
    }
  });

  it("sends /app to /app/ relatively, keeping the sign-in nonce", async () => {
    const res = await get("/app?ndx_nonce=abc");
    expect(res.status).toBe(302);
    expect(new URL(res.headers.get("location")!, "http://x/p/one/w/two/app?ndx_nonce=abc").href).toBe("http://x/p/one/w/two/app/?ndx_nonce=abc");
  });

  it("lets a browser keep the files for good, each with its type", async () => {
    const js = await get("/app/assets/index-a1.js"), css = await get("/app/assets/index-a1.css");
    expect([js.status, css.status]).toEqual([200, 200]);
    expect(js.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect(js.headers.get("content-type")).toContain("text/javascript");
    expect(css.headers.get("content-type")).toContain("text/css");
  });

  it("answers 404, not the page, for a file it does not have or one outside its folder", async () => {
    for (const name of ["gone.js", "..%2findex.html", "%2e%2e/%2e%2e/x", ".hidden", ""]) {
      const res = handled(`/app/assets/${name}`);
      expect(res.status, name).toBe(404);
    }
  });

  it("leaves every other path, and every write, to the routes after it", async () => {
    expect(handled("/application").answered).toBe(false);
    expect(handled("/pending").answered).toBe(false);
    expect(handled("/app/", "POST").answered).toBe(false);
  });

  it("says so when this copy was built without the pages", async () => {
    const bare = await startRouteTestServer((req, res) => handleAppPagesRoute(req, res, join(dir, "none")));
    try {
      const res = await fetch(`${bare.baseUrl}/app/`);
      expect(res.status).toBe(503);
      expect(await res.text()).toContain("not in this copy of n-dx");
    } finally {
      await bare.close();
    }
  });
});

/** The handler asked directly, because `fetch` tidies a path like `../` before it is sent. */
function handled(url: string, method = "GET"): { answered: boolean; status?: number } {
  let status: number | undefined;
  const res = { writeHead: (s: number) => { status = s; }, end: () => undefined };
  const answered = handleAppPagesRoute({ url, method } as never, res as never, pages);
  return { answered, status };
}

describe("copyAppPages", () => {
  it("replaces an earlier build whole and leaves the build stamp out", () => {
    const to = join(dir, "copied");
    mkdirSync(to);
    writeFileSync(join(to, "old.js"), "");
    writeFileSync(join(pages, ".build-stamp.json"), "{}");
    expect(copyAppPages(pages, to)).toBe(true);
    expect(readFileSync(join(to, "index.html"), "utf-8")).toBe(PAGE);
    expect(existsSync(join(to, "old.js"))).toBe(false);
    expect(existsSync(join(to, ".build-stamp.json"))).toBe(false);
  });

  it("warns, and does not fail, when the pages are not built", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(copyAppPages(join(dir, "none"), join(dir, "copied"))).toBe(false);
    expect(warn).toHaveBeenCalledOnce();
    expect(existsSync(join(dir, "copied"))).toBe(false);
    warn.mockRestore();
  });
});
