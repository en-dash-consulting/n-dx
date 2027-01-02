/**
 * `GET /api/app/state` over plans on disk: what it answers, when it answers
 * 304, and what it says when there is no plan to show.
 *
 * @see src/server/app/routes-app-state.ts
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import type { AppState } from "../../../src/shared/index.js";
import type { ServerContext } from "../../../src/server/types.js";
import { dropAppGroups, keptWorkspaceCount } from "../../../src/server/app/app-groups.js";
import { composePlan } from "../../../src/server/app/state.js";
import { handleAppStateRoute } from "../../../src/server/app/routes-app-state.js";
import { loadPRDSync, refreshPRDCache as replacePRDCopy } from "../../../src/server/prd-io.js";
import { refreshPRDCache } from "../../../src/server/start.js";
import { removeTestDir, startRouteTestServer, type RouteTestServer } from "../../helpers/server-route-test-support.js";

// rex caches the actor for the process; pin it here.
vi.mock("../../../src/server/rex-gateway.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  resolveActor: vi.fn(async () => "Ann Lee <ann@shop.io>"),
}));

// Counted, so a poll can be shown to compose nothing.
vi.mock("../../../src/server/app/state.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../../src/server/app/state.js")>();
  return { ...real, composePlan: vi.fn(real.composePlan) };
});

/** One area with a capability, one change that edits it, one task. */
const FIXTURE = resolve(__dirname, "../../../../rex/tests/fixtures/v2-tree");
const AREA = "a0000000-0000-4000-8000-000000000001";
const CAPABILITY = "a0000000-0000-4000-8000-000000000002";
const CHANGE = "c0000000-0000-4000-8000-000000000001";

let dir: string;
let rexDir: string;
let ctx: ServerContext;
let started: RouteTestServer;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "app-state-route-"));
  rexDir = join(dir, ".rex");
  ctx = { projectDir: dir, svDir: join(dir, ".sourcevision"), rexDir, dev: false };
  started = await startRouteTestServer((req, res) => handleAppStateRoute(req, res, ctx));
});

afterEach(async () => {
  await started.close();
  dropAppGroups(ctx);
  await removeTestDir(dir);
});

function usePlan(): void {
  cpSync(FIXTURE, rexDir, { recursive: true });
  writeFileSync(
    join(rexDir, "product", "checkout", "never-twice.md"),
    '---\nid: "rule-1"\ntype: "constraint"\ntitle: "Never charge twice"\nslug: "never-twice"\nstatement: "An order is charged once."\n---\n',
  );
}

const get = (headers: Record<string, string> = {}) => fetch(`${started.baseUrl}/api/app/state`, { headers });
const answer = async (): Promise<AppState> => {
  const res = await get();
  expect(res.status).toBe(200);
  return (await res.json()) as AppState;
};

/** The code, the AIs and this computer are in every answer: see routes-app-state-care.test.ts. */
const CARE = new Set(["assistant", "running"]);
const planNodes = (state: AppState) => state.nodes.filter((n) => !CARE.has(n.kind));
const planGaps = (state: AppState) => state.gaps.filter((g) => !["code", "usage", "computer"].includes(g.about));

const NOT_SET_UP = { about: "plan", said: "n-dx isn't set up in this project yet. You can do that on its dashboard.", why: "not set up" };
const OLDER = "This project's plan is in an older format that these pages can't show. Its dashboard still shows it.";
function analyze(): void {
  mkdirSync(ctx.svDir, { recursive: true });
  writeFileSync(join(ctx.svDir, "manifest.json"), "{}");
}

describe("GET /api/app/state", () => {
  it("answers with the plan's records as the contract's kinds, and their edges", async () => {
    usePlan();
    const state = await answer();

    const kinds = Object.fromEntries(planNodes(state).map((n) => [n.id, n.kind]));
    const task = state.nodes.find((n) => n.kind === "step")!;
    expect(kinds).toEqual({
      project: "project", [AREA]: "part", [CAPABILITY]: "ability", "rule-1": "rule", [CHANGE]: "request", [task.id]: "step",
    });
    expect(state.nodes[0]!.label).toBe("Fixture shop");
    expect(state.edges).toHaveLength(5);
    expect(state.edges).toEqual(expect.arrayContaining([
      { kind: "ability-of", from: CAPABILITY, to: AREA },
      { kind: "rule-of", from: "rule-1", to: AREA },
      { kind: "about", from: CHANGE, to: AREA },
      { kind: "step-of", from: task.id, to: CHANGE },
      { kind: "builds-with", from: "project", to: "claude" },
    ]));
    expect(planGaps(state)).toEqual([]);
    expect(state).toMatchObject({
      can: ["read", "save", "build-now", "save-files", "my-version-back", "agree", "stop-build", "carry-on", "sort-into"], more: {},
    });
  });

  it("gives the same answer from the server's parsed copy as from the files", async () => {
    usePlan();
    const fromFiles = await answer();
    await refreshPRDCache(rexDir);
    expect((await answer()).version).toBe(fromFiles.version);
  });

  it("answers 304 while nothing changed, and 200 once a task's status does", async () => {
    usePlan();
    await refreshPRDCache(rexDir);
    const first = await get();
    const etag = first.headers.get("etag")!;
    expect(etag).toBe(`"${((await first.json()) as AppState).version}"`);

    for (const tag of [etag, `W/${etag}`, `"other", ${etag}`]) {
      const again = await get({ "If-None-Match": tag });
      expect(again.status).toBe(304);
      expect(again.headers.get("etag")).toBe(etag);
      expect(await again.text()).toBe("");
    }

    const task = (await answer()).nodes.find((n) => n.kind === "step")!;
    const stateFile = join(rexDir, "changes", "add-apple-pay", "state.yaml");
    const other = task.state === "working" ? "completed" : "in_progress";
    writeFileSync(stateFile, `schema: "rex/v2"\nitems:\n  "${task.id}":\n    status: "${other}"\n`);
    await refreshPRDCache(rexDir);

    const changed = await get({ "If-None-Match": etag });
    expect(changed.status).toBe(200);
    const step = ((await changed.json()) as AppState).nodes.find((n) => n.id === task.id)!;
    expect(step.state).not.toBe(task.state);
  });

  it("parses nothing and composes nothing for a poll that finds nothing new", async () => {
    usePlan();
    writeFileSync(join(dir, "package.json"), '{"name":"shop"}');
    await refreshPRDCache(rexDir);
    const etag = (await get()).headers.get("etag")!;
    vi.mocked(composePlan).mockClear();
    const parse = vi.spyOn(JSON, "parse");
    for (let i = 0; i < 3; i++) expect((await get({ "If-None-Match": etag })).status).toBe(304);
    const parsed = parse.mock.calls.length;
    parse.mockRestore();
    expect(parsed).toBe(0);
    expect(composePlan).not.toHaveBeenCalled();
  });

  it("shows a new project name and a rewritten copy in the very next answer", async () => {
    usePlan();
    await refreshPRDCache(rexDir);
    await answer();
    writeFileSync(join(dir, "package.json"), '{"name":"shop","description":"Sells tea."}');
    expect((await answer()).nodes[0]).toMatchObject({ summary: "Sells tea." });

    const copy = loadPRDSync(rexDir)!;
    replacePRDCopy(rexDir, { ...copy, title: "Tea shop" });
    expect((await answer()).nodes[0]!.label).toBe("Tea shop");
  });

  it("keeps one entry for a workspace however often its plan changes, and none once it is dropped", async () => {
    const before = keptWorkspaceCount();
    usePlan();
    await refreshPRDCache(rexDir);
    for (const title of ["One", "Two", "Three"]) {
      replacePRDCopy(rexDir, { ...loadPRDSync(rexDir)!, title });
      await answer();
    }
    expect(keptWorkspaceCount()).toBe(before + 1);
    dropAppGroups(ctx);
    expect(keptWorkspaceCount()).toBe(before);
  });

  it("says a record of the plan could not be read, from the files and from the copy", async () => {
    usePlan();
    writeFileSync(join(rexDir, "product", "checkout", "bad.md"), '---\nid: "bad"\ntype: "capability"\n---\n');
    const said = [{ about: "plan", said: "One record in this project's plan could not be read." }];
    expect(planGaps(await answer())).toEqual(said);
    await refreshPRDCache(rexDir);
    expect(planGaps(await answer())).toEqual(said);
    // A dashboard write replaces the copy with the change layer alone.
    const { product: _product, unread: _unread, ...changeLayer } = loadPRDSync(rexDir)!;
    replacePRDCopy(rexDir, changeLayer);
    expect(planGaps(await answer())).toEqual(said);
  });

  it.each([
    ["nothing of n-dx", () => {}, NOT_SET_UP.said, NOT_SET_UP.why],
    ["an analysis only", analyze, "This project has no plan yet.", "no plan"],
    ["a v1 plan", () => mkdirSync(join(rexDir, "prd_tree"), { recursive: true }), OLDER, "older plan"],
    ["a plan older than that", () => { mkdirSync(rexDir); writeFileSync(join(rexDir, "prd.md"), "# Shop\n"); }, OLDER, "older plan"],
    ["a plan from a newer n-dx", () => {
      usePlan();
      const index = join(rexDir, "product", "index.md");
      writeFileSync(index, readFileSync(index, "utf-8").replace("rex/v2", "rex/v9"));
    }, "This project's plan could not be read."],
  ])("answers 200 with a gap for %s", async (_, arrange, said, why?: string) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    arrange();
    const state = await answer();
    warn.mockRestore();
    expect(planGaps(state)).toEqual([{ about: "plan", said, ...(why ? { why } : {}) }]);
    expect(planNodes(state).map((n) => n.kind)).toEqual(["project"]);
  });

  it("notices that a project was set up, and that it got a plan", async () => {
    expect(planGaps(await answer())).toEqual([NOT_SET_UP]);
    analyze();
    expect(planGaps(await answer())).toMatchObject([{ why: "no plan" }]);
    usePlan();
    expect(planGaps(await answer())).toEqual([]);
  });

  it("calls nothing missing from a plan without an analysis", async () => {
    usePlan();
    const state = await answer();
    expect(planGaps(state)).toEqual([]);
    expect(state.can).toContain("save");
  });

  it("offers to build what is saved in a plan with nothing in it, and calls nothing missing from it", async () => {
    usePlan();
    rmSync(join(rexDir, "changes"), { recursive: true });
    rmSync(join(rexDir, "product", "checkout"), { recursive: true });
    const state = await answer();
    expect(state.can).toEqual(["read", "save", "build-now", "save-files", "my-version-back"]);
    expect(planGaps(state)).toEqual([]);
    expect(planNodes(state).map((n) => n.kind)).toEqual(["project"]);
  });

  it("leaves every other method and path to the next route", async () => {
    expect((await fetch(`${started.baseUrl}/api/app/state`, { method: "POST" })).status).toBe(404);
    expect((await fetch(`${started.baseUrl}/api/app/states`)).status).toBe(404);
  });
});
