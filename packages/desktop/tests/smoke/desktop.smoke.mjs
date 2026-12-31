/**
 * Desktop smoke test: the built app, a real Electron window, the fixture hub.
 *
 *   pnpm --filter @n-dx/desktop smoke
 *   node tests/smoke/desktop.smoke.mjs --app=<release/arm64/n-dx Desktop.app>   (the packaged Mac app)
 *   node tests/smoke/desktop.smoke.mjs --app="<release/win32-x64/n-dx Desktop>"  (the packaged Windows app)
 *
 * An operator script, not a vitest file and not part of CI: it opens a GUI
 * window, so it needs a desktop session (a sandbox without a window server
 * cannot run it). It brings up the fixture workspace (scripts/fixture-workspace.mjs)
 * under a temp dir with its own NDX_HOME and port, launches `dist/main.js` with
 * a Chromium remote-debugging port and drives both web contents — the shell and
 * the dashboard view — over the DevTools protocol. Playwright's `_electron`
 * hangs at firstWindow on some machines, and plain CDP needs no dependency.
 *
 * Asserts, in order: signed-in Work → Now; sidebar lists alpha, beta and gamma
 * (gamma unavailable); alpha's `feat/queue` worktree opens `/p/alpha/w/<key>/work`;
 * All runs shows the four fixture runs, grouped, without duplicates; a run opens
 * `live/task/<taskId>?run=<runId>` and Back restores the same grouping; the
 * sidebar collapse widens the dashboard view; the dashboard's theme toggle flips
 * the shell theme; closing the app leaves the hub, project servers and fixture
 * processes alive; a relaunch reconnects; with "New look (preview)" remembered,
 * alpha's new pages fill the window clear of its buttons, and their Open the
 * dashboard brings the shell back. Dragging the window is for the operator to try.
 *
 * Screenshots (shell and dashboard view, one pair per step) go to
 * `packages/desktop/smoke-output/` (gitignored). The fixture is torn down on
 * success and on failure. It never touches port 3117 or ~/.ndx, and never
 * prints a URL that carries a nonce.
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { APP_EXECUTABLE } from "../../scripts/package-mac-model.mjs";
import { packagedExecutable } from "../../scripts/package-win-model.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const PKG = resolve(HERE, "../..");
const FIXTURE = join(PKG, "scripts/fixture-workspace.mjs");
const OUTPUT = join(PKG, "smoke-output");
const SIDEBAR_WIDTH = 260;

/** `--app=<n-dx Desktop.app, or the Windows app folder>`: run the packaged app instead of `electron dist/main.js`. */
const APP_ARG = process.argv.slice(2).find((a) => a.startsWith("--app="));
const APP_BUNDLE = APP_ARG ? resolve(APP_ARG.slice("--app=".length)) : null;
const APP_BINARY = APP_BUNDLE ? join(...packagedExecutable(APP_BUNDLE, APP_EXECUTABLE)) : null;
if (APP_BINARY && !existsSync(APP_BINARY)) {
  console.error(`[smoke] --app is not a packaged ${APP_EXECUTABLE} (no ${APP_BINARY})`);
  process.exit(1);
}
const STEP_TIMEOUT_MS = 30_000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (msg) => console.log(`[smoke] ${msg}`);
const redact = (text) => String(text).replace(/ndx_nonce=[^&\s"']+/g, "ndx_nonce=…");

function assert(cond, msg) {
  if (!cond) throw new Error(`Assertion failed: ${msg}`);
}

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === "EPERM";
  }
}

async function until(what, probe, timeoutMs = STEP_TIMEOUT_MS) {
  const end = Date.now() + timeoutMs;
  let last;
  for (;;) {
    try {
      const value = await probe();
      if (value) return value;
    } catch (err) {
      last = err;
    }
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}${last ? ` (${redact(last.message)})` : ""}`);
    await sleep(250);
  }
}

// ── DevTools protocol ───────────────────────────────────────────────────────

class Cdp {
  #ws;
  #next = 1;
  #pending = new Map();

  static async connect(url) {
    const ws = new WebSocket(url);
    await new Promise((ok, fail) => {
      ws.addEventListener("open", ok, { once: true });
      ws.addEventListener("error", () => fail(new Error("DevTools socket failed to open")), { once: true });
    });
    return new Cdp(ws);
  }

  constructor(ws) {
    this.#ws = ws;
    ws.addEventListener("message", (event) => {
      const msg = JSON.parse(String(event.data));
      const waiter = this.#pending.get(msg.id);
      if (!waiter) return;
      this.#pending.delete(msg.id);
      if (msg.error) waiter.fail(new Error(`${waiter.method}: ${msg.error.message}`));
      else waiter.ok(msg.result);
    });
    // A closed or failed socket never answers: settle what is still waiting.
    const settle = () => {
      for (const waiter of this.#pending.values()) waiter.fail(new Error(`${waiter.method}: DevTools socket closed before it answered`));
      this.#pending.clear();
    };
    ws.addEventListener("close", settle);
    ws.addEventListener("error", settle);
  }

  send(method, params = {}) {
    const id = this.#next++;
    return new Promise((ok, fail) => {
      this.#pending.set(id, { ok, fail, method });
      this.#ws.send(JSON.stringify({ id, method, params }));
    });
  }

  /** Evaluate `expression` in the page; the value must be JSON-serialisable. */
  async eval(expression) {
    const { result, exceptionDetails } = await this.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (exceptionDetails) throw new Error(`page threw: ${exceptionDetails.exception?.description ?? exceptionDetails.text}`);
    return result.value;
  }

  async screenshot(file) {
    const { data } = await this.send("Page.captureScreenshot", { format: "png" });
    writeFileSync(file, Buffer.from(data, "base64"));
  }

  close() {
    this.#ws.close();
  }
}

// ── fixture ────────────────────────────────────────────────────────────────

function runFixture(...args) {
  const res = spawnSync(process.execPath, [FIXTURE, ...args], { encoding: "utf-8" });
  if (res.status !== 0) throw new Error(`fixture ${args[0]} failed: ${redact((res.stderr || res.stdout).trim().slice(-600))}`);
  return res.stdout;
}

async function hubJson(fx, path) {
  const res = await fetch(`http://127.0.0.1:${fx.port}${path}`, {
    headers: { "X-Ndx-Token": fx.token },
    signal: AbortSignal.timeout(5_000),
  });
  if (!res.ok) throw new Error(`GET ${path} answered ${res.status}`);
  return res.json();
}

// ── the app ────────────────────────────────────────────────────────────────

class App {
  constructor(fx, userData, label) {
    this.fx = fx;
    this.label = label;
    this.debugPort = null;
    this.stderr = "";
    this.userData = userData;
    this.child = null;
    this.shell = null;
    this.dash = null;
  }

  async launch() {
    this.debugPort = await freePort();
    // A packaged app starts its own code; the checkout's electron needs dist/main.js named.
    const [executable, entry] = APP_BINARY
      ? [APP_BINARY, []]
      : [createRequire(import.meta.url)("electron"), [join(PKG, "dist/main.js")]];
    // A packaged Mac app starts a hub only from Applications; the test runs it
    // from release/<arch>/. Only an ad-hoc build honours this (src/main/sealed-app.ts).
    const env = { ...process.env, NDX_HOME: this.fx.ndxHome, NDX_DESKTOP_HUB_PORT: String(this.fx.port), NDX_DESKTOP_ALLOW_ANY_LOCATION: "1" };
    delete env.ELECTRON_RUN_AS_NODE;
    // macOS counts a window that others cover as hidden, and a hidden page is neither resized nor kept up to date.
    const flags = [`--remote-debugging-port=${this.debugPort}`, `--user-data-dir=${this.userData}`, "--disable-backgrounding-occluded-windows"];
    this.child = spawn(executable, [...entry, ...flags], {
      cwd: PKG,
      env,
      stdio: ["ignore", "ignore", "pipe"],
    });
    this.child.stderr.on("data", (chunk) => {
      this.stderr = (this.stderr + chunk).slice(-2_000);
    });
    this.exited = new Promise((ok) => this.child.once("exit", ok));
    await this.attach();
  }

  async targets() {
    const res = await fetch(`http://127.0.0.1:${this.debugPort}/json`, { signal: AbortSignal.timeout(2_000) });
    return (await res.json()).filter((t) => t.type === "page");
  }

  /** The shell page (file:) and the dashboard view (the hub's origin), each as a connected session. */
  async attach() {
    const hub = `http://127.0.0.1:${this.fx.port}/`;
    const found = await until(`${this.label}: shell and dashboard targets`, async () => {
      if (this.child.exitCode !== null) throw new Error(`the app exited with ${this.child.exitCode}: ${redact(this.stderr)}`);
      const targets = await this.targets();
      const shell = targets.find((t) => t.url.startsWith("file:") && t.url.includes("renderer/index.html"));
      const dash = targets.find((t) => t.url.startsWith(hub));
      return shell && dash ? { shell, dash } : null;
    }, 60_000);
    this.shell = await Cdp.connect(found.shell.webSocketDebuggerUrl);
    this.dash = await Cdp.connect(found.dash.webSocketDebuggerUrl);
  }

  /** Quit the way a user does: through the browser, not a signal. */
  async quit() {
    this.shell?.close();
    this.dash?.close();
    const version = await (await fetch(`http://127.0.0.1:${this.debugPort}/json/version`)).json();
    const browser = await Cdp.connect(version.webSocketDebuggerUrl);
    // Electron drops the socket instead of answering Browser.close; wait for the exit, not the reply.
    browser.send("Browser.close").catch(() => {});
    const code = await Promise.race([this.exited, sleep(15_000).then(() => "timeout")]);
    assert(code !== "timeout", `${this.label}: the app did not exit within 15 s of Browser.close`);
  }

  kill() {
    if (this.child && this.child.exitCode === null) this.child.kill("SIGKILL");
  }

  // Dashboard view helpers (the hub-served page).
  dashPath() {
    return this.dash.eval("location.pathname + location.search");
  }
  dashWidth() {
    return this.dash.eval("window.innerWidth");
  }

  // Shell helpers. Text comes from the hub, so every query goes through JSON.
  clickShell(selector, text) {
    return this.shell.eval(`(() => {
      const wanted = ${JSON.stringify(text ?? null)};
      const node = [...document.querySelectorAll(${JSON.stringify(selector)})]
        .find((n) => wanted === null || n.textContent.trim().startsWith(wanted));
      if (!node || node.disabled) return false;
      node.click();
      return true;
    })()`);
  }

  async clickShellWhenReady(what, selector, text) {
    await until(what, () => this.clickShell(selector, text));
  }

  /** Group headings with their rows (title + where), as the shell draws them. */
  groups() {
    return this.shell.eval(`[...document.querySelectorAll(".monitor-group")].map((g) => ({
      title: g.querySelector(".monitor-group-title").firstChild.textContent,
      count: Number(g.querySelector(".monitor-count").textContent),
      note: g.querySelector(".monitor-group-note")?.textContent ?? null,
      rows: [...g.querySelectorAll(".monitor-row")].map((r) => ({
        title: r.querySelector(".monitor-row-title").textContent,
        chips: [...r.querySelectorAll(".chip")].map((c) => c.textContent),
        meta: r.querySelector(".monitor-row-meta").textContent.split(" · ").slice(0, 2).join(" · "),
      })),
    }))`);
  }

  async shot(step) {
    await this.shell.screenshot(join(OUTPUT, `${step}.shell.png`));
    await this.dash.screenshot(join(OUTPUT, `${step}.dashboard.png`));
    log(`screenshot ${step}`);
  }
}

function freePort() {
  return new Promise((ok, fail) => {
    const server = createServer();
    server.once("error", fail);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => ok(port));
    });
  });
}

// ── assertions shared by both launches ──────────────────────────────────────

async function assertSignedInWork(app, project) {
  await until(`${app.label}: dashboard at /p/${project}/work`, async () => (await app.dashPath()) === `/p/${project}/work`);
  // Signed in: the session script resolved ok, and did not replace the page with its notice.
  await until(`${app.label}: signed-in dashboard`, () =>
    app.dash.eval(`(async () => {
      const auth = window.ndxAuth;
      const ok = auth ? (await auth.ready).ok : true;
      return ok && !document.body.innerText.includes("Sign-in needed") && document.body.innerText.trim().length > 0;
    })()`),
  );
}

async function assertSidebar(app) {
  const repos = await until(`${app.label}: three repositories in the sidebar`, async () => {
    const rows = await app.shell.eval(`[...document.querySelectorAll("#repo-list > li")].map((li) => {
      const button = li.querySelector(":scope > button");
      return {
        name: button.querySelector(".sidebar-item-label").textContent,
        status: button.querySelector(".status-dot").dataset.status,
        note: button.querySelector(".sidebar-item-note")?.textContent ?? null,
        worktrees: [...li.querySelectorAll(".worktree-list .sidebar-item-label")].map((n) => n.textContent),
      };
    })`);
    return rows.length >= 3 ? rows : null;
  });
  const byName = Object.fromEntries(repos.map((r) => [r.name, r]));
  for (const name of ["alpha", "beta", "gamma"]) assert(byName[name], `sidebar lists ${name} (got ${repos.map((r) => r.name).join(", ")})`);
  assert(byName.alpha.status === "reachable" && byName.beta.status === "reachable", "alpha and beta are reachable");
  assert(byName.gamma.status !== "reachable" && byName.gamma.note, `gamma is unavailable (status ${byName.gamma.status})`);
  return byName;
}

// ── the run ────────────────────────────────────────────────────────────────

async function smoke(fx, userData) {
  mkdirSync(OUTPUT, { recursive: true });
  const projects = await hubJson(fx, "/api/hub/projects");
  const serverPids = projects.projects.map((p) => p.pid).filter((pid) => Number.isInteger(pid) && isAlive(pid));
  const hubPid = JSON.parse(readFileSync(join(fx.ndxHome, "hub.pid"), "utf-8")).pid;
  const mustSurvive = [
    ...fx.pids.map((p) => ({ what: p.role, pid: p.pid })),
    ...serverPids.map((pid) => ({ what: "project server", pid })),
  ];
  assert(mustSurvive.some((p) => p.what === "hub") && mustSurvive.filter((p) => p.what.startsWith("sleeper")).length === 3, "the fixture recorded its hub and three sleepers");
  assert(mustSurvive.every((p) => isAlive(p.pid)), "every fixture process is alive before the app starts");
  log(`hub pid ${hubPid}, ${mustSurvive.length} processes to outlive the app`);

  const app = new App(fx, userData, "first launch");
  await app.launch();
  try {
    // 1. Work → Now, signed in.
    const landed = await until("the dashboard landing on Work", async () => /^\/p\/([^/]+)\/work$/.exec(await app.dashPath())?.[1]);
    await assertSignedInWork(app, landed);
    await app.shot("01-work-now");

    // 2. Sidebar.
    const repos = await assertSidebar(app);
    await app.shot("02-sidebar");

    // 3. alpha's worktree: listed under alpha, opens /p/alpha/w/<key>/work.
    assert(repos.alpha.worktrees.includes("feat/queue"), `alpha shows feat/queue (got ${repos.alpha.worktrees.join(", ")})`);
    await app.clickShellWhenReady("the feat/queue worktree button", "#repo-list .worktree-list .sidebar-item", "feat/queue");
    const key = await until("the worktree dashboard path", async () => {
      const m = /^\/p\/alpha\/w\/([^/?#]+)\/work$/.exec(await app.dashPath());
      return m?.[1];
    });
    await assertSignedInWork(app, `alpha/w/${key}`);
    await app.shot("03-worktree");

    // 4. All runs, by status: no duplicates, the right group for each run.
    await app.clickShellWhenReady("the All runs entry", "#workspace-list .sidebar-item", "All runs");
    const byStatus = await until("four runs under All runs", async () => {
      const g = await app.groups();
      return g.reduce((n, x) => n + x.rows.length, 0) === 4 ? g : null;
    });
    const titles = byStatus.flatMap((g) => g.rows.map((r) => r.title));
    assert(new Set(titles).size === 4, `no duplicate runs (got ${titles.join(" | ")})`);
    const group = (name) => byStatus.find((g) => g.title === name);
    assert(["Needs attention", "Running", "Queue"].every(group), `status groups present (got ${byStatus.map((g) => g.title).join(", ")})`);
    assert(group("Running").rows.length === 2 && group("Running").rows.every((r) => r.chips[0] === "Running" && r.meta.startsWith("alpha")), "Running holds alpha's two live runs");
    const attention = group("Needs attention").rows;
    assert(attention.length === 2, "Needs attention holds two runs");
    assert(attention.some((r) => r.chips[0] === "Failed" && r.meta.startsWith("beta")), "beta's failed run needs attention");
    assert(attention.some((r) => r.chips[0] === "No heartbeat" && r.meta.startsWith("beta")), "beta's stale run needs attention as no heartbeat");
    assert(group("Queue").rows.length === 0, "the queue is empty");
    await app.shot("04-all-runs-by-status");

    // By repo: same four runs, one group per repository, gamma marked unavailable.
    await app.clickShellWhenReady("the By repo toggle", ".segmented-option", "By repo");
    const byRepo = await until("repository groups", async () => {
      const g = await app.groups();
      return g.length === 3 ? g : null;
    });
    assert(byRepo.map((g) => g.title).join() === "alpha,beta,gamma", `repo groups (got ${byRepo.map((g) => g.title).join()})`);
    assert(byRepo[0].rows.length === 2 && byRepo[1].rows.length === 2 && byRepo[2].rows.length === 0, "runs split 2 / 2 / 0 by repository");
    assert(byRepo[2].note?.startsWith("Unavailable"), "gamma's group says unavailable");
    assert(new Set(byRepo.flatMap((g) => g.rows.map((r) => r.title))).size === 4, "no duplicates by repository either");
    await app.shot("05-all-runs-by-repo");

    // 5. A run opens its task page with ?run=; Back restores the view and grouping.
    await app.clickShellWhenReady("the feat/queue run row", ".monitor-row", byRepo[0].rows.find((r) => r.meta.includes("feat/queue")).title);
    await until("the run's live task page", async () => {
      const p = await app.dashPath();
      return /^\/p\/alpha\/w\/[^/]+\/live\/task\/[^/?]+\?run=fixture-queue-worktree$/.test(p) ? p : null;
    });
    await app.shot("06-run-page");
    await app.clickShellWhenReady("Back", "#back");
    const restored = await until("All runs restored after Back", async () => {
      const g = await app.groups();
      return g.length === 3 ? g : null;
    });
    assert(JSON.stringify(restored.map((g) => [g.title, g.rows.map((r) => r.title)])) === JSON.stringify(byRepo.map((g) => [g.title, g.rows.map((r) => r.title)])), "Back shows the same groups and rows");
    assert(await app.shell.eval(`document.querySelector(".segmented-option[aria-pressed=true]").textContent`) === "By repo", "Back keeps the By repo grouping");
    await app.shot("07-back-to-all-runs");

    // 6. Collapse widens the dashboard view. Open a dashboard page first: the view is hidden over a monitor section.
    await app.clickShellWhenReady("the alpha repository", "#repo-list > li > button", "alpha");
    await until("alpha's dashboard", async () => (await app.dashPath()).startsWith("/p/alpha/"));
    const widthOpen = await until("the dashboard view's width", () => app.dashWidth());
    await app.clickShellWhenReady("the sidebar toggle", "#toggle-sidebar");
    const widthClosed = await until("a wider dashboard view", async () => {
      const w = await app.dashWidth();
      return w > widthOpen ? w : null;
    });
    assert(widthClosed - widthOpen === SIDEBAR_WIDTH, `collapse adds the sidebar's ${SIDEBAR_WIDTH}px (${widthOpen} → ${widthClosed})`);
    await app.shot("08-sidebar-collapsed");
    await app.clickShellWhenReady("the sidebar toggle", "#toggle-sidebar");
    await until("the dashboard view narrows again", async () => (await app.dashWidth()) === widthOpen);

    // 7. The dashboard's theme toggle flips the shell theme.
    const before = await app.shell.eval("document.documentElement.dataset.theme");
    const next = before === "dark" ? "light" : "dark";
    await until("the dashboard's theme buttons", () => app.dash.eval(`!!document.querySelector('[aria-label="Light theme"]')`));
    await app.dash.eval(`document.querySelector('[aria-label="${next === "dark" ? "Dark" : "Light"} theme"]').click()`);
    await until(`the shell turns ${next}`, async () => (await app.shell.eval("document.documentElement.dataset.theme")) === next);
    await app.shot("09-theme-flipped");
    await app.dash.eval(`document.querySelector('[aria-label="${before === "dark" ? "Dark" : "Light"} theme"]').click()`);
    await until(`the shell returns to ${before}`, async () => (await app.shell.eval("document.documentElement.dataset.theme")) === before);

    // 8. Quit: nothing the app did not start may stop.
    await app.quit();
    for (const p of mustSurvive) assert(isAlive(p.pid), `${p.what} (pid ${p.pid}) outlived the app`);
    assert(JSON.parse(readFileSync(join(fx.ndxHome, "hub.pid"), "utf-8")).pid === hubPid, "the hub is the same process after the app quit");
    log("hub, project servers and fixture processes survived quitting");
  } catch (err) {
    await app.shot("failure").catch(() => {});
    throw err;
  } finally {
    app.kill();
  }

  // 9. Relaunch reconnects to the same hub.
  const again = new App(fx, userData, "relaunch");
  await again.launch();
  try {
    await assertSidebar(again);
    await until("the footer names the hub's port", () => again.shell.eval(`document.getElementById("sidebar-footer").textContent.includes("Hub on port ${fx.port}")`));
    await again.clickShellWhenReady("the alpha repository", "#repo-list > li > button", "alpha");
    await assertSignedInWork(again, "alpha");
    await again.shot("10-relaunched");
    await again.quit();
    for (const p of mustSurvive) assert(isAlive(p.pid), `${p.what} (pid ${p.pid}) outlived the relaunched app`);
  } catch (err) {
    await again.shot("failure-relaunch").catch(() => {});
    throw err;
  } finally {
    again.kill();
  }

  // 10. The new look. A native menu can't be pressed from here, so the setting is written where the app remembers it.
  const prefsFile = join(userData, "desktop-state.json");
  const prefs = JSON.parse(readFileSync(prefsFile, "utf-8"));
  assert(prefs.newLook === false, "the new look is off until someone turns it on");
  writeFileSync(prefsFile, JSON.stringify({ ...prefs, newLook: true }));
  const fresh = new App(fx, userData, "new look");
  await fresh.launch();
  try {
    await until("alpha's new pages", () => fresh.dash.eval(`location.pathname === "/p/alpha/app/" && !!document.querySelector(".nx-project")`));
    const size = () => fresh.shell.eval("[window.innerWidth, window.innerHeight].join()");
    await until("the new pages to fill the window", async () => (await fresh.dash.eval("[window.innerWidth, window.innerHeight].join()")) === (await size()));
    assert(await fresh.shell.eval(`getComputedStyle(document.querySelector(".strip")).display === "none"`), "the shell's strip is gone under the page");
    if (process.platform === "darwin") {
      assert(await fresh.dash.eval(`document.querySelector(".nx-title button").getBoundingClientRect().left >= 78`), "the top bar starts right of the traffic lights");
    }
    await fresh.shot("11-new-look");
    await fresh.dash.eval(`document.querySelector(".nx-project > button").click()`);
    await until("the project menu", () =>
      fresh.dash.eval(`(() => {
        const link = [...document.querySelectorAll(".nx-pop a")].find((a) => a.textContent.startsWith("Open the dashboard"));
        link?.click();
        return !!link;
      })()`),
    );
    await until("the dashboard inside the shell again", async () =>
      !(await fresh.dash.eval(`location.pathname.startsWith("/p/alpha/app/")`)) && (await fresh.shell.eval(`!document.body.classList.contains("page-fills")`)));
    await fresh.shot("12-new-look-dashboard");
    await fresh.clickShellWhenReady("the alpha repository", "#repo-list > li > button", "alpha");
    await until("alpha's new pages again", () => fresh.dash.eval(`location.pathname === "/p/alpha/app/"`));
    await fresh.quit();
  } catch (err) {
    await fresh.shot("failure-new-look").catch(() => {});
    throw err;
  } finally {
    fresh.kill();
  }
}

async function main() {
  const root = mkdtempSync(join(realpathSync(tmpdir()), "ndx-desktop-smoke-"));
  const dir = join(root, "fixture");
  const userData = join(root, "user-data");
  let torn = false;
  const teardown = () => {
    if (torn) return;
    torn = true;
    try {
      runFixture("down", `--dir=${dir}`);
    } catch (err) {
      console.error(`[smoke] fixture teardown failed: ${err.message}. Remove ${dir} by hand after \`down\`.`);
      process.exitCode = 1;
    }
    rmSync(root, { recursive: true, force: true });
  };
  process.on("exit", teardown); // last resort: runs even when the event loop drains mid-await
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => { teardown(); process.exit(130); });

  rmSync(OUTPUT, { recursive: true, force: true });
  try {
    log("bringing up the fixture");
    runFixture("up", `--dir=${dir}`);
    const state = JSON.parse(readFileSync(join(dir, "fixture.json"), "utf-8"));
    const token = readFileSync(join(state.ndxHome, "auth.token"), "utf-8").trim();
    await smoke({ ...state, token }, userData);
    log(`PASS — screenshots in ${OUTPUT}`);
  } catch (err) {
    console.error(`[smoke] FAIL — ${redact(err instanceof Error ? err.message : err)}`);
    console.error(`[smoke] screenshots in ${OUTPUT}`);
    process.exitCode = 1;
  } finally {
    teardown();
  }
}

await main();
