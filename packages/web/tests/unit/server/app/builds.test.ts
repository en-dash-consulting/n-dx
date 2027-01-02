/**
 * What a request and its steps get from the runs that built them.
 *
 * @see src/server/app/builds.ts
 */
import { hostname } from "node:os";
import { describe, it, expect } from "vitest";
import type { V2Tree } from "../../../../src/server/rex-gateway.js";
import type { RunLiveness } from "../../../../src/server/run-liveness.js";
import type { JudgedRun } from "../../../../src/server/app/builds.js";
import { planOf } from "../../../../src/server/app/plan.js";
import { composeRequests, readRequests, type AskedBuild, type Building } from "../../../../src/server/app/requests.js";
import { runFactsOf } from "../../../../src/server/app/run-facts.js";
import { readLog } from "../../../../src/server/app/run-log.js";

const SHA = "c".repeat(40);
const LONG_AGO = { startedAt: "2026-01-01T09:00:00.000Z", finishedAt: "2026-01-01T09:05:10.000Z" };

const run = (id: string, record: Record<string, unknown> = {}, liveness?: RunLiveness, events: Record<string, unknown>[] = []): JudgedRun => ({
  ...runFactsOf({
    id, taskId: "t1", status: "completed", startedAt: "2026-12-30T09:00:00.000Z", finishedAt: "2026-12-30T09:05:10.000Z",
    commits: [{ sha: SHA, subject: "Add the sign-up page" }], ...record,
  })!,
  log: readLog(events, null),
  ...(liveness ? { liveness } : {}),
});
const running = (id: string, record: Record<string, unknown> = {}, liveness: RunLiveness = "live", events: Record<string, unknown>[] = []) =>
  run(id, { status: "running", finishedAt: undefined, commits: undefined, ...record }, liveness, events);
const finding = (id: string, outcome: string, more: Record<string, unknown> = {}) =>
  ({ id, reviewer: 1, title: `${id} title`, location: `src/${id}.ts:thing`, outcome, reason: `The reason of ${id}`, ...more });
const quick = (more: Record<string, unknown> = {}) => ({ quickReview: { model: "m", reviews: 2, usable: 2, findings: [], ...more } });

const task = (id: string, status: string) => ({ type: "task", id, title: id, slug: id, status });
const change = (fields: Record<string, unknown> = {}) =>
  ({ type: "change", id: "c1", title: "Sign up", slug: "c1", acceptanceCriteria: ["Works"], children: [task("t1", "completed")], ...fields });

function compose(runs: JudgedRun[], fields: Record<string, unknown> = {}, asked?: Building["asked"]) {
  const plan = readRequests(planOf({ product: [], changes: [change(fields)] } as unknown as V2Tree), null);
  const composed = composeRequests(plan, {
    runs, today: "2026-12-31", stuckAfter: 3, whereIs: (shas) => (shas.length > 0 ? "here" : "unknown"), ...(asked ? { asked } : {}),
  });
  const of = (kind: string) => composed.nodes.filter((n) => n.kind === kind);
  return { ...composed, of, request: of("request")[0]!, step: of("step")[0]! };
}

describe("why a problem ended as it did", () => {
  const why = (reason: string) => compose([run("r1", quick({ findings: [finding("q1", "fixed", { reason })] }))]).of("problem")[0]!.why;

  it.each([
    ["the fix session said it fixed it, but changed no file", "It was said to be fixed, but no file was changed."],
    ["the fix session's answer could not be read", "What became of it could not be read."],
    ["the fix session's answer left it out", "Nothing was said about it when the others were fixed."],
    ["the fix session skipped it without giving a reason", "It was skipped, and no reason was given."],
    ["fixed (the fix session gave no reason)", undefined],
    ["the fix session skipped it: the caller already checks it", "the caller already checks it"],
    ["the fix session skipped it: run npm test first", undefined],
    ["the tree held changes from before the run (--allow-dirty)", undefined],
    ["In packages/web/src/a.ts it returns", undefined],
    ["In a.ts it returns", "In a.ts it returns"],
  ])("says %s in plain words, or not at all", (reason, said) => {
    expect(why(reason)).toBe(said);
  });
});

describe("a request that is being built", () => {
  const events = [{ kind: "brief_loaded", at: "2026-12-30T09:00:01.000Z", summary: "" }];

  it("is building, with what its step recorded and nothing for what it did not", () => {
    const { request, step, of } = compose([running("r1", {}, "live", events)], { children: [task("t1", "in_progress")] });
    expect(request).toMatchObject({ stage: "building", lines: [{ said: "Works", by: "you" }] });
    expect(request).not.toHaveProperty("where");
    expect(step).toMatchObject({ state: "working", stage: "looking", stages: ["looking"], startedAt: "2026-12-30T09:00:00.000Z" });
    expect(step.log).toHaveLength(1);
    expect(step).not.toHaveProperty("seconds");
    expect(of("run")).toEqual([
      { id: "r1", kind: "run", label: "Build", state: "working", took: "so far", startedAt: "2026-12-30T09:00:00.000Z" },
    ]);
    expect(of("review")).toEqual([]);
  });

  it("shows its reviewers reading, then the problems being fixed, without an outcome that is not final", () => {
    const reading = compose([running("r1", quick({ stage: "reviewing", usable: 0 }))]);
    expect(reading.step).toMatchObject({ stage: "reviewing" });
    expect(reading.of("review").map((r) => [r.label, r.state])).toEqual([["Reviewer 1", "reading"], ["Reviewer 2", "reading"]]);

    const fixing = compose([running("r1", quick({ stage: "fixing", findings: [finding("q1", "deferred"), finding("q2", "dropped")] }))]);
    expect(fixing.of("problem").map((p) => [p.state, p.why])).toEqual([["fixing", undefined], ["not a problem", "The reason of q2"]]);
  });

  it("is at the stage it is in now, also when it went back to an earlier one", () => {
    const back = [
      ...events,
      { kind: "gate", at: "2026-12-30T09:01:00.000Z", summary: "Test gate failed", ok: false },
      { kind: "review_started", at: "2026-12-30T09:02:00.000Z", summary: "Quick review started" },
    ];
    expect(compose([running("r1", {}, "live", back)]).step.stage).toBe("reviewing");
    expect(compose([run("r1", {}, undefined, back)]).step.stage).toBe("saving");
  });

  describe("once its quick review is over and the tests are running", () => {
    const at = (kind: string, summary: string) => ({ kind, summary, at: "2026-12-30T09:01:00.000Z", detail: "a.ts" });
    const built = [...events, at("file_edited", "Edited a.ts")];
    const fixed = [...built, at("review_started", "Quick review fix: claude fixing 1 finding(s)"), at("file_edited", "Edited a.ts")];
    const fix = { vendor: "v", model: "m", findings: ["q1"], changedFiles: ["a.ts"] };
    const stageOf = (record: Record<string, unknown>, its: Record<string, unknown>[]) => compose([running("r1", record, "live", its)]).step.stage;

    it.each<[string, Record<string, unknown>, Record<string, unknown>[], string]>([
      ["reviewing when nothing was found", quick(), built, "reviewing"],
      ["fixing when the fix was not checked", quick({ fix }), fixed, "fixing"],
      ["checking when the check of the fix ran", quick({ fix: { ...fix, checks: [{ passed: true, findings: [] }] } }), fixed, "checking"],
    ])("stays at %s, and does not go back or claim the tests", (_, record, its, stage) => {
      expect(stageOf(record, its)).toBe(stage);
    });

    it.each<[string, Record<string, unknown>[], string]>([
      ["a second opinion", [at("review_started", "Pair review (codex) started on x")], "second opinion"],
      ["the fix round after it", [at("review_started", "Pair review (codex) started on x"), at("review_started", "Fix round 1/2: claude")], "fixing"],
      ["the tests, once they started", [at("gate_started", "Running the full test suite")], "testing"],
      ["the tests, once they are recorded", [at("gate", "Test gate passed")], "testing"],
    ])("goes on to %s", (_, later, stage) => {
      expect(stageOf(quick({ fix: { ...fix, checks: [{ passed: true, findings: [] }] } }), [...fixed, ...later])).toBe(stage);
    });

    it("is where its log says when no reviewer read anything", () => {
      expect(stageOf(quick({ notRun: "no change to review" }), built)).toBe("building");
    });
  });

  it("is testing while its tests run, and not once it ended in the middle of them", () => {
    const started = [
      ...events,
      { kind: "file_edited", at: "2026-12-30T09:01:00.000Z", summary: "Edited a.ts", detail: "a.ts" },
      { kind: "gate_started", at: "2026-12-30T09:02:00.000Z", summary: "Running the full test suite", detail: "pnpm test" },
    ];
    expect(compose([running("r1", {}, "live", started)]).step).toMatchObject({ stage: "testing", stages: ["looking", "building", "testing"] });
    for (const ended of [running("r1", {}, "orphaned", started), run("r1", { status: "failed", commits: undefined }, undefined, started)]) {
      expect(compose([ended]).step).toMatchObject({ stage: "building", stages: ["looking", "building"] });
    }
  });

  it("says when a build has gone quiet, and keeps showing it", () => {
    const { request } = compose([running("r1", {}, "unknown")]);
    expect(request).toMatchObject({ stage: "building", trouble: "The build has gone quiet." });
  });

  it("carries the progress of a request nobody split on a step that stands in", () => {
    const { request, step, edges } = compose([running("r1", { taskId: "c1" }, "live", events)], { children: [] });
    expect(request).toMatchObject({ stage: "building", size: 1 });
    expect(step).toMatchObject({ id: "c1:step", label: "Sign up", state: "working", stage: "looking" });
    expect(edges).toContainEqual({ kind: "step-of", from: "c1:step", to: "c1" });
    expect(compose([], { children: [] }).of("step")).toEqual([]);
  });
});

describe("a finished build", () => {
  it("leaves its request to be tried, with how long it took, what it saved and where that is", () => {
    const { request, step, of, edges } = compose([run("r1")]);
    expect(request).toMatchObject({ stage: "trying", where: "here", lines: [{ said: "Works", by: "you" }] });
    expect(request).not.toHaveProperty("keptOn");
    expect(step).toMatchObject({ state: "done", seconds: 310, stage: "saving", stages: ["saving"] });
    expect(of("run")[0]).toMatchObject({ state: "finished", took: "5m 10s", seconds: 310 });
    expect(of("save")).toEqual([{ id: SHA, kind: "save", label: "Add the sign-up page", ref: "cccccccc" }]);
    expect(edges).toEqual(expect.arrayContaining([
      { kind: "run-of", from: "r1", to: "c1" }, { kind: "saved-by", from: SHA, to: "r1" },
    ]));
  });

  it("is kept once applied, and the day of the first kept result does not count one still to be tried", () => {
    const done = { status: "completed", completedAt: "2026-12-30T10:00:00.000Z" };
    expect(compose([run("r1")], done).firstKept).toBeUndefined();
    expect(compose([run("r1")], done).request.stage).toBe("trying");
    expect(compose([run("r1", LONG_AGO)], done)).toMatchObject({ firstKept: "2026-12-30", request: { stage: "kept", keptOn: "2026-12-30" } });
    expect(compose([run("r1")], { ...done, appliedAt: "2026-12-30T11:00:00.000Z" }).request.stage).toBe("kept");
  });

  it("is still to be tried after 30 days while its request is open, whatever became of its builds' records", () => {
    const open = { status: "in_progress" };
    for (const runs of [[run("r1", LONG_AGO)], []]) {
      const { request } = compose(runs, open);
      expect(request).toMatchObject({ stage: "trying", lines: [{ said: "Works", by: "you" }] });
      for (const field of ["turn", "held"]) expect(request).not.toHaveProperty(field);
    }
    expect(compose([run("r1", LONG_AGO)], { ...open, children: [task("t1", "completed"), task("t2", "pending")] }).request.stage).toBe("ready");
  });

  it("is still to be tried when what is left of its build says that it was stopped", () => {
    const stopped = new Map([["c1", { is: "stopped" as const, step: "t1", since: "2026-12-30T11:00:00.000Z" }]]);
    expect(compose([run("r1")], { status: "in_progress" }, stopped).request.stage).toBe("trying");
  });

  it("is still being built until its build is over, though its last step is finished and applied", () => {
    const appliedAt = "2026-12-30T11:00:00.000Z", done = { status: "completed", completedAt: appliedAt, appliedAt };
    const going = new Map([["c1", { is: "going" as const, step: "t1", since: appliedAt }]]);
    expect(compose([run("r1")], done, going).request.stage).toBe("building");
  });

  it("does not leave a request to be tried while a request inside it is open", () => {
    const inner = (status: string) => ({ type: "change", id: "c2", title: "Inner", slug: "c2", status });
    const stage = (status: string) => compose([run("r1")], { children: [task("t1", "completed"), inner(status)] }).nodes.find((n) => n.id === "c1")!.stage;
    expect(stage("pending")).toBe("ready");
    expect(stage("completed")).toBe("trying");
  });

  it("leaves every line to the person: no run records which line a test checks", () => {
    const tested = run("r1", {
      structuredSummary: { postRunTests: { ran: true, passed: true, targetedFiles: ["src/catalog-users.test.ts"] } },
      testGate: { ran: true, passed: true, packages: [] },
    });
    const { request } = compose([tested], { acceptanceCriteria: ["Users can log out", "The users catalog opens"] });
    expect(request.lines).toEqual([{ said: "Users can log out", by: "you" }, { said: "The users catalog opens", by: "you" }]);
  });
});

describe("the reviews of a step", () => {
  const settled = quick({
    failures: ["reviewer 2: the reply held no usable report"],
    findings: [finding("q1", "fixed"), finding("q2", "deferred"), finding("q3", "dropped"), finding("q4", "deferred", { reviewer: undefined, check: 1 })],
    reviewersByFile: { "src/q1.ts": 2 }, reviewersByTitle: { "q1 title": 2 },
    fix: { vendor: "claude", model: "m", findings: ["q1"], changedFiles: ["a"], checks: [{ passed: true, findings: ["q4"] }] },
  });

  it("send each problem once, under who raised it, with what became of it and why", () => {
    const { step, of, edges } = compose([run("r1", settled)]);
    expect(step.stages).toEqual(["reviewing", "fixing", "checking", "saving"]);
    expect(of("review").map((r) => [r.id, r.label, r.reads, r.state])).toEqual([
      ["r1:reviewer-1", "Reviewer 1", "the change", "finished"],
      ["r1:reviewer-2", "Reviewer 2", "the change", "failed"],
      ["r1:check-1", "Check of the fix", "the fix", "finished"],
    ]);
    expect(of("problem").map((p) => [p.id, p.label, p.where, p.state, p.why])).toEqual([
      ["r1:q1", "q1 title", "q1.ts", "fixed", "The reason of q1"],
      ["r1:q2", "q2 title", "q2.ts", "later", "The reason of q2"],
      ["r1:q3", "q3 title", "q3.ts", "not a problem", "The reason of q3"],
      ["r1:q4", "q4 title", "q4.ts", "later", "The reason of q4"],
    ]);
    expect(edges.filter((e) => e.kind === "raised-by").map((e) => e.to)).toEqual(["r1:reviewer-1", "r1:reviewer-1", "r1:reviewer-1", "r1:check-1"]);
    expect(edges.filter((e) => e.kind === "review-of").every((e) => e.to === "t1")).toBe(true);
  });

  it("never say how many reviewers raised a problem", () => {
    const twice = quick({ findings: [finding("q1", "fixed"), finding("q2", "fixed", { reviewer: 2, location: "src/q1.ts:thing" })] });
    const { of } = compose([run("r1", { ...twice })]);
    expect(of("problem")).toHaveLength(1);
    expect(Object.keys(of("problem")[0]!).sort()).toEqual(["id", "kind", "label", "order", "state", "where", "why"]);
    expect(JSON.stringify(compose([run("r1", settled)]).nodes)).not.toMatch(/reviewersBy/);
  });

  it("say the fix was undone and why, without the output of the command that failed", () => {
    const why = "validation failed after the fix: pnpm test exited 1 at /Users/ann/shop";
    const undone = quick({
      findings: [finding("q1", "deferred", { reason: `the fix was undone: ${why}` })],
      fix: { vendor: "v", model: "m", findings: ["q1"], changedFiles: [], undone: why },
    });
    const { step, of } = compose([run("r1", undone)]);
    expect(step.undone).toBe("The project did not pass its checks with the fix in.");
    expect(of("problem")[0]).toMatchObject({ state: "later", why: "The fix was undone." });
  });

  it("say a problem is left for later once the build that was fixing it is gone", () => {
    const record = quick({ stage: "fixing", findings: [finding("q1", "deferred")] });
    expect(compose([running("r1", record, "orphaned")]).of("problem").map((p) => [p.state, p.why])).toEqual([["later", "The reason of q1"]]);
  });

  it("show nobody when no reviewer read anything", () => {
    expect(compose([run("r1", quick({ notRun: "no change to review" }))]).of("review")).toEqual([]);
  });

  it("show another assistant's pass as a second opinion", () => {
    const events = [{ kind: "review_started", summary: "Pair review (codex) started on x" }, { kind: "review_report", summary: "Review report written", ok: true }];
    expect(compose([run("r1", {}, undefined, events)]).of("review")).toMatchObject([{ label: "Second opinion", reads: "everything", state: "finished" }]);
  });
});

describe("a build that went wrong", () => {
  const open = { children: [task("t1", "pending")] };
  const failed = (id: string, day: number, more: Record<string, unknown> = {}) => run(id, {
    status: "failed", commits: [], startedAt: `2026-12-${day}T09:00:00.000Z`, error: "Error: ENOENT /Users/ann/shop at run.js:12",
    diagnosis: { class: "claim-lost", summary: "Another worktree took the task (/Users/ann/other).", actions: [], attempt: { n: 1, of: 3 } }, ...more,
  });

  it("gives its request one plain sentence, and nothing the record says in its own words", () => {
    const { request, of } = compose([failed("r1", 30)], open);
    expect(request).toMatchObject({ stage: "ready", trouble: "This build stopped because another copy of the project took the work over." });
    expect(of("run")[0]).toMatchObject({ state: "finished", failed: true });
    expect(JSON.stringify(compose([failed("r1", 30)], open).nodes)).not.toMatch(/ann|ENOENT|worktree|run\.js/);
  });

  it.each([
    "You've hit your 5-hour limit · resets 3:40am (America/New_York) · out of usage credits",
    "You've hit your usage limit. Upgrade your plan or try again in 3 days.",
    "Claude AI usage limit reached|1767170400",
  ])("tells a person the plan ran out when the AI said %j", (error) => {
    const { request } = compose([failed("r1", 30, { error, diagnosis: undefined })], open);
    expect(request.trouble).toBe("The AI reached its plan's limit, so the build stopped.");
  });

  it("does not take a limit in a command's output for the plan's", () => {
    const { request } = compose([failed("r1", 30, { error: `${"x".repeat(300)} hit your rate limit`, diagnosis: undefined })], open);
    expect(request).toMatchObject({ trouble: "The build stopped before it finished.", troubleWhy: "n-dx could not tell why." });
  });

  it.each(["reviewing", "fixing", "testing", "checking"])("says a build whose process is gone while %s stopped, and nobody reads it anymore", (stage) => {
    const { request, step, of } = compose([running("r1", quick({ stage }), "orphaned")], open);
    expect(request).toMatchObject({ stage: "ready", trouble: "The build stopped before it finished." });
    expect(step.state).not.toBe("working");
    expect(of("run").map((r) => [r.state, r.failed])).toEqual([["finished", true]]);
    expect(of("review").map((r) => r.state)).toEqual(stage === "reviewing" ? ["failed", "failed"] : ["finished", "finished"]);
  });

  it("keeps a build on another computer as it was recorded, and says it can't tell whether it is still going", () => {
    const { request, step, of } = compose([running("r1", quick({ stage: "reviewing" }), "foreign")], open);
    expect(request).toMatchObject({
      stage: "building", trouble: "This build was started on another computer.", troubleWhy: "n-dx can't tell from here whether it is still running.",
      elsewhere: true,
    });
    // Any other trouble is one a person can do something about.
    for (const liveness of ["live", "unknown", "orphaned"] as const) {
      expect(compose([running("r1", {}, liveness), running("r2", {}, liveness === "orphaned" ? undefined : "foreign")], open).request).not.toHaveProperty("elsewhere");
    }
    expect(step).toMatchObject({ state: "working", stage: "reviewing" });
    expect([...of("run"), ...of("review")].map((n) => n.state)).toEqual(["working", "reading", "reading"]);
  });

  it("says nothing of which files a fix changed, whether that is empty or was not recorded", () => {
    const fix = { vendor: "v", model: "m", findings: ["q1"], checks: [] };
    const [missing, none] = [fix, { ...fix, changedFiles: [] }].map((its) => {
      const { nodes, edges } = compose([run("r1", quick({ findings: [finding("q1", "fixed")], fix: its }))]);
      return JSON.stringify([nodes, edges]);
    });
    expect(missing).toBe(none);
  });

  it("says a build whose process is gone stopped", () => {
    expect(compose([running("r1", {}, "orphaned")], open).request).toMatchObject({ stage: "ready", trouble: "The build stopped before it finished." });
  });

  it("says it won't start again once it failed as often as the settings allow", () => {
    const three = [failed("r1", 28), failed("r2", 29), failed("r3", 30)];
    expect(compose(three, open).request).toMatchObject({ stuck: true, troubleWhy: expect.stringContaining("3 times in a row") });
    expect(compose(three.slice(1), open).request).not.toHaveProperty("stuck");
    expect(compose([three[0]!, run("ok", { startedAt: "2026-12-29T10:00:00.000Z" }), three[2]!], open).request.troubleWhy).not.toContain("in a row");
  });

  it("names only the person's own unsaved files, and only of a build on this computer", () => {
    const record = {
      diagnosis: undefined, host: hostname(),
      unsavedBefore: ["notes.txt", "same.txt", ".rex/config.json"].map((path) => ({ path, file: "1", index: "" })),
      unsavedTouched: ["notes.txt", "copy-of-notes.txt", ".rex/config.json"],
    };
    const troubleOn = (more: Record<string, unknown> = {}) => compose([failed("r1", 30, { ...record, ...more })], open).request.trouble;
    expect(troubleOn()).toBe("The build stopped because notes.txt, a file of your own, changed while it was running.");
    for (const more of [{ host: "another-computer" }, { unsavedBefore: undefined }, { unsavedTouched: undefined }]) {
      expect(troubleOn(more)).toBe("The build stopped before it finished.");
    }
  });

  it("is over once a newer build is running or the step is done", () => {
    expect(compose([failed("r1", 29), running("r2")], open).request).not.toHaveProperty("trouble");
    expect(compose([failed("r1", 29)]).request).not.toHaveProperty("trouble");
  });

  it("is not trouble when a person stopped it", () => {
    expect(compose([run("r1", { status: "cancelled", commits: [] })], open).request).not.toHaveProperty("trouble");
  });
});

describe("a build whose run has ended while this app still has it as going on", () => {
  const began = "2026-12-30T09:00:00.000Z", two = { children: [task("t1", "in_progress"), task("t2", "pending")] };
  const COMING = ["c1:waiting", "working", undefined];
  const going = (more: Partial<AskedBuild> = {}) => new Map<string, AskedBuild>([["c1", { is: "going", step: "t1", since: began, began, ...more }]]);
  const events = [{ kind: "file_edited", at: "2026-12-30T09:01:00.000Z", summary: "Edited a.ts", detail: "a.ts" }];
  const ended = (more: Record<string, unknown> = {}, liveness?: RunLiveness) =>
    run("r1", { status: "failed", commits: [], startedAt: "2026-12-30T09:00:01.000Z", ...more }, liveness, events);
  const shown = ({ of }: ReturnType<typeof compose>) => of("run").map((r) => [r.id, r.state, r.failed]);

  it.each<[string, JudgedRun]>([
    ["failed", ended()], ["was called off", ended({ status: "cancelled" })],
    ["lost its process", ended({ status: "running", finishedAt: undefined }, "orphaned")],
  ])("is one build that is going on, at the step where it was, when it %s", (_, last) => {
    const composed = compose([last], two, going());
    expect(shown(composed)).toEqual([["r1", "working", undefined]]);
    expect(composed.request).toMatchObject({ stage: "building" });
    expect(composed.request.trouble).toBeUndefined();
    expect(composed.step).toMatchObject({ id: "t1", state: "working", stage: "building" });
    expect(composed.step).not.toHaveProperty("seconds");
  });

  it("is the same for a request nobody split", () => {
    expect(shown(compose([ended({ taskId: "c1" })], { children: [] }, going({ step: "c1" })))).toEqual([["r1", "working", undefined]]);
  });

  it("is never a run from before this start, nor that of another step", () => {
    expect(shown(compose([ended({ startedAt: "2026-12-30T08:00:00.000Z" })], two, going()))).toEqual([COMING, ["r1", "finished", true]]);
    expect(shown(compose([ended({ taskId: "t2" })], two, going()))).toEqual([COMING, ["r1", "finished", true]]);
  });

  it("still has its coming build while it starts, and once its step is done", () => {
    expect(shown(compose([ended()], two, going({ began: undefined })))).toEqual([COMING, ["r1", "finished", true]]);
    const done = { children: [task("t1", "completed"), task("t2", "pending")] };
    expect(shown(compose([ended({ status: "completed" })], done, going()))).toEqual([COMING, ["r1", "finished", undefined]]);
  });
});

it("sends a commit once, with the build that made it, when builds of two requests recorded it", () => {
  const plan = readRequests(planOf({
    product: [], changes: [change(), change({ id: "c2", slug: "c2", children: [task("t2", "completed")] })],
  } as unknown as V2Tree), null);
  const later = run("r2", { taskId: "t2", startedAt: "2026-12-30T10:00:00.000Z", finishedAt: "2026-12-30T10:05:00.000Z" });
  const { nodes, edges } = composeRequests(plan, { runs: [later, run("r1")], today: "2026-12-31", stuckAfter: 3, whereIs: () => "here" });
  expect(nodes.filter((n) => n.kind === "save")).toHaveLength(1);
  expect(edges.filter((e) => e.kind === "saved-by").map((e) => e.to)).toEqual(["r1"]);
});

describe("why a request that would not be started is held", () => {
  const failed = (record: Record<string, unknown> = {}) => run("r1", { status: "failed", commits: [], ...record });
  const heldBy = (runs: JudgedRun[], fields: Record<string, unknown> = { children: [task("t1", "deferred")] }) => compose(runs, fields).request.held;

  it("is failed when the build of what was put off failed last, and put off otherwise", () => {
    expect(heldBy([failed()])).toBe("failed");
    expect(heldBy([failed({ status: "timeout" })])).toBe("failed");
    expect(heldBy([failed({ taskId: "c1" })], { status: "deferred", children: [] })).toBe("failed");
    expect(heldBy([])).toBe("put off");
    expect(heldBy([failed(), run("r2", { startedAt: "2026-12-30T10:00:00.000Z" })])).toBe("put off");
    // Hench leaves the request in line after these, so a person put it off.
    for (const status of ["error_transient", "budget_exceeded", "cancelled"]) expect(heldBy([failed({ status })])).toBe("put off");
    // The build of another step failed.
    expect(heldBy([failed({ taskId: "t2" })], { children: [task("t1", "deferred"), task("t2", "completed")] })).toBe("put off");
  });

  it("says nothing of it for one that is still in line", () => {
    const { request } = compose([failed()], { children: [task("t1", "pending")] });
    expect(request).toMatchObject({ turn: 1 });
    expect(request).not.toHaveProperty("held");
  });
});

describe("the numbers in line", () => {
  const node = (id: string, status: string, more: Record<string, unknown> = {}) =>
    ({ type: "change", id, title: id, slug: id, acceptanceCriteria: ["Works"], children: [task(`${id}-1`, status)], ...more });
  const line = (changes: unknown[], runs: JudgedRun[], asked?: Building["asked"]) => {
    const plan = readRequests(planOf({ product: [], changes } as unknown as V2Tree), null);
    const { nodes } = composeRequests(plan, { runs, today: "2026-12-31", stuckAfter: 3, whereIs: () => "here", ...(asked ? { asked } : {}) });
    return Object.fromEntries(nodes.filter((n) => n.kind === "request").map((n) => [n.id, n.turn ?? n.held ?? n.stage]));
  };

  it("count only what still waits", () => {
    const changes = [node("a", "in_progress", { status: "in_progress" }), node("b", "pending"), node("c", "pending")];
    expect(line(changes, [running("r1", { taskId: "a-1" })])).toEqual({ a: "building", b: 1, c: 2 });
    // One that waits for room on the computer, and one that somebody stopped.
    for (const [is, stage] of [["waiting", "building"], ["stopped", "out"]] as const) {
      const asked = new Map([["b", { is, step: "b-1", since: "2026-12-30T11:00:00.000Z" }]]);
      expect(line([node("a", "pending"), node("b", "pending"), node("c", "pending")], [], asked)).toEqual({ a: 1, b: stage, c: 2 });
    }
  });

  it("leave out one that failed too often, which says that it failed", () => {
    const failed = [28, 29, 30].map((day) => run(`r${day}`, {
      taskId: "a-1", status: "failed", commits: [], startedAt: `2026-12-${day}T09:00:00.000Z`, finishedAt: `2026-12-${day}T09:05:00.000Z`,
    }));
    expect(line([node("a", "pending"), node("b", "pending")], failed)).toEqual({ a: "failed", b: 1 });
    expect(line([node("a", "pending"), node("b", "pending")], failed.slice(1))).toEqual({ a: 1, b: 2 });
    // What else holds it is still what is said.
    expect(line([node("a", "blocked"), node("b", "pending")], failed)).toEqual({ a: "blocked", b: 1 });
  });
});

it("leaves out a run whose task is not in the plan", () => {
  expect(compose([run("r1", { taskId: "gone" })]).of("run")).toEqual([]);
});
