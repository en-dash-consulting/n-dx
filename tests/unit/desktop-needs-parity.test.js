/**
 * The number on the desktop app's Dock icon is what the pages list under
 * "Needs you". Neither package imports the other, so the rule is written twice:
 * packages/app/src/ui/needs.ts (with model.ts) for the pages and
 * packages/desktop/src/shared/waiting.ts for the number and where a
 * notification leads. This gives both the same answers.
 *
 * The page also tells the window when the Guide covers it, and the window can
 * ask for it to be uncovered. The names they use are written twice too.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { fixture } from "../../packages/app/src/source/fixture.ts";
import { storeOf } from "../../packages/app/src/source/store.ts";
import { read } from "../../packages/app/src/ui/model.ts";
import { needs } from "../../packages/app/src/ui/needs.ts";
import { needsOf, parseAppAnswer, takeAnswer } from "../../packages/desktop/src/shared/waiting.ts";

const byId = (a, b) => a.id.localeCompare(b.id);
const onPages = async (state) => needs(read(await storeOf(state), { ...state, heardAt: 0 })).map(({ id, to }) => ({ id, page: to })).sort(byId);
const onDock = (state) => needsOf(parseAppAnswer(state)).map(({ id, page }) => ({ id, page: decodeURIComponent(page) })).sort(byId);

/** The app's invented project with some records changed, and others added. */
const changed = (fields, nodes = [], edges = []) => ({
  ...fixture,
  nodes: [...fixture.nodes.map((n) => ({ ...n, ...fields[n.id] })), ...nodes],
  edges: [...fixture.edges, ...edges],
});
const TROUBLE = { trouble: "The build stopped." };
const run = (id, fields) => ({ id, kind: "run", label: "Build", took: "so far", ...fields });

/** Each with an entry it must hold, or one it must not, so that two empty lists can't agree. */
const CASES = [
  ["the invented project", {}, "try-distance"],
  ["a build that failed and is back in line", { export: TROUBLE }, "stuck-export"],
  ["a build that went quiet", { photos: TROUBLE }, "stuck-photos"],
  ["a result with something wrong", { distance: TROUBLE }, "try-distance"],
  ["a question about a request that went wrong", { sharing: TROUBLE }, "ask-sharing"],
  ["an idea that went wrong", { sharing: { ...TROUBLE, question: undefined } }, "stuck-sharing"],
  ["a kept and a set-aside request with trouble", { weather: TROUBLE, export: { ...TROUBLE, stage: "out" } }, "try-distance", "stuck-export"],
  ["a build on another computer", { photos: { ...TROUBLE, elsewhere: true } }, "try-distance", "stuck-photos"],
  ["a build on another computer while the AI here is signed out", { photos: { ...TROUBLE, elsewhere: true }, claude: { state: "signed out" } }, "claude"],
  ["an AI signed out with a build that waits for it", { claude: { state: "signed out" } }, "claude"],
  ["an AI signed out that nothing waits for", {}, "codex"],
  ["an AI at its limit with a build that waits for it", { claude: { state: "at its limit" } }, "claude"],
  ["an AI at its limit that nothing waits for", { codex: { state: "at its limit" } }, "try-distance", "codex"],
  ["an AI that is not here", { codex: { state: "not here" } }, "try-distance", "codex"],
  ["a plan used up", { claude: { used: 1 } }, "limit"],
  ["a plan used up last week", { claude: { used: 1, resets: "2026-06-17T09:00:00Z" } }, "try-distance", "limit"],
  ["a plan used up by an AI at its limit", { claude: { used: 1, state: "at its limit" } }, "claude", "limit"],
  [
    "a plan used up with nothing left to build",
    { claude: { used: 1 }, photos: { stage: "kept" }, search: { holder: "Bo" }, export: { stage: "kept" } }, "try-distance", "limit",
  ],
];

it("names a covered page alike in the pages and in the window's preload", () => {
  const read = (path) => readFileSync(new URL(`../../packages/${path}`, import.meta.url), "utf-8");
  const pages = read("app/src/frame.ts"), preload = read("desktop/src/preload/dashboard.cts");
  for (const name of ["data-page-covered", "ndx-uncover-page"]) {
    expect(pages).toContain(`"${name}"`);
    expect(preload).toContain(`"${name}"`);
  }
});

describe("what waits for the person", () => {
  it.each(CASES)("is the same on the Dock and the pages: %s", async (_name, fields, has, hasNot) => {
    const state = changed(fields), listed = await onPages(state);
    expect(onDock(state)).toEqual(listed);
    const ids = listed.map((n) => n.id);
    expect(ids).toContain(has);
    if (hasNot) expect(ids).not.toContain(hasNot);
  });

  it("goes by the newest build of a request, and by the AI that build uses", async () => {
    const builds = [run("old", { state: "waiting", startedAt: "2026-06-17T08:00:00Z" }), run("new", { state: "waiting", startedAt: "2026-06-17T09:39:00Z" })];
    const links = [{ kind: "run-of", from: "old", to: "photos" }, { kind: "run-of", from: "new", to: "photos" }, { kind: "run-by", from: "new", to: "codex" }];
    const state = changed({ codex: { state: "at its limit" } }, builds, links), listed = await onPages(state);
    expect(listed.map((n) => n.id)).toContain("codex");
    expect(onDock(state)).toEqual(listed);
  });

  it("counts a request that is in no part as one that can't be built yet, on both sides", async () => {
    const spent = { photos: { stage: "kept" }, claude: { used: 1 } }, whole = changed(spent);
    // The plan has no turn for one that is in no part.
    const noPart = ({ turn, ...n }) => (turn === undefined ? n : { ...n, held: "no part" });
    const loose = { ...whole, nodes: whole.nodes.map(noPart), edges: whole.edges.filter((e) => e.kind !== "about") }, listed = await onPages(loose);
    expect(listed.map((n) => n.id)).not.toContain("limit");
    expect(onDock(loose)).toEqual(listed);
    // With no parts at all there is nowhere to put it, so it can be built.
    const nodes = whole.nodes.filter((n) => n.kind !== "part"), there = new Set(nodes.map((n) => n.id));
    const bare = { nodes, edges: loose.edges.filter((e) => there.has(e.from) && there.has(e.to)) };
    const all = await onPages({ ...loose, ...bare });
    expect(all.map((n) => n.id)).toContain("limit");
    expect(onDock({ ...loose, ...bare })).toEqual(all);
  });

  it("has no build wait for an AI that nobody recorded for it", async () => {
    const builds = [run("unknown", { state: "working", startedAt: "2026-06-17T09:39:00Z" })];
    const limited = { claude: { state: "at its limit" } }, link = { kind: "run-of", from: "unknown", to: "photos" };
    const state = changed(limited, builds, [link]), listed = await onPages(state);
    expect(listed.map((n) => n.id)).not.toContain("claude");
    expect(onDock(state)).toEqual(listed);
    // A request that has no build yet will be built by the project's own AI.
    const queued = { ...state, edges: state.edges.filter((e) => e.kind !== "run-of") }, waits = await onPages(queued);
    expect(waits.map((n) => n.id)).toContain("claude");
    expect(onDock(queued)).toEqual(waits);
  });

  it("starts nothing that waits for another request, on either side", async () => {
    const done = { photos: { stage: "kept" }, claude: { used: 1 }, export: { stage: "kept" } };
    const state = changed(done, [], [{ kind: "after", from: "search", to: "distance" }]), listed = await onPages(state);
    expect(listed.map((n) => n.id)).not.toContain("limit");
    expect(onDock(state)).toEqual(listed);
  });

  it.each([
    ["has no turn", { turn: undefined, held: "put off" }],
    ["is marked as blocked", { turn: undefined, held: "blocked" }],
    ["failed too often", { turn: undefined, held: "failed", stuck: true, trouble: "The build stopped." }],
  ])("starts nothing that %s, on either side", async (_why, fields) => {
    const idle = { photos: { stage: "kept" }, claude: { used: 1 }, export: { stage: "kept" } };
    // In line it would be started, so there the used-up plan matters.
    const inLine = changed(idle), waits = await onPages(inLine);
    expect(waits.map((n) => n.id)).toContain("limit");
    expect(onDock(inLine)).toEqual(waits);
    const state = changed({ ...idle, search: fields }), listed = await onPages(state);
    expect(listed.map((n) => n.id)).not.toContain("limit");
    expect(onDock(state)).toEqual(listed);
  });

  it("says of a build that failed what the pages say of it", async () => {
    const failed = changed({ search: { turn: undefined, held: "failed", trouble: "The build ran out of time", stuck: true } });
    const { title, body, to } = needs(read(await storeOf(failed), { ...failed, heardAt: 0 })).find((n) => n.id === "stuck-search");
    const { known } = takeAnswer(null, parseAppAnswer(fixture)), { notices } = takeAnswer(known, parseAppAnswer(failed));
    expect(notices.map((n) => [n.title, n.body, n.page])).toEqual([[title, body, to]]);
  });

  it("is nothing for a project with no records", async () => {
    const empty = { ...fixture, nodes: [], edges: [] };
    expect(onDock(empty)).toEqual([]);
    expect(await onPages(empty)).toEqual([]);
  });
});
