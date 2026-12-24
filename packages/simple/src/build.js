// Runs `ndx work --task=<id>` one item at a time and reports plain status.
import { execFile, spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const MAX_PER_ROUND = 5;

function git(cwd, args) {
  return new Promise((resolve) =>
    execFile("git", args, { cwd, timeout: 15_000 }, (err, stdout) => resolve(err ? "" : String(stdout).trim())),
  );
}

function runsDir(cwd) {
  for (const p of [join(cwd, ".ndx", "hench", "runs"), join(cwd, ".hench", "runs")]) if (existsSync(p)) return p;
  return null;
}

/** Newest run record for a task, or null. */
export function latestRun(cwd, taskId) {
  const dir = runsDir(cwd);
  if (!dir) return null;
  let best = null;
  for (const f of readdirSync(dir)) {
    if (!f.endsWith(".json")) continue;
    try {
      const r = JSON.parse(readFileSync(join(dir, f), "utf8"));
      if (r.taskId === taskId && (!best || String(r.startedAt) > String(best.startedAt))) best = r;
    } catch {}
  }
  return best;
}

export function createBuilder({ runner, cwd, getItem, spawnFn = spawn }) {
  const s = { running: false, queue: [], current: null, results: {}, log: [], startedAt: null, stopRequested: false };
  let child = null;

  const note = (line) => { s.log.push(line); if (s.log.length > 200) s.log.shift(); };

  async function preflight() {
    const branch = (await git(cwd, ["rev-parse", "--abbrev-ref", "HEAD"])) || "unknown";
    const dirty = (await git(cwd, ["status", "--porcelain"]))
      .split("\n").filter((l) => l && !/\s\.ndx\//.test(l)).length;
    return { branch, uncommittedFiles: dirty };
  }

  function runOne(id, skipTestGate) {
    return new Promise((resolve) => {
      const { cmd, args } = runner.command();
      child = spawnFn(cmd, [...args, "work", `--task=${id}`, "--yes", ...(skipTestGate ? ["--skip-test-gate"] : []), "."], { cwd, env: process.env, stdio: ["ignore", "pipe", "pipe"] });
      const onData = (d) => String(d).split("\n").forEach((l) => l.trim() && note(l.slice(0, 300)));
      child.stdout.on("data", onData);
      child.stderr.on("data", onData);
      child.on("error", (e) => { note(`Could not start: ${e.message}`); resolve(1); });
      child.on("close", (code) => { child = null; resolve(code ?? 1); });
    });
  }

  async function loop(skipTestGate) {
    while (s.queue.length && !s.stopRequested) {
      const id = s.queue.shift();
      s.current = id;
      const before = await git(cwd, ["rev-parse", "HEAD"]);
      s.results[id] = { state: "working", startedAt: new Date().toISOString() };
      const code = await runOne(id, skipTestGate);
      const after = await git(cwd, ["rev-parse", "HEAD"]);
      const files = before && after && before !== after
        ? (await git(cwd, ["diff", "--name-only", `${before}..${after}`])).split("\n").filter((f) => f && !f.startsWith(".ndx/"))
        : [];
      const run = latestRun(cwd, id);
      const item = await getItem(id).catch(() => null);
      const finished = item?.status === "completed";
      s.results[id] = {
        ...s.results[id],
        state: s.stopRequested ? "stopped" : finished ? "done" : "failed",
        finishedAt: new Date().toISOString(),
        summary: run?.summary ?? null,
        error: finished ? null : run?.error ?? (code ? `n-dx exited with code ${code}` : "The build did not finish this item."),
        files,
      };
    }
    for (const id of s.queue) s.results[id] = { state: "stopped" };
    s.queue = [];
    s.current = null;
    s.running = false;
  }

  return {
    preflight,
    async start(ids, { skipTestGate = false } = {}) {
      if (s.running) throw new Error("A build is already running.");
      if (!ids.length) throw new Error("Pick at least one item.");
      if (ids.length > MAX_PER_ROUND) throw new Error(`Build at most ${MAX_PER_ROUND} items per round.`);
      for (const id of ids) {
        const item = await getItem(id);
        if (!item) throw new Error("An item no longer exists.");
        if (!(item.acceptanceCriteria ?? []).length) throw new Error(`"${item.title}" needs at least one "Done when" line first.`);
      }
      Object.assign(s, { running: true, queue: [...ids], current: null, results: Object.fromEntries(ids.map((i) => [i, { state: "waiting" }])), log: [], startedAt: new Date().toISOString(), stopRequested: false });
      loop(skipTestGate);
    },
    clear() {
      if (s.running) return;
      s.results = {}; s.log = []; s.startedAt = null;
    },
    stop() {
      if (!s.running) return;
      s.stopRequested = true;
      if (child) child.kill("SIGTERM");
    },
    status() {
      const run = s.current ? latestRun(cwd, s.current) : null;
      return {
        running: s.running,
        current: s.current,
        queue: s.queue,
        results: s.results,
        startedAt: s.startedAt,
        step: run && run.status === "running" ? run.turns : null,
        log: s.log.slice(-30),
      };
    },
  };
}
