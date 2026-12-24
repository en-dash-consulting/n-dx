import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { EventEmitter } from "node:events";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createApp } from "../src/server.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", ".test-tmp");

export function tmpProject() {
  mkdirSync(ROOT, { recursive: true });
  const dir = mkdtempSync(join(ROOT, "p-"));
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

/** An in-memory stand-in for `ndx`: just enough of rex add/update/status. */
export function fakeRunner(dir) {
  const items = [];
  let n = 0;
  const flag = (args, name) => args.filter((a) => a.startsWith(`--${name}=`)).map((a) => a.slice(name.length + 3));
  return {
    items,
    cwd: dir,
    command: () => ({ cmd: process.execPath, args: [] }),
    async readJson(args) {
      if (args[0] === "status") return { items: items.map((i) => ({ ...i })) };
      if (args[0] === "rex" && args[1] === "add") return { changes: [{ summary: "Tidy summary", shortTitle: "Tidy" }] };
      throw new Error(`unexpected read ${args.join(" ")}`);
    },
    async write(args) {
      if (args[1] === "add") {
        const item = { id: `id-${++n}-abcdef`, status: "pending", type: "change", title: flag(args, "title")[0], createdAt: new Date(1000 + n).toISOString(), priority: flag(args, "priority")[0], summary: flag(args, "summary")[0], acceptanceCriteria: flag(args, "criterion") };
        items.push(item);
        return { id: item.id };
      }
      if (args[1] === "update") {
        const item = items.find((i) => i.id === args[2]);
        if (!item) throw new Error("no such item");
        for (const a of args.slice(3)) {
          const m = a.match(/^--([a-z-]+)=(.*)$/s);
          if (!m) continue;
          const [, k, v] = m;
          if (k === "title") item.title = v;
          if (k === "summary") item.summary = v;
          if (k === "priority") item.priority = v;
          if (k === "status") item.status = v;
          if (k === "prioritized") item.prioritized = v === "true";
        }
        const crit = flag(args, "criterion");
        if (args.some((a) => a.startsWith("--criterion="))) item.acceptanceCriteria = crit.filter(Boolean);
        return item;
      }
      throw new Error(`unexpected write ${args.join(" ")}`);
    },
  };
}

export function fakeSpawn(runner, { complete = true } = {}) {
  return (cmd, args) => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = () => setImmediate(() => child.emit("close", null));
    const id = args.find((a) => a.startsWith("--task=")).slice(7);
    setImmediate(() => {
      child.stdout.emit("data", "working\n");
      if (complete) runner.items.find((i) => i.id === id).status = "completed";
      child.emit("close", complete ? 0 : 1);
    });
    return child;
  };
}

export async function call(app, token, method, path, body, port = 4000) {
  const chunks = body === undefined ? [] : [Buffer.from(JSON.stringify(body))];
  const req = Object.assign(
    (async function* () { yield* chunks; })(),
    { method, url: path, headers: { host: `127.0.0.1:${port}`, "x-simple-token": token, ...(body === undefined ? {} : { "content-type": "application/json" }) } },
  );
  let status; let text = "";
  const res = { writeHead: (s) => { status = s; }, end: (t) => { text = String(t ?? ""); } };
  await app(req, res, port);
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status, text, json };
}

export { createApp };
