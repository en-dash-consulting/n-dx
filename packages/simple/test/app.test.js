import { test } from "node:test";
import assert from "node:assert/strict";
import { vagueHint } from "../public/vague.js";
import { stageOf, sortItems, titleFrom, shippedMarkdown, simplify } from "../src/model.js";
import { tmpProject, fakeRunner, fakeSpawn, call, createApp } from "./helpers.js";

test("vague criteria are flagged, checkable ones are not", () => {
  assert.match(vagueHint("works well"), /more/);
  assert.match(vagueHint("The export works well for everyone"), /works well/);
  assert.equal(vagueHint("A manager clicks Export and gets an Excel file"), null);
  assert.equal(vagueHint(""), null);
});

test("stages follow status and criteria", () => {
  assert.equal(stageOf({ status: "pending" }), "idea");
  assert.equal(stageOf({ status: "pending", acceptanceCriteria: ["x"] }), "ready");
  assert.equal(stageOf({ status: "in_progress" }), "building");
  assert.equal(stageOf({ status: "completed" }), "done");
  assert.equal(stageOf({ status: "failing" }), "attention");
});

test("items sort by top pick, then priority", () => {
  const a = simplify({ id: "a", title: "a", priority: "low", createdAt: "2" });
  const b = simplify({ id: "b", title: "b", priority: "critical", createdAt: "1" });
  const c = simplify({ id: "c", title: "c", priority: "low", prioritized: true, createdAt: "0" });
  assert.deepEqual(sortItems([a, b, c]).map((i) => i.id), ["c", "b", "a"]);
});

test("titles come from the first sentence", () => {
  assert.equal(titleFrom("Export a PDF. It should be fast."), "Export a PDF");
  assert.ok(titleFrom("x".repeat(200)).length <= 80);
});

test("what shipped lists accepted items only", () => {
  const md = shippedMarkdown([
    { stage: "done", reviewed: "accepted", title: "A", summary: "", criteria: ["c1"] },
    { stage: "done", reviewed: null, title: "B", summary: "", criteria: [] },
  ], "proj");
  assert.match(md, /## A/);
  assert.doesNotMatch(md, /## B/);
});

function setup(opts) {
  const p = tmpProject();
  const runner = fakeRunner(p.dir);
  const app = createApp({ projectDir: p.dir, token: "tok", runner, spawnFn: opts?.spawn?.(runner), detectTests: opts?.detectTests ?? (async () => ({ found: true, source: "test" })) });
  return { ...p, runner, app, c: (m, path, b) => call(app, "tok", m, path, b) };
}

test("requests need the token and a local host", async () => {
  const s = setup();
  try {
    assert.equal((await call(s.app, "wrong", "GET", "/api/state")).status, 401);
    const req = Object.assign((async function* () {})(), { method: "GET", url: "/", headers: { host: "evil.example:4000" } });
    let status; await s.app(req, { writeHead: (c) => { status = c; }, end() {} }, 4000);
    assert.equal(status, 403);
  } finally { s.cleanup(); }
});

test("add, edit, undo", async () => {
  const s = setup();
  try {
    const add = await s.c("POST", "/api/ideas", { title: "Reset password", priority: "high", criteria: ["A user gets a reset link"] });
    assert.equal(add.status, 200);
    let st = (await s.c("GET", "/api/state")).json;
    assert.equal(st.items[0].stage, "ready");
    await s.c("POST", "/api/items/update", { id: add.json.id, criteria: [] });
    st = (await s.c("GET", "/api/state")).json;
    assert.equal(st.items[0].stage, "idea");
    await s.c("POST", "/api/undo", {});
    st = (await s.c("GET", "/api/state")).json;
    assert.deepEqual(st.items[0].criteria, ["A user gets a reset link"]);
  } finally { s.cleanup(); }
});

test("bad input is refused", async () => {
  const s = setup();
  try {
    assert.equal((await s.c("POST", "/api/ideas", { title: "" })).status, 400);
    assert.equal((await s.c("POST", "/api/ideas", { title: "x", priority: "urgent" })).status, 400);
    assert.equal((await s.c("POST", "/api/items/update", { id: "--force" })).status, 400);
    assert.equal((await s.c("POST", "/api/round", { ids: "nope" })).status, 400);
  } finally { s.cleanup(); }
});

test("an item without Done when cannot be built", async () => {
  const s = setup({ spawn: (r) => fakeSpawn(r) });
  try {
    const add = await s.c("POST", "/api/ideas", { title: "No criteria" });
    const res = await s.c("POST", "/api/build", { ids: [add.json.id] });
    assert.equal(res.status, 400);
    assert.match(res.json.error, /Done when/);
  } finally { s.cleanup(); }
});

test("build runs items in order, then review accepts or sends back", async () => {
  const s = setup({ spawn: (r) => fakeSpawn(r) });
  try {
    const a = (await s.c("POST", "/api/ideas", { title: "A", criteria: ["A person sees the thing"] })).json.id;
    const b = (await s.c("POST", "/api/ideas", { title: "B", criteria: ["A person sees the other thing"] })).json.id;
    assert.equal((await s.c("POST", "/api/build", { ids: [a, b] })).status, 200);
    for (let i = 0; i < 50; i++) {
      if (!(await s.c("GET", "/api/state")).json.build.running) break;
      await new Promise((r) => setTimeout(r, 20));
    }
    const st = (await s.c("GET", "/api/state")).json;
    assert.equal(st.build.results[a].state, "done");
    assert.equal(st.build.results[b].state, "done");
    assert.equal(st.items.every((i) => i.stage === "done" && !i.reviewed), true);

    await s.c("POST", "/api/review", { id: a, decision: "accept" });
    await s.c("POST", "/api/review", { id: b, decision: "changes", note: "It should also email the manager" });
    const after = (await s.c("GET", "/api/state")).json;
    const A = after.items.find((i) => i.id === a); const B = after.items.find((i) => i.id === b);
    assert.equal(A.reviewed, "accepted");
    assert.equal(B.stage, "ready");
    assert.equal(B.criteria.at(-1), "It should also email the manager");
    assert.ok(after.round.includes(b));
  } finally { s.cleanup(); }
});

test("a build that does not finish the item is reported as needing attention", async () => {
  const s = setup({ spawn: (r) => fakeSpawn(r, { complete: false }) });
  try {
    const a = (await s.c("POST", "/api/ideas", { title: "A", criteria: ["A person sees the thing"] })).json.id;
    await s.c("POST", "/api/build", { ids: [a] });
    for (let i = 0; i < 50; i++) {
      if (!(await s.c("GET", "/api/state")).json.build.running) break;
      await new Promise((r) => setTimeout(r, 20));
    }
    const st = (await s.c("GET", "/api/state")).json;
    assert.equal(st.build.results[a].state, "failed");
    assert.ok(st.build.results[a].error);
  } finally { s.cleanup(); }
});

test("at most five items per round", async () => {
  const s = setup({ spawn: (r) => fakeSpawn(r) });
  try {
    const ids = [];
    for (let i = 0; i < 6; i++) ids.push((await s.c("POST", "/api/ideas", { title: `T${i}`, criteria: ["A person sees something"] })).json.id);
    const res = await s.c("POST", "/api/build", { ids });
    assert.equal(res.status, 400);
    assert.match(res.json.error, /at most 5/);
  } finally { s.cleanup(); }
});

test("a project with no test command cannot start a build unless the check is skipped", async () => {
  const spawned = [];
  const s = setup({
    detectTests: async () => ({ found: false, source: null }),
    spawn: (r) => (cmd, args) => { spawned.push(args); return fakeSpawn(r)(cmd, args); },
  });
  try {
    const add = await s.c("POST", "/api/ideas", { title: "Needs tests", criteria: ["A visitor sees a hello page"] });
    const pre = await s.c("GET", "/api/preflight");
    assert.equal(pre.json.testCommand.found, false);
    const refused = await s.c("POST", "/api/build", { ids: [add.json.id] });
    assert.equal(refused.status, 400);
    assert.match(refused.json.error, /No test command/);
    assert.equal(spawned.length, 0);
    const ok = await s.c("POST", "/api/build", { ids: [add.json.id], skipTestGate: true });
    assert.equal(ok.status, 200);
    for (let i = 0; i < 50; i++) {
      if (!(await s.c("GET", "/api/state")).json.build.running) break;
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.ok(spawned[0].includes("--skip-test-gate"));
  } finally { s.cleanup(); }
});
