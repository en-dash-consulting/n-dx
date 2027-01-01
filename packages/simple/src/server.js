import { createServer } from "node:http";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRunner } from "./ndx.js";
import { createStore } from "./store.js";
import { createBuilder, MAX_PER_ROUND } from "./build.js";
import { detectTestCommand } from "./testcmd.js";
import { PRIORITIES, shippedMarkdown, titleFrom, visibleItems } from "./model.js";

const PUBLIC = join(dirname(fileURLToPath(import.meta.url)), "..", "public");
const STATIC = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/app.js": ["app.js", "text/javascript; charset=utf-8"],
  "/vague.js": ["vague.js", "text/javascript; charset=utf-8"],
  "/style.css": ["style.css", "text/css; charset=utf-8"],
};
const ID = /^[0-9A-Za-z-]{6,64}$/;

class BadRequest extends Error {}

function str(v, max, name, { required = false } = {}) {
  if (v === undefined || v === null || v === "") {
    if (required) throw new BadRequest(`${name} is required.`);
    return "";
  }
  if (typeof v !== "string") throw new BadRequest(`${name} must be text.`);
  const t = v.trim();
  if (t.length > max) throw new BadRequest(`${name} is too long.`);
  if (required && !t) throw new BadRequest(`${name} is required.`);
  return t;
}
function list(v, name) {
  if (v === undefined) return undefined;
  if (!Array.isArray(v) || v.length > 20) throw new BadRequest(`${name} must be a short list.`);
  return v.map((x) => str(x, 300, name)).filter(Boolean);
}
function prio(v) {
  if (v === undefined) return undefined;
  if (!PRIORITIES.includes(v)) throw new BadRequest("Unknown priority.");
  return v;
}
function id(v) {
  if (typeof v !== "string" || !ID.test(v)) throw new BadRequest("Unknown item.");
  return v;
}

export function createApp({ projectDir, token, runner = createRunner({ cwd: projectDir }), spawnFn, detectTests = detectTestCommand }) {
  const store = createStore(projectDir);
  const undo = [];
  const pushUndo = (label, fn) => { undo.push({ label, fn }); if (undo.length > 20) undo.shift(); };

  async function rawItems() {
    const doc = await runner.readJson(["status", "--format=json", "--all", "."]);
    return doc.items ?? [];
  }
  const getItem = async (itemId) => (await rawItems()).find((i) => i.id === itemId) ?? null;
  const builder = createBuilder({ runner, cwd: projectDir, getItem, spawnFn });

  async function state() {
    const items = visibleItems(await rawItems(), store.reviewed);
    return {
      project: basename(projectDir),
      items,
      round: store.round.filter((r) => items.some((i) => i.id === r && i.stage !== "done")),
      build: builder.status(),
      undo: undo.length ? undo[undo.length - 1].label : null,
      maxPerRound: MAX_PER_ROUND,
    };
  }

  async function updateItem(itemId, patch) {
    const before = await getItem(itemId);
    if (!before) throw new BadRequest("Unknown item.");
    const args = ["rex", "update", itemId, "--format=json"];
    const prev = ["rex", "update", itemId, "--format=json"];
    if (patch.title !== undefined) { args.push(`--title=${patch.title}`); prev.push(`--title=${before.title}`); }
    if (patch.summary !== undefined) { args.push(`--summary=${patch.summary}`); prev.push(`--summary=${before.summary ?? ""}`); }
    if (patch.priority !== undefined) { args.push(`--priority=${patch.priority}`); prev.push(`--priority=${before.priority ?? "medium"}`); }
    if (patch.starred !== undefined) { args.push(`--prioritized=${patch.starred}`); prev.push(`--prioritized=${Boolean(before.prioritized)}`); }
    if (patch.criteria !== undefined) {
      const mk = (c) => (c.length ? c.map((x) => `--criterion=${x}`) : ["--criterion="]);
      args.push(...mk(patch.criteria));
      prev.push(...mk(before.acceptanceCriteria ?? []));
    }
    if (patch.status !== undefined) { args.push(`--status=${patch.status}`, "--force"); prev.push(`--status=${before.status}`, "--force"); }
    if (args.length === 4) return;
    args.push(".");
    prev.push(".");
    await runner.write(args);
    pushUndo(`Undo change to "${before.title}"`, () => runner.write(prev));
  }

  const routes = {
    "GET /api/state": () => state(),

    async "POST /api/ideas"(b) {
      const title = str(b.title, 200, "Title", { required: true });
      const args = ["rex", "add", "change", `--title=${title}`, "--format=json", "--no-short-title"];
      const summary = str(b.summary, 2000, "Summary");
      if (summary) args.push(`--summary=${summary}`);
      const priority = prio(b.priority) ?? "medium";
      args.push(`--priority=${priority}`);
      for (const c of list(b.criteria, "Done when") ?? []) args.push(`--criterion=${c}`);
      args.push("--source=ndx-simple", ".");
      const out = await runner.write(args);
      if (!out.id) throw new Error("n-dx did not return the new item.");
      pushUndo(`Undo adding "${title}"`, () => runner.write(["rex", "update", out.id, "--status=deleted", "--force", "."]));
      return { id: out.id };
    },

    async "POST /api/polish"(b) {
      const text = str(b.text, 4000, "Idea", { required: true });
      try {
        const out = await runner.readJson(["rex", "add", text, "--summarize", "--format=json", "."], { timeout: 60_000 });
        const c = out.changes?.[0] ?? {};
        return { summary: c.summary ?? null, title: c.shortTitle ?? null };
      } catch (e) {
        return { summary: null, title: null, unavailable: true };
      }
    },

    async "POST /api/title"(b) { return { title: titleFrom(str(b.text, 4000, "Idea", { required: true })) }; },

    async "POST /api/items/update"(b) {
      const patch = {
        title: b.title === undefined ? undefined : str(b.title, 200, "Title", { required: true }),
        summary: b.summary === undefined ? undefined : str(b.summary, 2000, "Summary"),
        priority: prio(b.priority),
        starred: b.starred === undefined ? undefined : Boolean(b.starred),
        criteria: list(b.criteria, "Done when"),
      };
      await updateItem(id(b.id), patch);
      return {};
    },

    async "POST /api/round"(b) {
      if (!Array.isArray(b.ids) || b.ids.length > 50) throw new BadRequest("Bad selection.");
      store.setRound(b.ids.map(id));
      return {};
    },

    async "GET /api/preflight"() { return { ...(await builder.preflight()), testCommand: await detectTests(projectDir) }; },

    async "POST /api/build"(b) {
      if (!Array.isArray(b.ids)) throw new BadRequest("Pick items to build.");
      const ids = b.ids.map(id);
      const skipTestGate = b.skipTestGate === true;
      if (!skipTestGate && !(await detectTests(projectDir)).found) {
        throw new BadRequest("No test command found for this project. n-dx would run the whole build and then refuse to save it. Add a test command, or choose to build without a test check.");
      }
      try { await builder.start(ids, { skipTestGate }); } catch (e) { throw new BadRequest(e.message); }
      return {};
    },
    async "POST /api/build/stop"() { builder.stop(); return {}; },
    async "POST /api/build/clear"() { builder.clear(); return {}; },

    async "POST /api/review"(b) {
      const itemId = id(b.id);
      if (b.decision === "accept") {
        store.setReviewed(itemId, "accepted");
      } else if (b.decision === "changes") {
        const note = str(b.note, 300, "What should change", { required: true });
        const item = await getItem(itemId);
        if (!item) throw new BadRequest("Unknown item.");
        await updateItem(itemId, { criteria: [...(item.acceptanceCriteria ?? []), note] });
        await runner.write(["rex", "update", itemId, "--status=pending", "--force", "."]);
        store.setReviewed(itemId, null);
        store.setRound([...new Set([...store.round, itemId])]);
      } else throw new BadRequest("Unknown decision.");
      return {};
    },

    async "POST /api/retry"(b) {
      const itemId = id(b.id);
      await runner.write(["rex", "update", itemId, "--status=pending", "--force", "."]);
      store.setRound([...new Set([...store.round, itemId])]);
      return {};
    },

    async "POST /api/undo"() {
      const last = undo.pop();
      if (!last) throw new BadRequest("Nothing to undo.");
      await last.fn();
      return {};
    },
  };

  function authed(req, url) {
    if (url.pathname.startsWith("/api/") === false) return true;
    const got = Buffer.from(String(req.headers["x-simple-token"] ?? ""));
    const want = Buffer.from(token);
    return got.length === want.length && timingSafeEqual(got, want);
  }

  async function body(req) {
    const chunks = [];
    let size = 0;
    for await (const c of req) {
      size += c.length;
      if (size > 100_000) throw new BadRequest("Request too large.");
      chunks.push(c);
    }
    if (!chunks.length) return {};
    try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { throw new BadRequest("Bad request."); }
  }

  return async function handle(req, res, port) {
    const send = (code, type, text, extra = {}) => {
      res.writeHead(code, { "Content-Type": type, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'self'; style-src 'self' 'unsafe-inline'", ...extra });
      res.end(text);
    };
    const json = (code, obj) => send(code, "application/json", JSON.stringify(obj));
    try {
      const host = String(req.headers.host ?? "");
      if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) return send(403, "text/plain", "Forbidden");
      const url = new URL(req.url, `http://${host}`);
      if (req.method === "GET" && STATIC[url.pathname]) {
        const [file, type] = STATIC[url.pathname];
        return send(200, type, readFileSync(join(PUBLIC, file)));
      }
      if (!url.pathname.startsWith("/api/")) return send(404, "text/plain", "Not found");
      if (!authed(req, url)) return json(401, { error: "Open the link printed in the terminal." });
      if (req.method === "GET" && url.pathname === "/api/shipped.md") {
        const md = shippedMarkdown(visibleItems(await rawItems(), store.reviewed), basename(projectDir));
        return send(200, "text/markdown; charset=utf-8", md, { "Content-Disposition": 'attachment; filename="what-shipped.md"' });
      }
      const route = routes[`${req.method} ${url.pathname}`];
      if (!route) return json(404, { error: "Not found" });
      if (req.method === "POST" && !String(req.headers["content-type"] ?? "").startsWith("application/json")) return json(415, { error: "Expected JSON." });
      const result = await route(req.method === "POST" ? await body(req) : {});
      return json(200, result);
    } catch (e) {
      if (e instanceof BadRequest) return json(400, { error: e.message });
      return json(500, { error: e.message || "Something went wrong." });
    }
  };
}

export function startServer({ projectDir, port = 0, runner, spawnFn }) {
  const token = randomBytes(24).toString("hex");
  const app = createApp({ projectDir, token, runner, spawnFn });
  const server = createServer((req, res) => app(req, res, server.address().port));
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      const p = server.address().port;
      resolve({ server, token, port: p, url: `http://127.0.0.1:${p}/#t=${token}` });
    });
  });
}
