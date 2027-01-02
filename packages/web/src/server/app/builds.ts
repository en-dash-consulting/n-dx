/**
 * What building came to: the `run`, `review`, `problem` and `save` records,
 * and what each request and step gets from its runs. Pure.
 *
 * A step shows its newest run. An earlier attempt is still sent as a `run`.
 *
 * @module web/server/app/builds
 */

import type { AppEdge, AppNode } from "../../shared/index.js";
import type { RunLiveness } from "../run-liveness.js";
import { isHardFailure } from "../stuck-tasks.js";
import { fileNameOf, withoutRepeats, type RecordedFinding } from "./findings.js";
import { readsAsProse } from "./plain.js";
import { clip, type Composed } from "./plan.js";
import { hasFailed, ELSEWHERE, QUIET, troubleOf, type Trouble } from "./request-stage.js";
import type { QuickReviewFacts, RunFacts } from "./run-facts.js";
import { furthest, STAGES, type Stage } from "./run-log.js";

/** A run, judged once if it is recorded as still going. */
export interface JudgedRun extends RunFacts {
  liveness?: RunLiveness;
}

/** Where a run's task is in the plan. No step when the request itself was built. */
export interface Owner {
  request: string;
  step?: string;
}

export interface RequestBuilds {
  /** Newest first. */
  runs: JudgedRun[];
  /** The newest run of each step, by step id; `null` is the request built as a whole. */
  newest: Map<string | null, JudgedRun>;
}

/** Runs by the request they belong to. One whose task is not in the plan is left out. */
export function buildsByRequest(runs: readonly JudgedRun[], owners: ReadonlyMap<string, Owner>): Map<string, RequestBuilds> {
  const out = new Map<string, RequestBuilds>();
  for (const run of [...runs].sort((a, b) => timeOf(b.startedAt) - timeOf(a.startedAt))) {
    const owner = owners.get(run.taskId);
    if (!owner) continue;
    let builds = out.get(owner.request);
    if (!builds) out.set(owner.request, (builds = { runs: [], newest: new Map() }));
    builds.runs.push(run);
    const step = owner.step ?? null;
    if (!builds.newest.has(step)) builds.newest.set(step, run);
  }
  return out;
}

/** Something is still building it. One that has gone quiet might be, and so might one on another computer. */
export function isLive(run: JudgedRun): boolean {
  return run.liveness !== undefined && run.liveness !== "orphaned";
}

/**
 * What is wrong with a request that is not finished: the newest run that went
 * wrong for a step nothing else has built since. `stuckAfter` is how many
 * failures in a row stop a step from being started again.
 */
export function troubleWith(builds: RequestBuilds, isDone: (step: string | null) => boolean, stuckAfter: number): Trouble | undefined {
  if (builds.runs.some((r) => r.liveness === "live")) return undefined;
  if (builds.runs.some((r) => r.liveness === "unknown")) return QUIET;
  if (builds.runs.some((r) => r.liveness === "foreign")) return ELSEWHERE;
  const bad = [...builds.newest].find(([step, r]) => !isDone(step) && (hasFailed(r) || r.liveness === "orphaned"))?.[1];
  return bad && troubleOf(bad, isStuck(builds.runs.filter((r) => r.taskId === bad.taskId), stuckAfter) ? stuckAfter : null);
}

/** Hench's rule: as many hard failures in a row, not counting one refused only for a missing review. */
function isStuck(newestFirst: readonly JudgedRun[], after: number): boolean {
  const counted = newestFirst.filter((r) => !r.reviewGated).slice(0, after);
  return counted.length === after && counted.every((r) => isHardFailure({ status: r.status }));
}

/** What a step gets from its newest run. */
export function stepProgress(run: JudgedRun): Partial<AppNode> {
  const live = isLive(run);
  const stages = stagesOf(run);
  const stage = (live ? stageNow(run) : undefined) ?? furthest(stages);
  const seconds = secondsOf(run);
  return {
    ...(live ? { state: "working" } : {}),
    ...(stage ? { stage, stages: STAGES.filter((s) => s === stage || stages.has(s)) } : {}),
    ...(live && run.startedAt ? { startedAt: run.startedAt } : {}),
    ...(!live && seconds !== undefined ? { seconds } : {}),
    ...(run.quick?.undone !== undefined ? { undone: undoneSaid(run.quick.undone) } : {}),
    log: run.log.lines,
  };
}

/**
 * Where a build is now. Its log has no event for the quick review's reviewing
 * and checking, and hench stops naming a stage when that review ends, so until
 * something later is recorded it is where the review left it. A log that tells
 * of a second opinion is already past that.
 */
function stageNow({ quick, log }: RunFacts): Stage | undefined {
  if (quick?.stage) return quick.stage;
  const past = log.secondOpinion !== undefined || log.stage === "reviewing" || log.stage === "testing" || log.stage === "saving";
  return (quick && !past ? furthest(reviewStages(quick)) : undefined) ?? log.stage;
}

/** The stages the quick review went through. */
function reviewStages(quick: QuickReviewFacts): Set<Stage> {
  const stages = new Set<Stage>(quick.stage ? [quick.stage] : []);
  if (!quick.notRun) stages.add("reviewing");
  if (quick.fixed) stages.add("fixing");
  if (quick.checks.some((c) => c.ran && c.done)) stages.add("checking");
  return stages;
}

/** The stages its events, its review and its gate recorded, and no other. */
function stagesOf(run: RunFacts): Set<Stage> {
  const stages = new Set([...run.log.stages, ...(run.quick ? reviewStages(run.quick) : [])]);
  if (run.gate) stages.add("testing");
  if (run.commits.length > 0) stages.add("saving");
  return stages;
}

/** Hench's own opening words say which check failed. What follows them can be a command's output. */
function undoneSaid(why: string): string {
  if (why.startsWith("the check of the fix")) return "The check of the fix found it still had a problem.";
  if (why.startsWith("the full test gate failed")) return "The tests did not pass with the fix in.";
  if (why.startsWith("validation failed")) return "The project did not pass its checks with the fix in.";
  return "The fix did not hold.";
}

/** The run that made each commit, by sha: the earliest of those that recorded it, whatever request they are for. */
export function makersOf(builds: readonly RequestBuilds[]): Map<string, JudgedRun> {
  const makers = new Map<string, JudgedRun>();
  for (const run of builds.flatMap((b) => b.runs)) {
    for (const { sha } of run.commits) {
      const known = makers.get(sha);
      if (!known || timeOf(run.startedAt) <= timeOf(known.startedAt)) makers.set(sha, run);
    }
  }
  return makers;
}

/**
 * The records of one request's runs. `makers` is {@link makersOf} every request
 * sent. `stepOf` is the step a run is shown under, when it has one.
 */
export function buildRecords(
  request: string, builds: RequestBuilds, makers: ReadonlyMap<string, JudgedRun>, stepOf: (run: JudgedRun) => string | undefined,
): Composed {
  const nodes: AppNode[] = [];
  const edges: AppEdge[] = [];
  const shown = new Set(builds.newest.values());
  const saved = new Set<string>();
  // Oldest first.
  for (const run of [...builds.runs].reverse()) {
    nodes.push(runNode(run));
    edges.push({ kind: "run-of", from: run.id, to: request });
    for (const { sha, subject } of run.commits) {
      if (saved.has(sha) || makers.get(sha) !== run) continue;
      saved.add(sha);
      nodes.push({ id: sha, kind: "save", label: clip(subject, 80), ref: sha.slice(0, 8) });
      edges.push({ kind: "saved-by", from: sha, to: run.id });
    }
    const step = shown.has(run) ? stepOf(run) : undefined;
    if (step === undefined) continue;
    const reviews = reviewsOf(run);
    nodes.push(...reviews.nodes);
    edges.push(...reviews.edges);
    for (const { id, kind } of reviews.nodes) if (kind === "review") edges.push({ kind: "review-of", from: id, to: step });
  }
  return { nodes, edges };
}

function runNode(run: JudgedRun): AppNode {
  const live = isLive(run);
  const seconds = secondsOf(run);
  return {
    id: run.id,
    kind: "run",
    label: "Build",
    state: live ? "working" : "finished",
    // While it is going the pages count from `startedAt`: a length would change with the clock.
    took: live ? "so far" : seconds === undefined ? "not recorded" : lengthOf(seconds),
    ...(run.startedAt ? { startedAt: run.startedAt } : {}),
    ...(!live && seconds !== undefined ? { seconds } : {}),
    ...(hasFailed(run) || run.liveness === "orphaned" ? { failed: true } : {}),
  };
}

/** Everybody who read the change, and what they raised. */
function reviewsOf(run: JudgedRun): Composed {
  const nodes: AppNode[] = [];
  const edges: AppEdge[] = [];
  const live = isLive(run);
  const { quick } = run;
  const review = (id: string, label: string, reads: string, state: string): void => {
    nodes.push({ id: `${run.id}:${id}`, kind: "review", label, reads, state, order: nodes.length });
  };

  if (quick && (!quick.notRun || quick.failed.length > 0)) {
    for (let n = 1; n <= quick.reviewers; n++) {
      const state = quick.failed.includes(n) ? "failed" : quick.stage !== "reviewing" ? "finished" : live ? "reading" : "failed";
      review(`reviewer-${n}`, `Reviewer ${n}`, "the change", state);
    }
    quick.checks.forEach((check, at) => {
      const state = !check.done ? (live ? "reading" : "failed") : check.ran ? "finished" : "failed";
      review(`check-${at + 1}`, at === 0 ? "Check of the fix" : "Second check of the fix", "the fix", state);
    });
  }
  const { secondOpinion } = run.log;
  if (secondOpinion) review("second", "Second opinion", "everything", secondOpinion === "reading" && !live ? "failed" : secondOpinion);

  const raisers = new Set(nodes.map((n) => n.id));
  withoutRepeats(quick?.findings ?? []).forEach((finding, order) => {
    const by = `${run.id}:${finding.reviewer === undefined ? `check-${finding.check ?? 1}` : `reviewer-${finding.reviewer}`}`;
    const id = `${run.id}:${finding.id}`;
    const where = fileNameOf(finding.location) ?? "";
    nodes.push({ id, kind: "problem", label: clip(finding.title, 120), where, order, ...ending(finding, quick!, live) });
    if (raisers.has(by)) edges.push({ kind: "raised-by", from: id, to: by });
  });
  return { nodes, edges };
}

/** What became of a problem. While the fix is under way, the recorded outcome is not final and is not said. */
function ending(finding: RecordedFinding, quick: QuickReviewFacts, live: boolean): { state: string; why?: string } {
  if (live && finding.outcome === "deferred" && quick.stage) {
    if (quick.stage === "fixing" && !quick.fixed) return { state: "fixing" };
    if (finding.check !== undefined || quick.stage === "reviewing") return { state: quick.stage === "fixing" ? "fixing" : "open" };
  }
  const why = reasonSaid(finding.reason);
  const state = { fixed: "fixed", deferred: "later", dropped: "not a problem" }[finding.outcome];
  return { state, ...(why ? { why } : {}) };
}

/**
 * Hench's own reasons start with fixed words, and some go on with a command's
 * output, so they are said here in plain ones. Null: it is not worth saying.
 */
const HENCH_REASONS: ReadonlyArray<[string, string | null]> = [
  ["no fix session settled it", "Nobody has fixed it yet."],
  ["the check of the fix reported it", "The check of the fix raised it, and nobody has fixed it yet."],
  ["the reviewer judged it", "The reviewer did not think it had to be fixed."],
  ["it was about the fix, which was undone", "It was about the fix, which was undone."],
  ["the fix was undone", "The fix was undone."],
  ["the fix failed and could not be undone", "The fix did not hold, and could not be taken back out."],
  ["the fix session could not start", "No fix could be started."],
  ["the fix session said it fixed it, but left", "The fix changed nothing in the end."],
  ["the fix session said it fixed it, but changed no file", "It was said to be fixed, but no file was changed."],
  ["the fix session's answer could not be read", "What became of it could not be read."],
  ["the fix session's answer left it out", "Nothing was said about it when the others were fixed."],
  ["the fix session skipped it without giving a reason", "It was skipped, and no reason was given."],
  ["fixed (the fix session gave no reason)", null],
];
/** What the AI said follows it. */
const SKIPPED = "the fix session skipped it: ";

/** The recorded reason. Most are the AI's own words, and only those that read as plain prose are sent. */
function reasonSaid(reason: string | undefined): string | undefined {
  const known = HENCH_REASONS.find(([start]) => reason?.startsWith(start));
  if (known) return known[1] ?? undefined;
  const words = (reason?.startsWith(SKIPPED) ? reason.slice(SKIPPED.length) : reason)?.trim();
  return words && readsAsProse(words) ? words : undefined;
}

function secondsOf(run: Pick<RunFacts, "startedAt" | "finishedAt">): number | undefined {
  const seconds = Math.round((timeOf(run.finishedAt) - timeOf(run.startedAt)) / 1000);
  return run.startedAt && run.finishedAt && seconds >= 0 ? seconds : undefined;
}

function lengthOf(seconds: number): string {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return [hours > 0 ? `${hours}h` : "", hours + minutes > 0 ? `${minutes}m` : "", hours > 0 ? "" : `${seconds % 60}s`]
    .filter(Boolean).join(" ");
}

function timeOf(iso: string | null): number {
  return iso ? Date.parse(iso) || 0 : 0;
}
