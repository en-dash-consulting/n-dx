#!/usr/bin/env node
/**
 * THE PAGES, OPENED IN A BROWSER. The headless tests compile the declaration
 * and render screens to strings; they cannot see a page that throws once
 * React mounts it in a real router (Graview 0.1.70 gave @graview/pages its
 * own React Router, and a face still importing react-router-dom passed
 * typecheck, build and every test while no page loaded). So this opens the
 * built site in Chromium over the test fixture:
 *
 *   - the home, every kind's list, the face's own lists (attention, inbox,
 *     spend) and one record of each kind the fixture holds, failing on any
 *     uncaught page error and on a page whose main area draws no heading;
 *   - and, at 1440x900 and at a phone's width, that Graview's
 *     Page / Nearby / Map control covers none of the rail's links.
 *
 * Needs `pnpm build` first and Playwright's Chromium
 * (`pnpm exec playwright install chromium`). The site is served from build/
 * on an ephemeral loopback port, with the declaration and
 * tests/fixtures/snapshot.json as /data/document.json and /data/snapshot.json.
 * CI runs it in ci.yml's `face-browser` job.
 */
import { createServer } from "node:http";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, extname, join, normalize, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { placesOf } from "@graview/core/seat";
import { compileDocumentFiles } from "@graview/core/testing";
import { chromium } from "playwright";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const BUILD = join(root, "build");
const DECLARATION = resolve(root, "..", "graview", "n-dx.graview.json");
const FIXTURE = join(root, "tests", "fixtures", "snapshot.json");
const DATA = { "/data/document.json": DECLARATION, "/data/snapshot.json": FIXTURE };
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".wasm": "application/wasm",
};
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };

if (!existsSync(join(BUILD, "index.html"))) {
  console.error("browser-check: no build. Run `pnpm build` first.");
  process.exit(1);
}

// ── What to open ────────────────────────────────────────────────────────────

const files = compileDocumentFiles(pathToFileURL(DECLARATION), { seed: pathToFileURL(FIXTURE) });
const lists = placesOf(files.app).filter((place) => place.kind && !place.lens);
const records = lists.flatMap((place) => {
  const first = files.seed.nodes.find((node) => node.kind === place.kind);
  return first ? [`${place.address}/${encodeURIComponent(first.id)}`] : [];
});
const routes = ["/", ...lists.map((place) => place.address), "/attention", "/inbox", "/spend", ...records];
// `--list` prints what would be opened, and fetches each through the server, without a browser.
const listOnly = process.argv.includes("--list");

// ── The site ────────────────────────────────────────────────────────────────

/** A file, or the part of it a `Range: bytes=a-b` asks for: the snapshot is read a kind at a time. */
function send(request, response, path) {
  const body = readFileSync(path);
  const type = TYPES[extname(path)] ?? "application/octet-stream";
  const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.range ?? "");
  if (!range || (range[1] === "" && range[2] === "")) {
    response.writeHead(200, { "content-type": type, "content-length": body.length, "accept-ranges": "bytes" });
    response.end(body);
    return;
  }
  const start = range[1] === "" ? Math.max(0, body.length - Number(range[2])) : Number(range[1]);
  const end = range[1] === "" || range[2] === "" ? body.length - 1 : Math.min(Number(range[2]), body.length - 1);
  if (start > end) {
    response.writeHead(416, { "content-range": `bytes */${body.length}` });
    response.end();
    return;
  }
  response.writeHead(206, { "content-type": type, "content-length": end - start + 1, "content-range": `bytes ${start}-${end}/${body.length}`, "accept-ranges": "bytes" });
  response.end(body.subarray(start, end + 1));
}

const server = createServer((request, response) => {
  const path = decodeURIComponent(new URL(request.url ?? "/", "http://site").pathname);
  if (DATA[path]) return send(request, response, DATA[path]);
  // The pages and the scene are the app's to route, whatever a record id holds (`release:0.9.0`).
  if (path === "/" || /^\/(pages|scene)(\/|$)/.test(path)) return send(request, response, join(BUILD, "index.html"));
  const file = join(BUILD, normalize(path));
  if (file.startsWith(BUILD + sep) && existsSync(file) && statSync(file).isFile()) return send(request, response, file);
  response.writeHead(404);
  response.end();
});
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
const address = server.address();
const SITE = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`;

// ── The checks ──────────────────────────────────────────────────────────────

const failures = [];
const fail = (where, what) => {
  failures.push(`${where}: ${what}`);
  console.log(`✗ ${where}: ${what}`);
};

/**
 * Open a page and wait for the face to draw: its errors, and the heading its
 * main area shows. The first page error ends every wait: the face still sets
 * __graviewReady on a page that threw, and waiting out the heading's limit on
 * each such page made a broken build take minutes to report.
 */
async function open(browser, route, viewport) {
  const page = await browser.newPage({ viewport });
  const errors = [];
  let threw;
  const thrown = new Promise((settle) => { threw = () => settle(false); });
  page.on("pageerror", (error) => {
    errors.push(error.message.split("\n")[0]);
    threw();
  });
  /** True when `wait` settles first; false when it fails or the page throws first. */
  const until = (wait) => Promise.race([wait.then(() => true, () => false), thrown]);
  await page.goto(`${SITE}/pages${route === "/" ? "" : route}`, { waitUntil: "load" });
  const ready = await until(page.waitForFunction(() => Boolean(window.__graviewReady), undefined, { timeout: 20_000 }));
  const heading = page.locator("main").getByRole("heading").first();
  const drawn = ready && errors.length === 0 && (await until(heading.waitFor({ state: "visible", timeout: 10_000 })));
  const text = drawn ? ((await heading.textContent()) ?? "").trim() : "";
  // Let a late render error surface before judging; a page that threw is judged already.
  if (errors.length === 0) await until(page.waitForLoadState("networkidle"));
  return { page, errors, ready, text };
}

/** Rail links the control stands over: at each link's centre and inset corners, the topmost element is inside the control. */
function railLinksCovered(page) {
  return page.evaluate(() => {
    const control = document.querySelector('[data-testid="altitude"]');
    if (!control) return { missing: true, covered: [] };
    const covered = [];
    for (const link of document.querySelectorAll(".ndx-rail a")) {
      const r = link.getBoundingClientRect();
      if (r.width === 0 || r.height === 0 || r.bottom <= 0 || r.top >= innerHeight || r.right <= 0 || r.left >= innerWidth) continue;
      const points = [
        [(r.left + r.right) / 2, (r.top + r.bottom) / 2],
        [r.left + 2, r.top + 2],
        [r.right - 2, r.top + 2],
        [r.left + 2, r.bottom - 2],
        [r.right - 2, r.bottom - 2],
      ].filter(([x, y]) => x >= 0 && y >= 0 && x < innerWidth && y < innerHeight);
      if (points.some(([x, y]) => control.contains(document.elementFromPoint(x, y)))) covered.push((link.textContent ?? "").trim() || link.getAttribute("href"));
    }
    return { missing: false, covered };
  });
}

if (listOnly) {
  try {
    for (const route of routes) {
      const response = await fetch(`${SITE}/pages${route === "/" ? "" : route}`);
      console.log(`${response.status} /pages${route === "/" ? "" : route}`);
    }
    const head = await fetch(`${SITE}/data/snapshot.json`, { headers: { range: "bytes=0-99" } });
    console.log(`${head.status} /data/snapshot.json bytes=0-99 (${(await head.arrayBuffer()).byteLength} bytes)`);
  } finally {
    server.close();
  }
  process.exit(0);
}

const browser = await chromium.launch();
try {
  for (const route of routes) {
    const { page, errors, ready, text } = await open(browser, route, DESKTOP);
    const where = `/pages${route === "/" ? "" : route}`;
    if (errors.length > 0) fail(where, `threw: ${errors.join(" | ")}`);
    else if (!ready) fail(where, "the face never reported ready");
    else if (!text) fail(where, "drew no heading in its main area");
    else console.log(`✓ ${where} — ${text}`);
    await page.close();
  }

  for (const [name, viewport] of [["1440x900", DESKTOP], [`phone ${PHONE.width}x${PHONE.height}`, PHONE]]) {
    for (const route of ["/", records[0] ?? "/"]) {
      const { page, errors } = await open(browser, route, viewport);
      const where = `${name} /pages${route === "/" ? "" : route}`;
      const { missing, covered } = errors.length > 0 ? { missing: false, covered: [] } : await railLinksCovered(page);
      if (errors.length > 0) fail(where, `threw: ${errors.join(" | ")}`);
      else if (missing) fail(where, "no Page / Nearby / Map control to check (data-testid=altitude)");
      else if (covered.length > 0) fail(where, `the Page / Nearby / Map control covers rail links: ${covered.join(", ")}`);
      else console.log(`✓ ${where} — the control covers no rail link`);
      await page.close();
    }
  }
} finally {
  await browser.close();
  server.close();
}

if (failures.length > 0) {
  console.error(`browser-check: ${failures.length} failure(s).`);
  process.exit(1);
}
console.log(`browser-check: ${routes.length} pages opened, the rail clear at both widths.`);
