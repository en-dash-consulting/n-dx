/**
 * The one rule for where a request is, and the words for a build that failed.
 *
 * @see src/server/app/request-stage.ts
 */
import { describe, it, expect } from "vitest";
import { stageOf, troubleOf, type RequestFacts } from "../../../../src/server/app/request-stage.js";

const TODAY = "2026-12-31";
const facts = (more: Partial<RequestFacts> = {}): RequestFacts =>
  ({ applied: false, completed: false, calledOff: false, agreed: true, workLeft: false, live: false, ...more });
const last = (finishedAt: string | null, more = {}) => ({ completed: true, committed: true, finishedAt, ...more });

describe("stageOf", () => {
  it.each<[string, Partial<RequestFacts>, string]>([
    ["nothing agreed yet", { agreed: false }, "idea"],
    ["agreed and not started", {}, "ready"],
    ["a live build", { live: true, workLeft: true, last: last(null, { completed: false }) }, "building"],
    ["built and saved today", { last: last("2026-12-31T08:00:00.000Z") }, "trying"],
    ["completed, last built 14 days ago", { completed: true, last: last("2026-12-17T23:00:00.000Z") }, "trying"],
    ["completed, last built 15 days ago", { completed: true, last: last("2026-12-16T01:00:00.000Z") }, "kept"],
    ["completed with no build recorded", { completed: true }, "kept"],
    ["applied, however recently it was built", { applied: true, completed: true, last: last("2026-12-31T08:00:00.000Z") }, "kept"],
    ["every step built, and nobody has decided", { built: true }, "trying"],
    ["the same, last built 30 days ago", { built: true, last: last("2026-12-01T08:00:00.000Z") }, "trying"],
    ["the same, with a build still going", { built: true, live: true }, "building"],
    ["every step built, then applied by somebody", { built: true, applied: true }, "kept"],
    ["every step built, then called off", { built: true, calledOff: true }, "out"],
    ["called off", { calledOff: true, last: last("2026-12-31T08:00:00.000Z") }, "out"],
    ["one step built and another left", { workLeft: true, last: last("2026-12-31T08:00:00.000Z") }, "ready"],
    ["a build that saved nothing", { last: last("2026-12-31T08:00:00.000Z", { committed: false }) }, "ready"],
    ["a build that failed", { last: last("2026-12-31T08:00:00.000Z", { completed: false }) }, "ready"],
  ])("%s", (_, more, stage) => {
    expect(stageOf(facts(more), TODAY)).toBe(stage);
  });
});

describe("troubleOf", () => {
  const CLASSES = ["claim-lost", "vendor-transient", "review-blocked", "test-gate-new", "test-gate-preexisting",
    "completion-held", "no-changes", "budget-timeout", "unclassified", "something-new"];

  it.each(CLASSES)("says %s in one plain sentence", (name) => {
    const { trouble, troubleWhy } = troubleOf({ status: "failed", diagnosis: { class: name } }, null);
    expect(trouble).toMatch(/^[A-Z][^.]*\.$/);
    expect(`${trouble} ${troubleWhy}`).not.toMatch(/[\\/`]|ndx |hench|rex|worktree|gate|PRD|vendor|—/i);
  });

  it("tells a sign-in problem from an AI that stopped answering", () => {
    const why = (action: string) => troubleOf({ status: "failed", diagnosis: { class: "vendor-transient", action } }, null).trouble;
    expect(why("re-authenticate")).toContain("sign in");
    expect(why("retry-later")).toContain("stopped answering");
  });

  it("says the plan ran out before anything the diagnosis says", () => {
    const limited = troubleOf({ status: "failed", planLimit: { latest: 0 },diagnosis: { class: "unclassified" } }, null);
    expect(limited.trouble).toBe("The AI reached its plan's limit, so the build stopped.");
  });

  const ONE = "You had not saved it yet, and a build has to leave such files as they are.";
  const SEVERAL = "You had not saved them yet, and a build has to leave such files as they are.";
  it.each<[string[], string, string]>([
    [["notes.txt"], "notes.txt, a file of your own,", ONE],
    [["a.txt", "b.txt"], "a.txt and b.txt, files of your own,", SEVERAL],
    [["a", "b", "c", "d"], "a, b, c and 1 more of your own files", SEVERAL],
  ])("names the person's own files that changed: %j", (unsavedTouched, named, troubleWhy) => {
    for (const diagnosis of [undefined, { class: "unclassified" }]) {
      expect(troubleOf({ status: "failed", unsavedTouched, ...(diagnosis ? { diagnosis } : {}) }, null))
        .toEqual({ trouble: `The build stopped because ${named} changed while it was running.`, troubleWhy });
    }
  });

  it("says any other reason on record before that one", () => {
    const unsavedTouched = ["notes.txt"];
    const known = CLASSES.slice(0, CLASSES.indexOf("unclassified")).map((name) => ({ status: "failed", diagnosis: { class: name } }));
    const others = [{ status: "timeout" }, { status: "budget_exceeded" }, { status: "running" }, { status: "failed", planLimit: { latest: 0 } }];
    for (const run of [...known, ...others]) {
      expect(troubleOf({ ...run, unsavedTouched }, null)).toEqual(troubleOf(run, null));
    }
  });

  it("says when it won't be started again on its own", () => {
    expect(troubleOf({ status: "timeout" }, 3)).toEqual({
      trouble: "The build ran out of time.",
      troubleWhy: "It may be too much for one step. It has gone wrong 3 times in a row, so it won't be started again on its own.",
      stuck: true,
    });
  });
});
