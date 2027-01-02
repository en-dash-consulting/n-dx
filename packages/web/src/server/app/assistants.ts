/**
 * The AIs n-dx builds with: whether each is on this computer, what its plan
 * says, and what the project's builds ran into. The `assistant` records, which
 * one builds the project and built each run, and what is not known. Pure.
 *
 * Nothing says how much of a plan is used but the AI itself, so without its
 * own figure there is no share, only a gap.
 *
 * @module web/server/app/assistants
 */

import type { AppEdge, AppGap, AppNode } from "../../shared/index.js";
import type { JudgedRun } from "./builds.js";
import type { GroupRecords } from "./group.js";
import { momentSaid, type PlanFigure } from "./plan-limit.js";
import { PROJECT_ID } from "./product.js";
import type { Missing } from "./reading.js";
import { ranHere, type RunFacts } from "./run-facts.js";

export const ASSISTANTS = [["claude", "Claude"], ["codex", "Codex"]] as const;
export type AssistantId = (typeof ASSISTANTS)[number][0];

/** What was looked up about the AIs on this computer. */
export interface AssistantsHere {
  /** Its program is here, or a key to use it with. */
  here: Record<AssistantId, boolean>;
  /** The AI this project's builds use, by its name in the settings. */
  builds: string;
}

/** Somebody may have signed in since, and only a build would show it, so after this long it is not said anymore. */
const SIGNED_OUT_MS = 24 * 3_600_000;

/** What a build ran into, unless the same AI got work done since. */
export type Trouble = { of: "signed out"; ends: number } | { of: "limit"; at: number; ends?: number; latest: number };

export interface AssistantFacts {
  assistants: AssistantsHere | null;
  /** Why `assistants` is null, or `failed` when it is from before the last look. */
  missing: Missing;
  /** `figure` is null when none was recorded. */
  plans: Partial<Record<AssistantId, { figure: PlanFigure | null; missing: Missing }>>;
  troubles: Partial<Record<AssistantId, Trouble>>;
  worked: Partial<Record<AssistantId, number>>;
  /** The runs that are in the answer. */
  runs: ReadonlyArray<Pick<RunFacts, "id" | "vendor">>;
}

const FAILED = new Set(["failed", "timeout", "budget_exceeded", "error_transient"]);

/**
 * The last moment each AI is known to have worked on a build that had not
 * ended, on this computer. One that could not work would have stopped its
 * build, so a build that is going counts from its start: it can take minutes
 * to record a first file.
 */
export function workedOf(runs: readonly JudgedRun[]): AssistantFacts["worked"] {
  const worked: AssistantFacts["worked"] = {};
  for (const [id] of ASSISTANTS) {
    const moments = runs.filter((r) => r.vendor === id && ranHere(r))
      .flatMap((r) => [r.log.workedAt, r.liveness === "live" ? r.startedAt : null])
      .flatMap((at) => Date.parse(at ?? "") || []);
    if (moments.length > 0) worked[id] = Math.max(...moments);
  }
  return worked;
}

/** The newest thing that stopped each AI, from the project's runs on this computer. */
export function troublesOf(runs: readonly JudgedRun[]): AssistantFacts["troubles"] {
  const troubles: AssistantFacts["troubles"] = {};
  const worked = workedOf(runs);
  const newestFirst = runs.filter((r) => r.status !== "running" && ranHere(r))
    .map((run) => ({ run, at: endOf(run) })).sort((a, b) => b.at - a.at);
  for (const [id] of ASSISTANTS) {
    for (const { run, at } of newestFirst) {
      if (run.vendor !== id) continue;
      if (run.status === "completed" || (worked[id] ?? 0) > at) break;
      if (!FAILED.has(run.status!)) continue;
      // A sandbox that could not see the sign-in is not a person who signed out.
      if (run.planLimit) troubles[id] = { of: "limit", at, ...run.planLimit };
      else if (run.diagnosis?.class === "vendor-transient" && run.diagnosis.action === "re-authenticate") {
        troubles[id] = { of: "signed out", ends: at + SIGNED_OUT_MS };
      }
      // One that saved a change before it failed did get work done.
      if (troubles[id] || run.commits.length > 0) break;
    }
  }
  return troubles;
}

/** When a build ended, as far as its record says: never before the last thing it did. */
function endOf(run: JudgedRun): number {
  return Math.max(Date.parse(run.finishedAt ?? run.lastActivityAt ?? run.startedAt ?? "") || 0, Date.parse(run.log.workedAt ?? "") || 0);
}

/**
 * The moments at which something said here stops being so. Between two of them
 * the records are the same, so they are composed again only when one passes.
 */
export function momentsOf({ plans, troubles }: AssistantFacts): number[] {
  return [
    ...Object.values(plans).flatMap(({ figure }) => (figure ? [figure.resets, figure.window?.resets, figure.fullUntil] : []))
      .flatMap((iso) => (iso ? [Date.parse(iso)] : [])),
    ...Object.values(troubles).map((t) => (t.of === "limit" ? t.ends ?? t.latest : t.ends)),
  ];
}

/** `now` is only compared with {@link momentsOf}. */
export function composeAssistants(facts: AssistantFacts, now: number): GroupRecords {
  const { assistants, plans, troubles, worked } = facts;
  const nodes: AppNode[] = !assistants ? [] : ASSISTANTS.map(([id, label]) => {
    const figure = plans[id]?.figure ?? null;
    const known = figure && Date.parse(figure.resets) > now ? figure : null;
    const window = known?.window && Date.parse(known.window.resets) > now ? known.window : null;
    return {
      id, kind: "assistant", label,
      ...stateOf(assistants.here[id], figure, troubles[id], worked[id] ?? 0, now),
      role: assistants.builds === id ? "Used for builds" : assistants.here[id] ? "Can be used for builds" : "Not on this computer",
      ...(known ? { used: known.used, usedAt: known.usedAt, began: known.began, resets: known.resets } : {}),
      ...(window ? { windowLeft: window.left } : {}),
    };
  });
  const gaps = ASSISTANTS.flatMap(([id, label]) => usageGap(facts, id, label, now));
  const looked = assistants && !facts.missing ? [] : [notLookedFor(facts.missing)];
  return { nodes, edges: assistants ? edgesTo(assistants, facts.runs) : [], gaps: [...looked, ...gaps] };
}

/** One n-dx has no record of, such as a model of the person's own, is left out. */
function edgesTo({ builds }: AssistantsHere, runs: AssistantFacts["runs"]): AppEdge[] {
  const isKnown = (vendor: string | null): vendor is AssistantId => ASSISTANTS.some(([id]) => id === vendor);
  return [
    ...(isKnown(builds) ? [{ kind: "builds-with", from: PROJECT_ID, to: builds }] : []),
    ...runs.flatMap(({ id, vendor }) => (isKnown(vendor) ? [{ kind: "run-by", from: id, to: vendor }] : [])),
  ];
}

function stateOf(
  here: boolean, figure: PlanFigure | null, trouble: Trouble | undefined, worked: number, now: number,
): { state: string; until?: string } {
  if (!here) return { state: "not here" };
  // A full plan stops nobody who pays for more, so one that worked since is not stopped.
  const full = figure?.fullUntil && worked <= Date.parse(figure.usedAt) ? Date.parse(figure.fullUntil) : 0;
  if (full > now) return { state: "at its limit", until: momentSaid(full, Date.parse(figure!.usedAt)) };
  if (trouble?.of === "signed out" && trouble.ends > now) return { state: "signed out" };
  if (trouble?.of === "limit" && limitOver(trouble, figure, full) > now) {
    return { state: "at its limit", ...(trouble.ends ? { until: momentSaid(trouble.ends, trouble.at) } : {}) };
  }
  return { state: "connected" };
}

/** When the limit a run met is over, at the latest. `figure` counts also when its week has ended. */
function limitOver(met: Trouble & { of: "limit" }, figure: PlanFigure | null, full: number): number {
  // Recorded after the run, so it knows better.
  if (figure && Date.parse(figure.usedAt) > met.at) return full;
  if (met.ends !== undefined) return met.ends;
  if (full > met.at) return full;
  // Which window was full is not known. None outlasts the week.
  const week = figure ? Date.parse(figure.resets) : 0;
  return week > met.at ? Math.min(week, met.latest) : met.latest;
}

function notLookedFor(missing: Missing): AppGap {
  return {
    about: "computer",
    said: missing === "failed" ? "The AIs on this computer could not be looked for."
      : "The AIs on this computer have not been looked for yet.",
  };
}

/** What a person is told when there is no share, or there may be a newer one. */
function usageGap({ assistants, plans }: AssistantFacts, id: AssistantId, label: string, now: number): AppGap[] {
  const plan = plans[id];
  if (plan?.figure && Date.parse(plan.figure.resets) > now) {
    return plan.missing === "failed"
      ? [{ about: "usage", said: `The newest record of how much of your ${label} plan is used could not be read.` }] : [];
  }
  const said = plan?.missing === "not yet" ? `How much of your ${label} plan is used has not been read yet.`
    : plan?.missing === "failed" ? `How much of your ${label} plan is used could not be read.`
      : plan?.figure ? `${label} has not said how much of its plan is used since its week started again.`
        : assistants && !assistants.here[id] ? `${label} is not on this computer, so how much of its plan is used is not known.`
          : `How much of your ${label} plan is used is not known.`;
  return [{ about: "usage", said }];
}
