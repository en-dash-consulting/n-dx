import type { AppNode, AppState } from "../src/contract.js";
import { fixture } from "../src/source/fixture.js";

/* A made-up request with builds of any kind, for tests of what a build's page says. It is the only request there is. */
export interface MadeReview extends Record<string, unknown> { label: string; problems?: Record<string, unknown>[] }
export interface MadeStep extends Record<string, unknown> { reviews?: MadeReview[] }
export interface MadeRun extends Record<string, unknown> { saves?: { label: string; ref: string }[]; by?: string }
export interface MadeBuild { request?: Record<string, unknown>; steps?: MadeStep[]; runs?: MadeRun[]; state?: Partial<AppState> }

const OTHERS = ["request", "step", "review", "problem", "run", "save"];

export function buildOf({ request = {}, steps = [], runs = [], state = {} }: MadeBuild): AppState {
  const nodes: AppNode[] = fixture.nodes.filter((n) => !OTHERS.includes(n.kind)), here = new Set(nodes.map((n) => n.id));
  const edges = fixture.edges.filter((e) => here.has(e.from) && here.has(e.to));
  nodes.push({ id: "tides", kind: "request", label: "Tide times", stage: "building", ...request });
  steps.forEach(({ reviews = [], ...step }, i) => {
    const id = `step-${i}`;
    nodes.push({ id, kind: "step", label: `Piece number ${i + 1}`, state: "next", order: i, ...step });
    edges.push({ kind: "step-of", from: id, to: "tides" });
    reviews.forEach(({ problems = [], ...review }, j) => {
      const by = `${id}-review-${j}`;
      nodes.push({ id: by, kind: "review", reads: "the change", state: "finished", order: j, ...review });
      edges.push({ kind: "review-of", from: by, to: id });
      problems.forEach((problem, k) => {
        const label = `Problem ${j}-${k}`, order = j * 100 + k;
        nodes.push({ id: `${by}-${k}`, kind: "problem", label, where: "", state: "later", order, ...problem });
        edges.push({ kind: "raised-by", from: `${by}-${k}`, to: by });
      });
    });
  });
  runs.forEach(({ saves = [], by, ...run }, i) => {
    const id = `run-${i}`;
    nodes.push({ id, kind: "run", label: "Build", state: "finished", ...run });
    edges.push({ kind: "run-of", from: id, to: "tides" });
    if (by) edges.push({ kind: "run-by", from: id, to: by });
    saves.forEach((save, j) => {
      nodes.push({ id: `${id}-save-${j}`, kind: "save", ...save });
      edges.push({ kind: "saved-by", from: `${id}-save-${j}`, to: id });
    });
  });
  return { ...fixture, nodes, edges, more: {}, ...state };
}

/** The same with another state for the AI that builds. */
export const withAi = (fields: Record<string, unknown>, state: AppState): AppState =>
  ({ ...state, nodes: state.nodes.map((n) => (n.id === "claude" ? { ...n, ...fields } : n)) });

const FAILED = { trouble: "Some tests do not pass with this change.", troubleWhy: "They fail in files the build changed." };
const STOPPED: MadeStep = {
  state: "next", stage: "testing", stages: ["looking", "building", "testing"], seconds: 610,
  log: ["09:01:00 testing: The tests did not pass"],
};
const WORKING: MadeStep = {
  state: "working", stage: "building", stages: ["looking", "building"], startedAt: "2026-06-17T09:31:00Z",
  log: ["09:33:10 building: Changed 3 files"],
};
const LOST = { state: "working", startedAt: "2026-06-17T09:31:00Z" };

/** Every way a build can be in trouble or in the way. */
export const TROUBLED: Record<string, AppState> = {
  failed: buildOf({ request: { stage: "ready", held: "failed", ...FAILED }, steps: [STOPPED], runs: [{ failed: true, seconds: 610 }] }),
  stuck: buildOf({
    request: {
      stage: "ready", held: "failed", stuck: true, trouble: FAILED.trouble,
      troubleWhy: `${FAILED.troubleWhy} It has gone wrong 3 times in a row, so it won't be started again on its own.`,
    },
    steps: [STOPPED], runs: [{ failed: true }, { failed: true }, { failed: true }],
  }),
  quiet: buildOf({
    request: { trouble: "The build has gone quiet.", troubleWhy: "It is still running, but it has not reported anything for a while." },
    steps: [WORKING], runs: [LOST],
  }),
  elsewhere: buildOf({
    request: {
      trouble: "This build was started on another computer.", troubleWhy: "n-dx can't tell from here whether it is still running.",
      elsewhere: true,
    },
    steps: [WORKING], runs: [LOST],
  }),
  paused: withAi({ state: "signed out" }, buildOf({ steps: [WORKING], runs: [{ ...LOST, by: "claude" }] })),
  queued: buildOf({ steps: [{}], runs: [{ state: "waiting" }] }),
};
export const GOING = buildOf({ steps: [WORKING], runs: [LOST] });
