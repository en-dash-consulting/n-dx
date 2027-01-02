import type { AppActName } from "../contract.js";
import { STAGE, type StageName } from "../domain/schema.js";
import { canBuild, cantWork, isBarred, isLeft, isStartable, pathOf } from "./model.js";
import type { Outcome, Problem, Req, Review, Run, Shop, Step } from "./model.js";
import { BRICKS, LAMPS, type Act, type Work } from "./rex/wall.js";
import { count, list, sentence, stageWord, whyNotInLine } from "./words.js";

/*
 * WHAT A BUILD'S PAGE SAYS, from its records and nothing else: how the build
 * stands, why, what lets it go on, and what each step came to. No markup.
 */

/** How the newest build of a request stands. */
export type How =
  | "going" | "queued" | "paused"
  /** It may still be running, and nobody can tell from here. */
  | "quiet"
  /** The same, because another computer builds it. Nothing is wrong with that. */
  | "elsewhere"
  | "failed" | "stuck"
  /** Not being built, with nothing wrong. */
  | "idle"
  | "finished" | "out";

export function howOf(r: Req): How {
  // Whatever else is recorded about it, nothing can be done from here.
  if (r.elsewhere && r.standing === "building") return "elsewhere";
  switch (r.standing) {
    case "building": case "paused": case "queued":
      if (r.trouble) return "quiet";
      return r.standing === "building" ? "going" : r.standing;
    case "trying": case "kept": return "finished";
    case "out": return "out";
    default: return r.trouble ? (r.stuck ? "stuck" : "failed") : "idle";
  }
}

/** Whatever it does, it does out of sight. */
const isUnheard = (r: Req) => howOf(r) === "quiet" || howOf(r) === "elsewhere";

const SAID: Partial<Record<How, string>> = {
  failed: "the build failed", stuck: "the build is stuck", quiet: "no word from the build", paused: "the build is paused",
  queued: "the build is waiting for its turn",
};
/** The request's name, and what is wrong or in the way when something is. */
export function titleOf(r: Req): string {
  const said = SAID[howOf(r)];
  return said ? `${r.label}: ${said}` : r.label;
}

/** Why it is not going on, in the records' own words where they have some. `unread` is when builds could not be read. */
export function whyOf(r: Req, unread = false): string {
  switch (howOf(r)) {
    case "failed": return [troubleOf(r), whyNotInLine(r)].filter(Boolean).join(" ");
    // The records of one that is stuck say themselves that it won't start again, but not why a person can't build it.
    case "stuck": return [troubleOf(r), isStartable(r) ? "" : whyNotInLine({ ...r, stuck: false })].filter(Boolean).join(" ");
    case "quiet": case "elsewhere": return troubleOf(r);
    case "paused": return sentence(cantWork(r.ai));
    case "queued": return "It hasn't started yet. It starts when its turn comes.";
    case "idle":
      if (r.runs.length) return "It isn't being built right now.";
      return unread ? "" : "Nothing has been built for it yet.";
    case "finished": return unread || r.runs.length || r.steps.some((s) => s.stages) ? "" : "How it was built isn't recorded.";
    case "out": return r.outWas === "building" ? stoppedLine(r) : "It is set aside, as it was.";
    default: return "";
  }
}

/** Whether there is something to say about the person's own files, which own-files.tsx does. */
export const saysOwn = (r: Req) => !!r.filesKept?.length || (!!r.troubleWhy && !r.trouble);
/** The request as the rest of a page with that panel speaks of it: without the words that are said there. */
export function besideOwn(r: Req): Req {
  if (!saysOwn(r)) return r;
  const { troubleWhy: _, ...rest } = r;
  return rest;
}

/** What is wrong and why, as sentences. */
export const troubleOf = (r: Req) => [r.trouble, r.troubleWhy].filter(Boolean).map((x) => sentence(x!)).join(" ");
/** A step that was finished stays in the project. */
const asideOf = (r: Req) => (r.steps.some((s) => s.state === "done")
  ? "The finished steps are saved, and what the unfinished one did is set aside." : "What it did is set aside, not thrown away.");
/** What became of the work of a build that was stopped: in the records' own words when it could not be set aside. */
export const leftBy = (r: Req) => (isLeft(r) ? troubleOf(r) : asideOf(r));
/** All that is said of a build that was stopped, on every page. */
export const stoppedLine = (r: Req) => `The build was stopped. ${leftBy(r)}`;

export interface Offer { act: Extract<AppActName, "stop-build" | "carry-on" | "build-now">; said: string; busy: string }
const CARRY_ON: Offer = { act: "carry-on", said: "Carry on", busy: "Starting…" };
/**
 * What Carry on does, said beside the button: the finished steps are saved, and nothing of the unfinished one is used again.
 * Of one that failed, what comes before it can be built again. Nothing where there is no button.
 */
export function againLine(shop: Shop, r: Req): string {
  if (hasFailed(r)) {
    return setsAside(r) && canStart(r) && shop.can("build-now") ? "It can be built again once what it had done is set aside." : "";
  }
  if (!shop.can("carry-on")) return "";
  if (setsAside(r)) return "It can carry on once what it had done is set aside.";
  if (!actsFor(r).includes("carry-on")) return "";
  return `“Carry on” starts ${r.steps.length ? "the unfinished step" : "it"} again from the beginning.`;
}
/** All that is said on the line of the first change of one that was stopped. Carrying on is spoken of only where it can be pressed. */
export function wasStopped(shop: Shop, r: Req): string {
  if (setsAside(r)) return `was stopped. ${againLine(shop, r)}`.trim();
  const canCarryOn = shop.can("carry-on") && !shop.stopped && actsFor(r).includes("carry-on");
  return canCarryOn ? "was stopped. You can carry on with it." : "was stopped.";
}
/** The acts that start a build, in the order they are drawn. The one that stops it is in stopped.tsx. */
export const OFFERS: Offer[] = [CARRY_ON, { act: "build-now", said: "Build it", busy: "Starting…" }];
/** Its last build failed, and it is back in line. */
const hasFailed = (r: Req) => howOf(r) === "failed" || howOf(r) === "stuck";
/** Whether what its build had done can be set aside now, which comes before it can carry on or be built again. */
export const setsAside = (r: Req) => (isLeft(r) || hasFailed(r)) && !!r.stillInFolder && !r.elsewhere;
/**
 * Only a request nothing else holds up can be built, whatever its last build came to. A blocked one that nobody has agreed
 * on yet would be refused.
 */
const canStart = (r: Req) =>
  canBuild(r) || ((r.standing === "shape" || r.standing === "sort") && r.held !== "blocked" && isStartable(r));

/** The acts that fit how it stands. Whether the server can do them is `shop.can`. */
export function actsFor(r: Req): Offer["act"][] {
  switch (howOf(r)) {
    case "going": case "queued": case "quiet": return ["stop-build"];
    case "paused": return ["carry-on", "stop-build"];
    case "failed": case "stuck": return setsAside(r) ? ["stop-build"] : canStart(r) ? ["build-now"] : [];
    case "idle": return canBuild(r) ? ["build-now"] : [];
    case "out": return setsAside(r) ? ["stop-build"] : r.outWas === "building" && !r.elsewhere ? ["carry-on"] : [];
    default: return [];
  }
}

/** What will let it go on, and where, when there is no button here for it. */
export interface WayOn { said: string; to?: { path: string; label: string }; dashboard?: boolean }
export function wayOn(r: Req, shop: Shop): WayOn | undefined {
  const how = howOf(r);
  if (how === "quiet") return { said: "This page shows it as soon as the build reports something." };
  if (how === "paused") {
    if (shop.can("carry-on")) return undefined;
    const name = r.ai?.label, until = r.ai?.["until"];
    if (r.ai?.["state"] === "signed out") return { said: `It can go on once ${name} is signed in again.` };
    if (r.ai?.["state"] === "not here") return { said: `It can go on once ${name} is on this computer.` };
    return { said: `It can go on once ${name} can be used again${until ? `, at ${String(until)}` : ""}.` };
  }
  if (how !== "failed" && how !== "stuck") return undefined;
  if (r.standing === "question") {
    return { said: "One thing has to be answered before it can be built again.", to: { path: pathOf(r), label: "Answer" } };
  }
  if (r.after) {
    const first = shop.requests.find((x) => x.id === r.after!.id);
    return {
      // Such a one still can't be built once that one is kept.
      said: isBarred(r) ? `It also waits for “${r.after.label}”.` : `It can be built again once “${r.after.label}” is kept.`,
      ...(first ? { to: { path: pathOf(first), label: "Open that one" } } : {}),
    };
  }
  if (r.standing === "held") return { said: `${r.holder} has it now.` };
  // A new build of it would be refused, here and on the dashboard. The line under its name says why.
  if (!canStart(r)) return undefined;
  if (shop.stopped) return { said: "This week's plan is used up. It can be built again once the week starts again." };
  if (shop.can("build-now")) return undefined;
  return { said: "It goes on with a new build. This page can't start one yet, but the dashboard can.", dashboard: true };
}

/* ---------------------------------------------------------------- one step */

/** The one that is open when nobody picked another: the one being built, or that stopped, or else the last one built. */
export function openStep(r: Req): Step | undefined {
  const built = r.steps.filter((s) => s.stage), stopped = howOf(r) === "finished" ? undefined : built.find((s) => s.state === "next");
  return r.steps.find((s) => s.state === "working") ?? stopped ?? built.at(-1);
}

/** The build is on this step now, and it can be told that it is. */
export const isGoing = (r: Req, s: Step) => s.state === "working" && howOf(r) === "going";

/** It ended in the middle, or somebody stopped it: nothing goes on with it by itself. */
const isStopped = (r: Req, s: Step) => s.state === "next" || howOf(r) === "out";

/** The stages that were recorded, and the one a build is in, which it has not recorded yet when it just got there. */
export const stagesOf = (s: Step): StageName[] => STAGE.filter((x) => s.stages?.includes(x) || (s.state !== "done" && s.stage === x));

export type Mark = "now" | "here" | "last" | "done";
/** How a stage of a step is marked, and what its mark says. The one it was last in is never drawn as going on when that is not known. */
export function markOf(r: Req, s: Step, stage: StageName): { mark: Mark; said: string } {
  // A build leaves a stage when it is through with it, however it ended later.
  if (s.state === "done" || stage !== s.stage) return { mark: "done", said: "done" };
  if (isGoing(r, s)) return { mark: "now", said: "now" };
  if (isStopped(r, s)) return { mark: "here", said: "stopped here" };
  return { mark: howOf(r) === "elsewhere" ? "last" : "here", said: isUnheard(r) ? "last heard here" : "paused here" };
}

const NUMBER = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"];
const readers = (n: number) => `${NUMBER[n] ?? n} fresh reviewer${n === 1 ? " reads" : "s read"} the change.`;
const WHILE: Record<StageName, string> = {
  looking: "looking", building: "building", reviewing: "reviewing", fixing: "fixing what they found", checking: "checking the fix",
  "second opinion": "getting a second opinion", testing: "testing", saving: "saving",
};
/** Who read the change itself, not the fix and not as a second opinion. */
export const reviewersOf = (s: Step) => s.reviews.filter((v) => v.reads === "the change");
export const problemsOf = (s: Step) => s.reviews.flatMap((v) => v.problems);

/** What a step is doing or came to, over its picture. */
export function headline(r: Req, s: Step): string {
  if (s.state === "done") return s.stages?.includes("saving") ? "This step is saved" : "This step is done";
  if (!s.stage) {
    if (s.state !== "working") return "Not started yet";
    switch (howOf(r)) {
      case "going": return "Starting";
      case "quiet": case "elsewhere": return "Nothing heard from this step";
      case "queued": return "Waiting for its turn";
      case "out": return "Stopped";
      default: return "Paused";
    }
  }
  if (!isGoing(r, s)) {
    const how = isStopped(r, s) ? "Stopped" : isUnheard(r) ? "Last heard" : howOf(r) === "queued" ? "Waiting" : "Paused";
    return `${how} while ${WHILE[s.stage]}`;
  }
  switch (s.stage) {
    case "looking": return "Looking before it changes anything";
    case "building": return "Building";
    case "reviewing": return reviewersOf(s).length ? `Reviewing. ${readers(reviewersOf(s).length)}` : "Reviewing";
    case "fixing": return "Fixing what they found";
    case "checking": return s.undone ? "The fix was undone" : "Checking the fix";
    case "second opinion": return "Getting a second opinion";
    case "testing": return stagesOf(s).includes("fixing") && !stagesOf(s).includes("checking") && !s.undone ? "Testing the fix" : "Testing";
    case "saving": return "Saving this step";
  }
}

/** What a step's line says beside its name, when it is not the open one. */
export function stepWord(r: Req, s: Step): string {
  if (s.state === "done") {
    const fixed = s.undone ? 0 : problemsOf(s).filter((p) => p.state === "fixed").length;
    return `${s.stages?.includes("saving") ? "saved" : "done"}${fixed ? `, ${count(fixed, "problem")} fixed` : ""}`;
  }
  if (s.state === "next") return s.stage ? `stopped while ${WHILE[s.stage]}` : "to come";
  switch (howOf(r)) {
    case "quiet": case "elsewhere": return "last heard here";
    case "paused": return "paused here";
    case "out": return "stopped here";
    case "queued": return "waiting";
    default: return stageWord(r);
  }
}

/* ----------------------------------------------------------- the reviewers */

const OUTCOME: Record<Outcome, { said: string; tone: "" | "go" | "ask" }> = {
  open: { said: "not settled yet", tone: "ask" }, fixing: { said: "being fixed", tone: "ask" }, fixed: { said: "fixed", tone: "go" },
  later: { said: "left for later", tone: "ask" }, "not a problem": { said: "not worth fixing", tone: "" },
};
const ORDER: Outcome[] = ["fixed", "later", "not a problem", "fixing", "open"];
/** A fix is only being made while the build is known to be going on. After that it is not settled. */
const knownState = (state: Outcome, going: boolean): Outcome => (state === "fixing" && !going ? "open" : state);
export const outcomeOf = (p: Problem, going: boolean) => OUTCOME[knownState(p.state, going)];
/** "2 fixed and 1 left for later" */
export const tally = (problems: Problem[], going: boolean) => list(ORDER.flatMap((state) => {
  const n = problems.filter((p) => knownState(p.state, going) === state).length;
  return n ? [`${n} ${OUTCOME[state].said}`] : [];
}));

/** What one reviewer came to. One that never answered found nothing out, which is not the same as finding nothing. */
export function reviewSaid({ state, reads, problems }: Review, going: boolean): string {
  if (state === "failed") return "never answered";
  if (problems.length) return `raised ${count(problems.length, "problem")}: ${tally(problems, going)}`;
  if (state === "reading") return going ? `reading ${reads}` : "had not answered yet";
  // What a second opinion said is not in the records, so it is not said that it had nothing to say.
  return reads === "everything" ? "finished reading everything" : "raised nothing";
}

/** Something was fixed and stayed in a finished step, and nobody who read the fix came back with an answer. */
export const uncheckedFix = (s: Step) => s.state === "done" && !s.undone && problemsOf(s).some((p) => p.state === "fixed")
  && !s.reviews.some((v) => v.reads === "the fix" && v.state === "finished");

/* ----------------------------------------------------------------- builds */

/** How one build ended. One that ended without saving anything is not said to have done its work. */
export function endOf(run: Run, how: How): { said: string; tone: "" | "go" | "stop" } {
  if (run.state === "failed") return { said: "failed", tone: "stop" };
  if (run.state === "finished") return run.saves.length ? { said: "saved", tone: "go" } : { said: "ended", tone: "" };
  if (run.state === "waiting" || how === "queued") return { said: "waiting", tone: "" };
  if (how === "paused") return { said: "paused", tone: "stop" };
  return how === "going" ? { said: "going on now", tone: "go" } : { said: "not known to have ended", tone: "" };
}

/* ------------------------------------------------------------- the picture */

const ACT: Record<StageName, Act> = {
  looking: "look", building: "build", reviewing: "drill", fixing: "fix", checking: "check", "second opinion": "second", testing: "test",
  saving: "save",
};
/** Room for three in the picture. The list under it has all of them. */
const DRILLS = 3;

function actOf(how: How, s: Step | undefined): Act {
  if (how === "queued") return "waiting";
  if (how === "paused" && s?.state !== "done") return "asleep";
  if (!s) return how === "finished" ? "ready" : how === "going" ? "build" : "waiting";
  if (s.state === "done") return "save";
  if (s.undone && s.stage === "checking") return "undone";
  return s.stage ? ACT[s.stage] : "waiting";
}

/** The picture of a step, or of a whole request when there is no step to show. */
export function workOf(r: Req, s: Step | undefined): Work {
  const inStage = (x: StageName) => s?.log.filter((l) => l.stage === x) ?? [], first = s ? reviewersOf(s).slice(0, DRILLS) : [];
  const early = s?.stage === undefined || s.stage === "looking";
  return {
    act: actOf(howOf(r), s),
    laid: s?.stage === "building" ? Math.min(BRICKS - 1, 3 + inStage("building").length * 5) : early ? 0 : BRICKS,
    drills: first.map((v) => ({ done: v.state === "finished", failed: v.state === "failed" })),
    problems: first.flatMap((v, by) => v.problems.map((p) => ({ id: p.id, by, state: p.state }))),
    lamps: s?.stage === "testing" && inStage("testing").at(-1)?.said === "The tests passed" ? LAMPS : 0,
  };
}
