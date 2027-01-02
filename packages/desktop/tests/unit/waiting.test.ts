import { describe, expect, it } from "vitest";

import { hubOrigin } from "../../src/shared/addresses.js";
import { mayRaise, needsOf, parseAppAnswer, takeAnswer, type AppAnswer, type Known } from "../../src/shared/waiting.js";

type Fields = Record<string, unknown>;
const request = (id: string, fields: Fields) => ({ id, kind: "request", label: `Request ${id}`, stage: "ready", ...fields });
const ai = (state: string, fields: Fields = {}) => ({ id: "claude", kind: "assistant", label: "Claude", state, ...fields });

function answer(nodes: object[], gaps: string[] = [], edges: object[] = []): AppAnswer {
  const parsed = parseAppAnswer({ contract: 1, now: "2026-06-17T09:40:00Z", nodes, edges, gaps: gaps.map((about) => ({ about, said: "x" })) });
  if (!parsed) throw new Error("not an answer");
  return parsed;
}

/** Takes the answers in turn and says what each one raised. */
function raised(...answers: AppAnswer[]): string[][] {
  let known: Known | null = null;
  return answers.map((one) => {
    const took = takeAnswer(known, one);
    known = took.known;
    return took.notices.map((n) => `${n.kind} ${n.about}`);
  });
}

const BUILDING = request("a", { stage: "building" });
const TRYING = request("a", { stage: "trying" });
const FAILED = request("a", { trouble: "The build stopped" });

describe("what is raised", () => {
  it("says once that a build is ready to try", () => {
    const { known } = takeAnswer(null, answer([BUILDING]));
    expect(takeAnswer(known, answer([TRYING])).notices).toEqual([
      { kind: "ready", about: "a", title: "Request a is ready to try", body: "Try it, then keep it or undo it.", page: "/result/a" },
    ]);
    expect(raised(answer([BUILDING]), answer([TRYING]), answer([TRYING]))).toEqual([[], ["ready a"], []]);
  });

  it("says once that a build went wrong, with the project's own sentence", () => {
    const { known } = takeAnswer(null, answer([BUILDING]));
    expect(takeAnswer(known, answer([FAILED])).notices).toEqual([
      { kind: "trouble", about: "a", title: "Request a", body: "The build stopped.", page: "/building/a" },
    ]);
    expect(raised(answer([BUILDING]), answer([FAILED]), answer([request("a", { trouble: "Another reason." })]))).toEqual([[], ["trouble a"], []]);
  });

  it("says once that a build went quiet, and that it is ready after all", () => {
    const quiet = request("a", { stage: "building", trouble: "Nothing has been heard from it for a while." });
    expect(raised(answer([BUILDING]), answer([quiet]), answer([quiet]), answer([TRYING]))).toEqual([[], ["trouble a"], [], ["ready a"]]);
  });

  it("calls a result with something wrong not ready, and says what is wrong on the result's page", () => {
    const { known } = takeAnswer(null, answer([BUILDING]));
    const { notices } = takeAnswer(known, answer([request("a", { stage: "trying", trouble: "One line isn't met." })]));
    expect(notices.map((n) => [n.kind, n.page])).toEqual([["trouble", "/result/a"]]);
  });

  it("says once that an AI was signed out", () => {
    const { known } = takeAnswer(null, answer([ai("connected")]));
    expect(takeAnswer(known, answer([ai("signed out")])).notices).toEqual([
      { kind: "signed-out", about: "claude", title: "Claude was signed out", body: "Builds that use it wait until it is signed in again.", page: "/usage" },
    ]);
    expect(raised(answer([ai("connected")]), answer([ai("signed out")]), answer([ai("signed out")]))).toEqual([[], ["signed-out claude"], []]);
    expect(raised(answer([ai("connected")]), answer([ai("at its limit")]))).toEqual([[], []]);
  });

  it("raises the same thing again only after it was in order in between", () => {
    expect(raised(answer([BUILDING]), answer([FAILED]), answer([BUILDING]), answer([FAILED]))).toEqual([[], ["trouble a"], [], ["trouble a"]]);
    expect(raised(answer([ai("connected")]), answer([ai("signed out")]), answer([ai("connected")]), answer([ai("signed out")])))
      .toEqual([[], ["signed-out claude"], [], ["signed-out claude"]]);
  });

  it("raises nothing that was already waiting, which after a restart is everything", () => {
    expect(raised(answer([TRYING, request("b", { trouble: "It stopped." }), ai("signed out")]))).toEqual([[]]);
  });

  it("does not call an AI signed out when it is only now that somebody looked for it", () => {
    expect(raised(answer([BUILDING], ["computer"]), answer([BUILDING, ai("signed out")]))).toEqual([[], []]);
    // One that was known and could not be read for a while is compared with what was known.
    expect(raised(answer([ai("connected")]), answer([], ["computer"]), answer([ai("signed out")]))).toEqual([[], [], ["signed-out claude"]]);
  });

  it("raises nothing for a build on another computer", () => {
    const away = request("a", { stage: "building", elsewhere: true, trouble: "It was started on another computer." });
    expect(raised(answer([request("a", {})]), answer([away]))).toEqual([[], []]);
  });

  it("says that a build went wrong here after the same request failed on another computer", () => {
    const away = request("a", { stage: "building", elsewhere: true, trouble: "It was started on another computer." });
    expect(raised(answer([away]), answer([FAILED]), answer([FAILED]))).toEqual([[], ["trouble a"], []]);
  });

  it.each(["plan", "runs"])("raises nothing and settles nothing with a gap about %s", (gap) => {
    // Gone from the incomplete answer and back in the next one: that is no news.
    expect(raised(answer([TRYING]), answer([], [gap]), answer([TRYING]))).toEqual([[], [], []]);
    // What came up meanwhile is told by the next complete answer, once.
    expect(raised(answer([BUILDING]), answer([TRYING], [gap]), answer([TRYING]), answer([TRYING]))).toEqual([[], [], ["ready a"], []]);
    // A first answer that is incomplete is not what the next is compared with.
    expect(raised(answer([], [gap]), answer([TRYING]))).toEqual([[], []]);
  });

  it("goes on counting what an incomplete answer leaves out, and stops when a complete one does", () => {
    const first = takeAnswer(null, answer([TRYING]));
    const partly = takeAnswer(first.known, answer([request("b", { question: "Which?" })], ["plan"]));
    expect(partly.known.needs.map((n) => n.id).sort()).toEqual(["ask-b", "try-a"]);
    expect(takeAnswer(partly.known, answer([])).known.needs).toEqual([]);
  });

  it("goes on counting what went wrong while the builds can't be read, unless the plan settles it", () => {
    const count = (now: object, gap: string) =>
      takeAnswer(takeAnswer(null, answer([FAILED, request("b", { question: "Which?" })])).known, answer([now], [gap])).known.needs.map((n) => n.id).sort();
    // The request is there, and what its build came to is not.
    expect(count(request("a", {}), "runs")).toEqual(["ask-b", "stuck-a"]);
    expect(count(request("a", { stage: "out" }), "runs")).toEqual(["ask-b"]);
    expect(count(request("b", {}), "runs")).toEqual(["stuck-a"]);
    // With the builds read, a request that is there says itself how it stands.
    expect(count(request("a", {}), "plan")).toEqual(["ask-b"]);
  });

  it("is not held back by a gap about anything else", () => {
    expect(raised(answer([BUILDING], ["usage", "code", "logs"]), answer([TRYING], ["usage"]))).toEqual([[], ["ready a"]]);
  });

  it("shortens a very long name, and says text as one line of plain text", () => {
    const { known } = takeAnswer(null, answer([BUILDING]));
    const long = takeAnswer(known, answer([request("a", { stage: "trying", label: "word ".repeat(60) })])).notices[0]!;
    expect(long.title.length).toBeLessThan(100);
    expect(long.title).toMatch(/word… is ready to try$/);
    const odd = takeAnswer(known, answer([request("a", { label: "<b>One</b>\n‮two", trouble: "x".repeat(900) })])).notices[0]!;
    expect(odd.title).toBe("<b>One</b> two");
    expect(odd.body.length).toBeLessThan(210);
  });

  it("encodes the id in the page's address", () => {
    const { known } = takeAnswer(null, answer([]));
    expect(takeAnswer(known, answer([request("../a?b", { stage: "trying" })])).notices[0]!.page).toBe("/result/..%2Fa%3Fb");
  });
});

describe("when a build ended", () => {
  const START = "2026-06-17T09:00:00.000Z";
  const run = (id: string, fields: Fields) => ({ id, kind: "run", label: "Build", state: "finished", startedAt: START, ...fields });
  const withRuns = (req: object, ...runs: { id: string }[]) => answer([req, ...runs], [], runs.map(({ id }) => ({ kind: "run-of", from: id, to: "a" })));
  /** How long after START what the last answer raised had ended at the latest. */
  const ended = (...answers: AppAnswer[]) => {
    let known: Known | null = null, last: (number | undefined)[] = [];
    for (const one of answers) {
      const took = takeAnswer(known, one);
      known = took.known;
      last = took.notices.map((n) => n.endedBy && n.endedBy - Date.parse(START));
    }
    return last;
  };

  it("is its start and its length, which is recorded in whole seconds", () => {
    expect(ended(answer([BUILDING]), withRuns(TRYING, run("one", { seconds: 60 })))).toEqual([60_500]);
  });

  it("is the last one's since the last look", () => {
    const first = run("one", { seconds: 60 }), crashed = run("old", {});
    expect(ended(withRuns(BUILDING, first), withRuns(FAILED, first, run("two", { seconds: 90 }), run("three", { seconds: 80 })))).toEqual([90_500]);
    // An old one that nobody recorded the end of is no news.
    expect(ended(withRuns(BUILDING, crashed), withRuns(FAILED, crashed, run("two", { seconds: 90 })))).toEqual([90_500]);
    // What comes up with no build ended since the last look is not dated by an older one.
    expect(ended(withRuns(BUILDING, first), withRuns(TRYING, first))).toEqual([undefined]);
  });

  it("is not known for one that went quiet, one without an end, or one nobody recorded", () => {
    const going = run("one", { state: "working" });
    expect(ended(withRuns(BUILDING, going), withRuns({ ...BUILDING, trouble: "Quiet." }, going))).toEqual([undefined]);
    expect(ended(withRuns(BUILDING, going), withRuns(FAILED, run("one", {})))).toEqual([undefined]);
    expect(ended(withRuns(BUILDING, going), withRuns(FAILED, run("one", { seconds: 5, startedAt: "soon" })))).toEqual([undefined]);
    expect(ended(answer([BUILDING]), answer([TRYING]))).toEqual([undefined]);
  });
});

describe("parseAppAnswer", () => {
  it("refuses what is no answer, or one of another contract", () => {
    for (const body of [null, "x", {}, { contract: 2, nodes: [], edges: [] }, { contract: 1, nodes: {}, edges: [] }]) expect(parseAppAnswer(body)).toBeNull();
  });

  it("leaves out records it can't read, and still counts the others", () => {
    expect(needsOf(answer([{ id: 3 }, { kind: "request" }, TRYING], [], [null as never, { kind: "after" }])).map((n) => n.id)).toEqual(["try-a"]);
  });
});

describe("mayRaise", () => {
  const origin = hubOrigin(3117);
  const at = { projectId: "shop", worktreeKey: null };
  const onA = { page: "/result/a" };
  const front = (path: string | null, more = {}) => ({ notifications: true, since: 0, focused: true, origin, url: path === null ? null : origin + path, ...more });

  it("is silent about the very page in front, and about no other", () => {
    expect(mayRaise(at, onA, front("/p/shop/app/result/a?chrome=mac"))).toBe(false);
    expect(mayRaise(at, { page: "/result/a%20b" }, front("/p/shop/app/result/a%20b/"))).toBe(false);
    for (const path of ["/p/shop/app/", "/p/shop/app/result/b", "/p/shop/app/building/a", "/p/other/app/result/a", "/p/shop/w/k/app/result/a", null]) {
      expect(mayRaise(at, onA, front(path)), String(path)).toBe(true);
    }
  });

  it("speaks when that page is open behind another window, and never while notifications are off", () => {
    expect(mayRaise(at, onA, front("/p/shop/app/result/a", { focused: false }))).toBe(true);
    expect(mayRaise(at, onA, front(null, { notifications: false }))).toBe(false);
  });

  it("keeps quiet about what the records date before notifications came on, and about nothing else", () => {
    const from = front(null, { since: 1_000 });
    expect(mayRaise(at, { ...onA, endedBy: 999 }, from)).toBe(false);
    expect(mayRaise(at, { ...onA, endedBy: 1_000 }, from)).toBe(true);
    expect(mayRaise(at, onA, from)).toBe(true);
  });
});
