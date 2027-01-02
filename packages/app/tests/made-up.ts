import type { AppEdge, AppNode, AppState, Planless } from "../src/contract.js";
import { fixture } from "../src/source/fixture.js";

/** What a server says of a project that has no plan these pages can show (packages/web/src/server/app/state.ts). */
export const PLANLESS: Record<Planless, string> = {
  "not set up": "n-dx isn't set up in this project yet. You can do that on its dashboard.",
  "no plan": "This project has no plan yet.",
  "older plan": "This project's plan is in an older format that these pages can't show. Its dashboard still shows it.",
};
const OF_A_PLAN = ["part", "ability", "rule", "request", "step", "review", "problem", "run", "save"];
/** The invented project as its server answers for it then: what is known without a plan, and nothing to ask of it. */
export function withoutPlan(why: Planless): AppState {
  const nodes = fixture.nodes.filter((n) => !OF_A_PLAN.includes(n.kind)).map((n) => ({ ...n, firstKept: undefined }) as AppNode);
  const here = new Set(nodes.map((n) => n.id)), edges = fixture.edges.filter((e) => here.has(e.from) && here.has(e.to));
  return { ...fixture, nodes, edges, more: {}, can: [], gaps: [{ about: "plan", said: PLANLESS[why], why }] };
}

/* A project of any size, for tests of what a page does with a lot, with little and with nothing. */
export interface Sizes { parts?: number; abilities?: number; pending?: number; kept?: number; older?: number }

const times = <T>(n: number, one: (i: number) => T) => Array.from({ length: n }, (_, i) => one(i));

/** Every request is in a part, in turn, and `abilities` is how many things each part does. */
export function madeUp({ parts = 0, abilities = 0, pending = 0, kept = 0, older = 0 }: Sizes): AppState {
  const since = kept + older ? { firstKept: "2025-02-11" } : {};
  const nodes: AppNode[] = [{ id: "made-up", kind: "project", label: "Tide tables", open: true, ...since }];
  const edges: AppEdge[] = [];
  const inPart = (kind: string, from: string, i: number) => { if (parts) edges.push({ kind, from, to: `part-${i % parts}` }); };
  times(parts, (i) => {
    nodes.push({ id: `part-${i}`, kind: "part", label: `Part number ${i}`, one: `What part ${i} is for.`, order: i });
    times(abilities, (j) => {
      nodes.push({ id: `does-${i}-${j}`, kind: "ability", label: `Thing ${j} of part ${i}`, state: j ? "works" : "planned", order: j });
      inPart("ability-of", `does-${i}-${j}`, i);
    });
  });
  times(pending, (i) => {
    nodes.push({ id: `wish-${i}`, kind: "request", label: `Wish number ${i}`, stage: "ready", done: `Wish ${i} is so`, order: i, turn: i + 1 });
    inPart("about", `wish-${i}`, i);
  });
  times(kept, (i) => {
    const keptOn = new Date(Date.parse("2026-06-17T12:00:00Z") - Math.floor(i / 7) * 86_400_000).toISOString().slice(0, 10);
    const label = `Kept number ${i}`, done = `Line ${i} is so`;
    nodes.push({ id: `kept-${i}`, kind: "request", label, stage: "kept", keptOn, done, order: 1000 + i });
    inPart("about", `kept-${i}`, i);
  });
  return { ...fixture, nodes, edges, more: older ? { request: older } : {} };
}
