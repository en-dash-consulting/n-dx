/**
 * Where a request is, from an idea to a kept change, and what is wrong with it
 * when its build failed. Pure.
 *
 * @module web/server/app/request-stage
 */

import { dayHere } from "./day-here.js";
import { listed } from "./plain.js";
import type { RunFacts } from "./run-facts.js";
import { theirs } from "./stop-refusals.js";

export type RequestStage = "idea" | "ready" | "building" | "trying" | "kept" | "out";

/** How long a finished build waits to be tried before it counts as kept. */
export const TRYING_DAYS = 14;

export interface RequestFacts {
  applied: boolean;
  /** It is open still with every step of it done. */
  built?: boolean;
  completed: boolean;
  calledOff: boolean;
  /** Somebody agreed how anybody will know it is finished. */
  agreed: boolean;
  /** A step of it is not done yet. */
  workLeft: boolean;
  /** A build of it is running now. */
  live: boolean;
  /** Its newest build, when it has one. `committed` says that build saved a change. */
  last?: { completed: boolean; committed: boolean; finishedAt: string | null };
}

/**
 * The one rule for a request's stage. One that is open with every step done
 * waits for somebody to decide, for as long as that takes: what this app builds
 * ends like that. What somebody builds in a terminal is completed by the plan
 * itself. That counts as kept once it is applied, and otherwise
 * {@link TRYING_DAYS} days after its last build finished. `today` is
 * `YYYY-MM-DD`.
 */
export function stageOf(request: RequestFacts, today: string): RequestStage {
  if (request.live) return "building";
  if (request.applied) return "kept";
  if (request.calledOff) return "out";
  if (request.built || isTrying(request, today)) return "trying";
  if (request.completed) return "kept";
  return request.agreed ? "ready" : "idea";
}

function isTrying({ last, workLeft }: RequestFacts, today: string): boolean {
  if (!last?.completed || !last.committed || !last.finishedAt || workLeft) return false;
  const days = (Date.parse(today) - Date.parse(dayHere(last.finishedAt))) / 86_400_000;
  return days <= TRYING_DAYS;
}

export interface Trouble {
  trouble: string;
  troubleWhy: string;
  /** It went wrong so many times in a row that it won't be started again on its own. */
  stuck?: true;
  /** It is about another computer, so nobody can do anything about it here. */
  elsewhere?: true;
}

const FAILED = new Set(["failed", "timeout", "budget_exceeded", "error_transient"]);

/** A run that ended without doing its work. One a person stopped did not go wrong. */
export function hasFailed(run: Pick<RunFacts, "status">): boolean {
  return FAILED.has(run.status!);
}

type Failed = Pick<RunFacts, "status" | "diagnosis" | "planLimit" | "unsavedTouched" | "draftCopies">;

/**
 * One sentence for what went wrong and one for why, from the diagnosis the run
 * records. The recorded summary names files, commands and other folders, so
 * only its class is read.
 */
export function troubleOf(run: Failed, stuckAfter: number | null): Trouble {
  const { trouble, troubleWhy } = explain(run);
  if (stuckAfter === null) return { trouble, troubleWhy };
  return {
    trouble,
    troubleWhy: `${troubleWhy} It has gone wrong ${stuckAfter} times in a row, so it won't be started again on its own.`,
    stuck: true,
  };
}

function explain({ status, diagnosis, planLimit, unsavedTouched, draftCopies }: Failed): Trouble {
  // hench records this only when it is why the run made no commit.
  if (draftCopies?.length && !unsavedTouched?.length) return copied(draftCopies);
  if (planLimit) {
    return said(
      "The AI reached its plan's limit, so the build stopped.",
      "Nothing is wrong with the request. It can be built again once the plan has room.",
    );
  }
  switch (diagnosis?.class) {
    case "claim-lost":
      return said(
        "This build stopped because another copy of the project took the work over.",
        "Only one copy builds a request at a time.",
      );
    case "vendor-transient":
      return diagnosis.action === "re-authenticate" || diagnosis.action === "sandbox-login"
        ? said(
          "The AI could not sign in, so the build stopped.",
          "Nothing is wrong with the request. It can be built again once the AI is signed in.",
        )
        : said("The AI stopped answering, so the build stopped.", "Nothing is wrong with the request. It can be built again later.");
    case "review-blocked":
      return said("The review found problems that were not fixed.", "They have to be fixed before this can be tried.");
    case "test-gate-new":
      return said("Some tests do not pass with this change.", "They fail in files the build changed.");
    case "test-gate-preexisting":
      return said("Some tests do not pass.", "They are in files the build did not change, so they may have failed before it.");
    case "completion-held":
      return said("The build did not get through its last checks.", "Its work is still there, but it was not marked as finished.");
    case "no-changes":
      return said("The build ended without changing anything.", "What was asked for may need to be said more exactly.");
  }
  if (status === "timeout") return said("The build ran out of time.", "It may be too much for one step.");
  if (status === "budget_exceeded" || diagnosis?.class === "budget-timeout") {
    return said("The build reached its limit before it finished.", "It may be too much for one step.");
  }
  if (status === "running") return said("The build stopped before it finished.", "Nothing is running it anymore.");
  if (unsavedTouched?.length) {
    // Who changed them is not on record: it can have been the person too.
    return said(
      `The build stopped because ${theirs(unsavedTouched)} changed while it was running.`,
      `You had not saved ${unsavedTouched.length > 1 ? "them" : "it"} yet, and a build has to leave such files as they are.`,
    );
  }
  return said("The build stopped before it finished.", "n-dx could not tell why.");
}

/** A build may not put in the project what the person had not saved. Said of the past: they can have saved it since. */
function copied(copies: NonNullable<Failed["draftCopies"]>): Trouble {
  const pairs = listed(copies.map(({ path, copyOf }) => `${path} is a copy of ${copyOf}`)), originals = [...new Set(copies.map((c) => c.copyOf))];
  const inProject = copies.filter((c) => c.saved).map((c) => c.path), isOne = inProject.length === 1;
  return said(
    `The build stopped because ${pairs}, which you had not saved yet.`,
    inProject.length > 0
      ? `${listed(inProject)} ${isOne ? "is" : "are"} in the project already, and ${isOne ? "stays" : "stay"} there when the work is set aside.`
      : `A build can use ${listed(originals)} once ${originals.length === 1 ? "it is" : "they are"} saved in the project.`,
  );
}

/** A build that is still there but has not recorded anything for some minutes. */
export const QUIET: Trouble = said("The build has gone quiet.", "It is still running, but it has not reported anything for a while.");

/** A build another computer recorded and has not ended. Its processes can't be seen from here. */
export const ELSEWHERE: Trouble = {
  ...said("This build was started on another computer.", "n-dx can't tell from here whether it is still running."),
  elsewhere: true,
};

function said(trouble: string, troubleWhy: string): Trouble {
  return { trouble, troubleWhy };
}
