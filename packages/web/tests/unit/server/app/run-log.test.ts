/**
 * What a build did, told from its events without a path, a command or a stage nobody recorded.
 *
 * @see src/server/app/run-log.ts
 */
import { describe, it, expect } from "vitest";
import { furthest, LOG_LINES_SENT, readLog } from "../../../../src/server/app/run-log.js";

const ROOT = "/work/shop";
/** An event at second `s` of a minute, in this computer's own time. */
const event = (s: number, kind: string, summary = "", more: Record<string, unknown> = {}) =>
  ({ kind, summary, at: new Date(2026, 11, 31, 9, 38, s).toISOString(), ...more });
const edit = (s: number, path: string) => event(s, "file_edited", `Edited ${path}`, { detail: path });

describe("readLog", () => {
  it("tells a build in plain words, with the stage each thing belongs to", () => {
    const log = readLog([
      event(0, "brief_loaded", 'Brief loaded for "Sign up"', { detail: "model x, vendor claude" }),
      event(1, "files_read", "Read 2 files", { counts: { files: 2 } }),
      event(2, "files_read", "Read 3 files", { counts: { files: 3 } }),
      edit(3, "/work/shop/src/a.ts"), edit(4, "/work/shop/src/a.ts"), edit(5, "/work/shop/src/b.ts"),
      event(6, "tests_run", "Post-task tests passed", { ok: true, detail: "pnpm test" }),
      event(7, "review_started", "Quick review fix: claude fixing 6 finding(s)"),
      edit(8, "/work/shop/src/a.ts"),
      event(9, "review_started", "Pair review (codex) started on gpt"),
      event(10, "review_report", "Review report written — 0 finding(s)", { ok: true, detail: "/work/shop/.hench/reviews/x.json" }),
      event(11, "gate", "Test gate failed — 1/2 package(s)", { ok: false, detail: "web" }),
      event(12, "gate", "Commit gate passed — 2 commit(s)", { ok: true, counts: { commits: 2 } }),
      event(13, "run_finished", "Run completed", { ok: true }),
    ], ROOT);
    expect(log.lines).toEqual([
      "09:38:00 looking: Read the request",
      "09:38:01 looking: Read 5 files",
      "09:38:03 building: Changed 2 files",
      "09:38:06 testing: The tests passed",
      "09:38:07 fixing: Fixing what the reviewers found",
      "09:38:08 fixing: Changed one file",
      "09:38:09 second opinion: Another assistant started reading everything",
      "09:38:10 second opinion: Finished reading",
      "09:38:11 testing: The tests did not pass",
      "09:38:12 saving: Saved the change",
      "09:38:13 saving: Finished",
    ]);
    expect(log.secondOpinion).toBe("finished");
  });

  it("holds only the stages that were recorded", () => {
    const { stages } = readLog([event(0, "brief_loaded"), edit(1, "/work/shop/a.ts")], ROOT);
    expect([...stages]).toEqual(["looking", "building"]);
    expect(furthest(stages)).toBe("building");
    expect(furthest(new Set())).toBeUndefined();
  });

  it("says where a build is now, which can be a stage before the furthest it reached", () => {
    const log = readLog([
      event(0, "brief_loaded"), event(1, "gate", "Test gate failed", { ok: false }), event(2, "review_started", "Quick review started"),
    ], ROOT);
    expect(log.stage).toBe("reviewing");
    expect(furthest(log.stages)).toBe("testing");
  });

  it("is testing from the start of the tests until something later is recorded", () => {
    const started = [event(0, "brief_loaded"), edit(1, "/work/shop/a.ts"), event(2, "gate_started", "Running the full test suite", { detail: "pnpm test" })];
    const log = readLog(started, ROOT);
    expect(log.stage).toBe("testing");
    expect(log.lines.at(-1)).toBe("09:38:02 testing: Started the tests");
    // Nothing came of them yet.
    expect(furthest(log.stages)).toBe("building");
    const ended = readLog([...started, event(3, "gate", "Test gate passed", { ok: true })], ROOT);
    expect([ended.stage, furthest(ended.stages)]).toEqual(["testing", "testing"]);
    expect(readLog([...started, event(3, "gate", "Commit gate passed", { ok: true, counts: { commits: 1 } })], ROOT).stage).toBe("saving");
  });

  it.each([
    ["the tests did not run", event(1, "tests_run", "Post-task tests did not run", { ok: false, detail: "spawn failed" }), "The tests were not run", false],
    ["every check was skipped", event(1, "gate", "PHP guards skipped", { ok: true, counts: { checks: 0, failed: 0, skipped: 2 } }), "Some checks were skipped", false],
    ["an older record had no check to run", event(1, "gate", "PHP guards passed", { ok: true, counts: { checks: 0, failed: 0 } }), "Some checks were skipped", false],
    ["one check was skipped", event(1, "gate", "PHP guards passed — 1 check(s) skipped", { ok: true, counts: { checks: 1, failed: 0, skipped: 1 } }), "Some checks were skipped", true],
    ["one was skipped and one failed", event(1, "gate", "PHP guards failed — 1 check(s)", { ok: false, counts: { checks: 1, failed: 1, skipped: 1 } }), "The tests did not pass", true],
    ["an older record has no counts", event(1, "gate", "PHP guards passed", { ok: true }), "The tests passed", true],
    ["they ran and failed", event(1, "tests_run", "Post-task tests failed (full suite)", { ok: false }), "The tests did not pass", true],
  ] as const)("tells tests that ran from those that did not: %s", (_, its, said, tested) => {
    const { lines, stages } = readLog([event(0, "brief_loaded"), its], ROOT);
    expect(lines.at(-1)).toBe(`09:38:01 testing: ${said}`);
    expect(stages.has("testing")).toBe(tested);
  });

  it("says what became of the work, and never that work was lost when a build changed nothing", () => {
    const gate = (ok: boolean, commits: number) => event(9, "gate", "Commit gate: 1 path(s) left uncommitted", { ok, counts: { commits, uncommitted: ok ? 0 : 1 } });
    const end = (...events: Record<string, unknown>[]) => {
      const { stages, lines } = readLog([event(0, "brief_loaded"), ...events], ROOT);
      return [furthest(stages), lines.at(-1)!.slice("09:38:09 ".length)];
    };
    expect(end(gate(false, 0))).toEqual(["looking", "looking: Read the request"]);
    expect(end(edit(1, "/work/shop/a.ts"), gate(false, 0))).toEqual(["building", "building: The work was not saved"]);
    // A file left over is nearly always the plan's own.
    for (const ok of [true, false]) expect(end(edit(1, "/work/shop/a.ts"), gate(ok, 2))).toEqual(["saving", "saving: Saved the change"]);
  });

  it("leaves out a file written outside the project", () => {
    expect(readLog([edit(0, "/tmp/notes.txt"), edit(1, "/work/shopping/a.ts")], ROOT)).toEqual({ stages: new Set(), lines: [] });
  });

  it("does not say a review by the same assistant is a second opinion", () => {
    const log = readLog([event(0, "review_started", "Adversarial review started on x"), event(1, "review_report", "Adversarial review did not complete (timeout)", { ok: false })], ROOT);
    expect(log.secondOpinion).toBeUndefined();
    expect([...log.stages]).toEqual(["reviewing"]);
  });

  it("keeps the newest lines when there are too many", () => {
    const events = Array.from({ length: 60 }, (_, i) => event(i, "retry", `Retrying (${i})`));
    const { lines } = readLog(events, ROOT);
    expect(lines).toHaveLength(LOG_LINES_SENT);
    expect(lines.at(-1)).toMatch(/^09:38:59 /);
  });
});
