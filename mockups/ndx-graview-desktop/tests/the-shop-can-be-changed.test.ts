import { createMemoryAdapter } from "@graview/core";
import { openStore } from "@graview/ship/browser";
import { describe, expect, test } from "vitest";
import { PLANS, workFor } from "../src/data/building.js";
import { seed, TODAY } from "../src/data/seed.js";
import { agreed, arriving, asked, checking, drafts, pricesNow, joined as joinedTo, SCENES, understand, draftOf, EXAMPLES } from "../src/data/words.js";
import { asksUs, missing, sense } from "../src/data/asks.js";
import { already, pieces, tooLittle, wantsBetter, waysToBetter } from "../src/data/reading.js";
import { sketchFor } from "../src/data/sketches.js";
import { foundIn, joinIn, newHere, SHARED, STARTS } from "../src/data/projects.js";
import { nextFor, startsOf } from "../src/ui/first-change.js";
import { behind, sketchOf } from "../src/ui/sketch.js";
import { app } from "../src/domain/app.js";
import { policy } from "../src/domain/policy.js";
import { STAGE } from "../src/domain/schema.js";
import { advance } from "../src/ui/builder.js";
import { again, ago, act, checksOf, CLAUDE, leftIn, needs, keptBy, livesIn, people, read, reviewed, runsOut, soFar, usedOf, whoSees, worktrees, YOU } from "../src/ui/model.js";
import { reply } from "../src/ui/replies.js";
import { before, notYet, periodOf, periods } from "../src/ui/changes.js";
import { workOf } from "../src/ui/stages.js";
import { about, began, seconds, storyOf } from "../src/ui/story.js";
import { backLabel, wasOut } from "../src/ui/undo.js";

/* The pages read the store through `read` and change it through `act`, so
 * these take the same two doors and no other. */
async function shopWith(change?: (s: typeof seed) => void) {
  const start = structuredClone(seed);
  change?.(start as never);
  const { store } = await openStore({ app, adapter: createMemoryAdapter(), seed: start as never, fresh: true, storeOptions: { principal: YOU, policy } as never });
  const s = store as never;
  return { store: s, now: () => read(store as never), does: (name: string, args: Record<string, unknown>, who = YOU) => act(s, name, args, who) };
}
const finish = (t: Awaited<ReturnType<typeof shopWith>>, id: string) => { for (const step of t.now().request(id)!.steps) if (step.state !== "done") expect(t.does("finish-step", { id, seconds: 30 }, CLAUDE)).toBe(true); };

describe("the sample shop", () => {
  test("opens with one build under way at step 2 of 3 and one result to try", async () => {
    const shop = (await shopWith()).now();
    expect(shop.inFlight.map((r) => [r.id, r.at, r.steps.length])).toEqual([["signup", 2, 3]]);
    expect(shop.trying.map((r) => r.id)).toEqual(["contact"]);
    expect(shop.request("contact")!.steps).toHaveLength(3);
    expect(shop.parts.every((p) => p.does.length > 0 && p.lives.length > 0)).toBe(true);
    expect(shop.request("open-signup")!.standing).toBe("waiting");
    expect(shop.request("loyal")!.standing).toBe("sort");
  });
  test("numbers only what is ready to build, from 1 with no gaps", async () => {
    const ranked = (await shopWith()).now().pending.filter((r) => r.rank);
    expect(ranked.map((r) => r.rank)).toEqual(ranked.map((_, i) => i + 1));
    expect(ranked.every((r) => r.standing === "ready")).toBe(true);
  });
});

describe("a request", () => {
  test("goes from words to a kept result, and adds a new part to the product", async () => {
    const t = await shopWith(), d = understand("Let customers order a birthday cake ahead of time");
    expect(t.does("ask", { label: d.label, said: "cake", plain: d.plain, done: d.done.join(" "), adds: d.adds, newPart: d.newPart, newPartOne: d.newPartOne, build: true })).toBe(true);
    const made = t.now().inFlight.find((r) => r.label === d.label)!;
    expect(made.standing).toBe("building");
    expect(t.now().parts.at(-1)!.does[0]).toMatchObject({ label: d.adds, state: "building" });
    finish(t, made.id);
    expect(needs(t.now()).map((n) => n.id)).toContain(`try-${made.id}`);
    expect(t.does("keep", { id: made.id, on: TODAY })).toBe(true);
    expect(t.now().parts.at(-1)!.does[0]!.state).toBe("works");
    expect(t.now().kept[0]!.id).toBe(made.id);
  });
  test("is set aside whole when it is undone, takes its ability off the map, and goes back exactly as it was", async () => {
    const t = await shopWith(), can = () => t.now().part("shop")!.does.find((d) => d.id === "a-contact")!.state, all = () => { const { id, standing, keptOn, used, steps } = t.now().request("contact")!; return JSON.stringify({ id, standing, keptOn, used, steps }); };
    t.does("keep", { id: "contact", on: TODAY });
    const was = all();
    t.does("put-back", { id: "contact" });
    expect([t.now().request("contact")!.standing, can(), t.now().out.map((r) => r.id), t.now().pending.some((r) => r.id === "contact")]).toEqual(["out", "planned", ["contact"], false]);
    expect(t.does("put-back", { id: "contact" })).toBe(false); // a second press has nothing to undo
    // Other work goes on in between, and none of it stands in the way.
    t.does("build-now", { id: "gift" });
    expect(t.does("bring-back", { id: "contact" })).toBe(true);
    expect([all(), can(), t.now().out]).toEqual([was, "works", []]);
    expect(t.does("bring-back", { id: "contact" })).toBe(false);
  });
  test("carries on with a stopped build from the step it was at, reviews and all", async () => {
    const t = await shopWith(), s = () => t.now().request("signup")!, was = JSON.stringify(s().steps);
    expect(t.does("stop-build", { id: "signup" })).toBe(true);
    expect([s().standing, s().at, t.now().inFlight]).toEqual(["out", 2, []]);
    expect(t.does("bring-back", { id: "signup" }, CLAUDE)).toBe(false); // only a person decides
    expect(t.does("bring-back", { id: "signup" })).toBe(true);
    expect([s().standing, JSON.stringify(s().steps)]).toEqual(["building", was]);
    finish(t, "signup"); expect(s().standing).toBe("trying");
  });
  test("says what it was, wherever it is met again", async () => {
    const t = await shopWith(); t.does("put-back", { id: "card" }); t.does("stop-build", { id: "signup" });
    expect(t.now().out.map((r) => [r.id, backLabel(r)])).toEqual(expect.arrayContaining([["card", "Put it back"], ["signup", "Carry on"]]));
    expect(wasOut(t.now().request("signup")!)).toContain("step 2 of 3");
    expect(already("Let customers pay by card", t.now())!.standing).toBe("out");
    expect(t.now().pending.filter((r) => r.rank).map((r) => r.id)).not.toContain("card"); // it is not next in line to be built
  });
  test("gets one more step when a tweak is asked for", async () => {
    const t = await shopWith();
    expect(t.does("ask-tweak", { id: "contact", tweak: "Make the button bigger" })).toBe(true);
    expect(t.now().request("contact")!).toMatchObject({ standing: "building", at: 4 });
    finish(t, "contact");
    expect(t.now().request("contact")!.standing).toBe("trying");
  });
  test("moves up the line when it is asked to be built sooner", async () => {
    const t = await shopWith(), [first, second] = t.now().pending.filter((r) => r.rank);
    t.does("build-sooner", { id: second!.id, before: first!.id });
    expect(t.now().pending.filter((r) => r.rank).slice(0, 2).map((r) => r.id)).toEqual([second!.id, first!.id]);
  });
  test("can be sorted into a part, and answered", async () => {
    const t = await shopWith();
    t.does("sort-into", { id: "loyal", part: "acct" });
    expect(t.now().request("loyal")!.part!.id).toBe("acct");
    t.does("agree", { id: "fast", answer: "Let them choose", done: "Two clicks." });
    expect(t.now().request("fast")!.standing).toBe("ready");
  });
  test("moves from one part to another without being in both", async () => {
    const t = await shopWith();
    t.does("sort-into", { id: "gift", part: "shop" });
    expect(t.now().request("gift")!.part!.id).toBe("shop");
  });
});

describe("a step, stage by stage", () => {
  /** Plays a build with the simulated builder and writes down each stage it was seen in. */
  const play = (t: Awaited<ReturnType<typeof shopWith>>, id: string, look?: (r: ReturnType<ReturnType<typeof t.now>["request"]>) => void) => {
    const stages: Record<string, string[]> = {};
    for (let i = 0; i < 400; i += 1) {
      const shop = t.now(), r = shop.request(id)!;
      if (r.standing !== "building") return stages;
      const step = r.steps.find((s) => s.state === "working")!, seen = (stages[step.id] ??= []);
      if (seen.at(-1) !== step.stage) seen.push(step.stage!);
      look?.(r); advance(t.store, shop, r, 99);
    }
    throw new Error("The build never finished");
  };
  test("goes through every stage in order, and skips the fix when the reviewers found nothing", async () => {
    const t = await shopWith(), stages = play(t, "signup");
    expect(stages["signup-2"]).toEqual(STAGE.slice(1));
    expect(stages["signup-3"]).toEqual(["looking", "building", "reviewing", "second opinion", "testing", "saving"]);
    expect(t.now().request("signup")!.standing).toBe("trying");
  });
  test("has no second opinion when only one AI is connected", async () => {
    const t = await shopWith();
    t.does("set-assistant", { id: "codex", state: "signed out" });
    expect(play(t, "signup")["signup-3"]).not.toContain("second opinion");
  });
  test("shows nothing the reviewers found until all three are done", async () => {
    const t = await shopWith(), claims: string[] = []; let waited = 0;
    play(t, "signup", (r) => {
      const s = r!.steps.find((x) => x.state === "working")!, first = s.reviews.filter((v) => v.reads === "the change");
      // Once they are all done, a step that has problems shows them: it never says "nothing wrong" first.
      if (first.length && s.stage === "reviewing" && first.every((v) => v.state === "finished") && workFor(s.id, r!.at - 1).found.flat().length !== first.flatMap((v) => v.problems).length) claims.push(s.id);
      if (!first.some((v) => v.state === "reading")) return;
      waited += 1; expect(first).toHaveLength(3); expect(first.flatMap((v) => v.problems)).toEqual([]);
    });
    expect(waited).toBeGreaterThan(2);
    expect(claims).toEqual([]);
  });
  test("settles every problem, says why, and counts them in the result", async () => {
    const t = await shopWith(); play(t, "signup");
    const r = t.now().request("signup")!, found = r.steps.flatMap((s) => s.reviews.flatMap((v) => v.problems));
    expect(found.map((p) => p.state).sort()).toEqual(["fixed", "fixed", "fixed", "not a problem"]);
    expect(found.every((p) => p.why)).toBe(true);
    expect(reviewed(r)).toBe("Three reviewers for each step. 4 possible problems raised: 3 were fixed and 1 was not a problem");
  });
  test("says how many reviewers are done and never which", async () => {
    const t = await shopWith(), seen: boolean[][] = [];
    play(t, "signup", (r) => { const s = r!.steps.find((x) => x.state === "working")!, w = workOf(r!, s); if (s.id === "signup-2" && w.act === "drill") seen.push(w.drills.map((d) => d.done)); });
    expect(seen.slice(0, 4)).toEqual([[false, false, false], [true, false, false], [true, true, false], [true, true, true]]);
  });
  test("counts out a reviewer that never answered, and leaves an undone fix to the person", async () => {
    const at = async (title: string) => (await shopWith(SCENES.find((s) => s.title === title)!.seed as never)).now().request("signup")!;
    const failed = await at("Building: a reviewer never answered"), undone = await at("Building: the fix is undone");
    expect(workOf(failed, failed.steps[1]).drills.map((d) => !!d.failed)).toEqual([false, false, true]);
    expect(reviewed(failed)).toContain("1 review never came back");
    expect(undone.steps[1]!.undone).toBeTruthy();
    expect(workOf(undone, undone.steps[1]).act).toBe("undone");
    expect(undone.steps[1]!.reviews.flatMap((v) => v.problems.map((p) => p.state))).toEqual(["later", "later", "not a problem"]);
  });
  test("never puts a green tick over something left for the person, and fixes it when asked", async () => {
    const t = await shopWith(SCENES.find((s) => s.title === "Result with something left for you")!.seed as never), signup = () => t.now().request("signup")!;
    expect(signup().standing).toBe("trying");
    expect(leftIn(signup())).toHaveLength(2);
    expect(checksOf(signup())).toEqual({ tone: "ask", said: "2 problems left for you, all tests passed" });
    expect(needs(t.now()).find((n) => n.id === "try-signup")!.body).not.toContain("all checks passed");
    act(t.store as never, "ask-tweak", { id: "signup", tweak: "Fix what the reviews left", leftovers: true });
    expect(leftIn(signup())).toHaveLength(0);
    play(t, "signup");
    expect(signup().standing).toBe("trying");
    expect(reviewed(signup())).toContain("were fixed");
    expect(reviewed(signup())).not.toContain("left for you");
    expect(checksOf(signup()).said).toBe("All tests passed, 1 review never came back");
    expect(checksOf(t.now().request("contact")!)).toEqual({ tone: "go", said: "All checks passed" });
  });
  test("saves each step as its own change", async () => {
    const t = await shopWith(); play(t, "signup");
    const saves = t.now().saves("signup").flatMap((x) => x.saves.map((s) => s.label));
    expect(saves).toEqual(t.now().request("signup")!.steps.map((s) => s.label));
  });
  test("gives the picture only what the records say", async () => {
    const t = await shopWith(), now = () => { const r = t.now().request("signup")!; return workOf(r, r.steps.find((s) => s.state === "working")); };
    expect(now()).toMatchObject({ act: "build", drills: [], problems: [], lamps: 0 });
    expect(now().laid).toBeGreaterThan(0);
    const lamps: number[] = [];
    play(t, "signup", (r) => { const w = workOf(r!, r!.steps.find((s) => s.state === "working")); if (w.act === "test") lamps.push(w.lamps); });
    expect(lamps).toContain(12); expect([...lamps.slice(0, 4)]).toEqual([...lamps.slice(0, 4)].sort((a, b) => a - b));
    expect(workOf(t.now().request("signup")!, undefined).act).toBe("ready");
  });
  test("leaves no reviews, problems or saved changes behind when a stopped one is built from the start", async () => {
    const t = await shopWith(), left = () => ["review", "problem", "save"].flatMap((k) => [...(t.store as any).graph.nodesOfKind(k)].filter((n: { id: string }) => n.id.includes("signup")));
    for (let i = 0; i < 12; i += 1) { const shop = t.now(); advance(t.store, shop, shop.request("signup")!, 99); }
    expect(left().length).toBeGreaterThan(3);
    expect(t.does("stop-build", { id: "signup" })).toBe(true);
    expect(t.does("build-now", { id: "signup" })).toBe(true);
    expect(left()).toEqual([]);
    expect(t.now().request("signup")!.at).toBe(1);
    expect(t.now().request("signup")!.steps.map((x) => x.label)).toEqual(PLANS["signup"]);
  });
  test("a result can be undone and built again", async () => {
    const t = await shopWith();
    t.does("put-back", { id: "contact" });
    expect(t.does("build-now", { id: "contact" })).toBe(true);
    play(t, "contact"); expect(t.now().request("contact")!.standing).toBe("trying");
  });
});

describe("the worktrees on this computer", () => {
  test("the groups add up to the number on disk, before and after a cleanup", async () => {
    const t = await shopWith(), sum = () => worktrees(t.now()).reduce((n, w) => n + w.count, 0);
    expect(sum()).toBe(49);
    expect(t.now().machine.copies).toBe(49);
    for (const id of ["copies", "unmerged"]) { t.does("clean-up", { id }); expect(sum()).toBe(t.now().machine.copies); }
    expect(sum()).toBe(13);
  });
});

describe("where a part lives in the code", () => {
  test("says what a part has to itself, and which parts a change could reach", async () => {
    const shop = (await shopWith()).now(), id = (label: string) => shop.parts.find((p) => p.label === label)!.id;
    expect(livesIn(shop, id("Checkout"))!.said).toBe("The Checkout part has 2 groups of code to itself: Checkout and Payments. It also uses Shared parts (used by every part), and a change there can reach beyond Checkout.");
    expect(livesIn(shop, id("Accounts"))!.said).toBe("The Accounts part has 1 group of code to itself: Accounts. It also uses Database access (also used by Shop admin) and Shared parts (used by every part), and a change there can reach beyond Accounts.");
    expect(livesIn(shop, "nothing")).toBeUndefined();
    for (const s of SCENES) { const part = /health\?part=(.+)/.exec(s.path)?.[1]; if (part) expect(livesIn(shop, part), s.title).toBeDefined(); }
  });
});

describe("what changed lately, on About", () => {
  test("the newest kept change is first, and a new one joins it", async () => {
    const t = await shopWith(), days = () => t.now().kept.map((r) => r.keptOn!);
    expect(days()).toEqual([...days()].sort().reverse());
    t.does("keep", { id: "contact", on: TODAY });
    expect(t.now().kept[0]!.id).toBe("contact");
  });
  test("no moment points at the page that was folded in", () => { expect(SCENES.filter((s) => /up-to-speed/.test(s.path))).toEqual([]); });
});

describe("what changed, and when", () => {
  test("leaves out the time with nothing in it, newest first", async () => {
    const kept = (await shopWith()).now().kept;
    expect(periods(kept).map((g) => [g.name, g.items.map((r) => r.label)])).toEqual([
      ["This week", ["New logo in the header", "Opening hours on the home page"]],
      ["November", ["Card payments", "Discount codes", "Forgotten passwords"]],
      ["October", ["Past orders", "Receipts by email"]],
    ]);
  });
  test("names a week by its Monday and a year only when it is another one", () => {
    expect(["2026-12-10", "2026-12-07", "2026-12-06", "2026-11-30", "2026-11-29", "2025-12-09"].map((d) => periodOf(d))).toEqual(["This week", "This week", "Last week", "Last week", "November", "December 2025"]);
  });
  test("grows the map one change at a time, and ends with everything on it", async () => {
    const kept = (await shopWith()).now().kept;
    expect([0, 1, 2, kept.length].map((n) => notYet(kept, n).size)).toEqual([6, 5, 4, 0]);
    expect(notYet(kept, 1).has("a-receipt")).toBe(false);
  });
  test("says when in words that agree with the month over them", () => {
    expect(["2026-12-10", "2026-12-09", "2026-11-19", "2026-11-12", "2026-11-03", "2026-10-22", "2026-10-12", "2025-10-12"].map((d) => ago(d))).toEqual(["today", "yesterday", "3 weeks ago", "last month", "last month", "in October", "in October", "in October 2025"]);
  });
  test("counts what was there first without claiming any of it", async () => {
    const shop = (await shopWith()).now(), ours = new Set(shop.kept.flatMap((r) => r.adds.map((a) => a.id)));
    expect(before(shop)).toBe(shop.parts.flatMap((p) => p.does).filter((d) => d.state === "works" && !ours.has(d.id)).length);
  });
});

describe("a sketch of each pending request", () => {
  test("every one has a sketch, and says which part of it is new", async () => {
    const shop = (await shopWith()).now();
    for (const r of [...shop.pending, ...shop.inFlight]) {
      expect(sketchOf(r), r.label).toBeDefined();
      if (r.id !== "dark" && r.id !== "untangle") expect(r.sketchSays!.some((x) => x.startsWith("+")), r.label).toBe(true);
    }
  });
  test("work customers cannot see is said to be behind the scenes", async () => {
    const shop = (await shopWith()).now();
    expect(shop.pending.filter(behind).map((r) => r.id)).toEqual(["untangle"]);
    expect(behind({ id: "fix-tests", label: "Add tests for product search" })).toBe(true);
  });
  test("words with nothing to picture get no sketch rather than a wrong one", () => {
    expect(sketchOf({ label: "Make the logo bigger" })).toBeUndefined();
    expect(sketchFor("Email a gift card to a friend")!.sketch).toBe("email");
    for (const said of EXAMPLES) expect(understand(said).sketch, said).toBeDefined();
  });
  test("a new request keeps the sketch it was agreed with", async () => {
    const t = await shopWith(), d = understand(EXAMPLES[1]!);
    t.does("ask", { label: d.label, said: EXAMPLES[1], plain: d.plain, done: d.done.join(" "), part: d.part, plan: d.plan, sketch: d.sketch, sketchSays: d.sketchSays });
    expect(t.now().pending.find((r) => r.label === d.label)).toMatchObject({ sketch: "marks", sketchSays: d.sketchSays });
  });
});

describe("agreeing what a request is", () => {
  test("each unsettled idea is described in its own words, never another one's", async () => {
    const open = (await shopWith()).now().pending.filter((r) => !r.done), drafts = open.map(draftOf);
    expect(open.map((r) => r.id).sort()).toEqual(["export", "fast", "loyal"]);
    for (const d of drafts) { expect(d.plain, d.label).not.toBe(""); expect(d.done.length, d.label).toBeGreaterThan(1); }
    expect(new Set(drafts.map((d) => d.done.join())).size).toBe(drafts.length);
  });
  test("a settled one keeps the finish line it has", async () => {
    const gift = (await shopWith()).now().request("gift")!;
    expect(draftOf(gift).done).toEqual([gift.done]);
  });
  test("makes an idea ready to build, with its steps, and can move it to another part", async () => {
    const t = await shopWith(), d = draftOf(t.now().request("export")!);
    expect(t.does("agree", { id: "export", done: d.done.join(" "), plain: d.plain, plan: d.plan, part: "shop" })).toBe(true);
    const r = t.now().request("export")!;
    expect([r.standing, r.size, r.part!.id, r.sketch]).toEqual(["ready", 2, "shop", "sheet"]);
    expect(t.does("build-now", { id: "export" })).toBe(true);
    expect(t.now().request("export")!.steps.map((x) => x.label)).toEqual(d.plan);
  });
  test("an answer to its question can change the sketch", async () => {
    const t = await shopWith(), fast = draftOf(t.now().request("fast")!), choice = fast.options![2]!;
    t.does("agree", { id: "fast", answer: choice[0], done: fast.done.join(" "), sketch: fast.sketch, sketchSays: choice[2] });
    expect(t.now().request("fast")).toMatchObject({ standing: "ready", answer: choice[0], sketchSays: choice[2] });
  });
});

describe("who decides", () => {
  test("the AI can finish its own step and cannot keep, undo or start anything", async () => {
    const t = await shopWith();
    for (const [name, args] of [["keep", { id: "contact", on: TODAY }], ["put-back", { id: "contact" }], ["build-now", { id: "gift" }], ["clean-up", { id: "servers" }]] as const) expect(t.does(name, args, CLAUDE), name).toBe(false);
    expect(t.now().request("contact")!.standing).toBe("trying");
    expect(t.does("finish-step", { id: "signup", seconds: 9 }, CLAUDE)).toBe(true);
    expect(t.does("finish-step", { id: "signup", seconds: 9 }, YOU)).toBe(false);
  });
});

describe("everything else on the desk", () => {
  test("fixing a finding starts the build that was already planned for it", async () => {
    const t = await shopWith();
    for (const f of t.now().findings) expect(t.does("fix-finding", { id: f.id }), f.id).toBe(true);
    expect(t.now().findings.every((f) => f.state === "fixing")).toBe(true);
    expect(t.now().request("untangle")!.standing).toMatch(/building|queued/);
  });
  test("cleaning up removes what was left behind and nothing that is in use", async () => {
    const t = await shopWith(), before = t.now().machine;
    for (const id of ["servers", "analyzes", "copies", "holds"]) expect(t.does("clean-up", { id }), id).toBe(true);
    const after = t.now().machine;
    expect(before.behind).toBeGreaterThan(0);
    expect(after.behind).toBe(0);
    expect(before.programs - after.programs).toBe(before.behind);
    expect(after.copies).toBeLessThan(before.copies);
  });
  test("a blocked AI pauses its own builds, and signing in picks them up", async () => {
    const t = await shopWith();
    t.does("set-assistant", { id: "claude", state: "signed out" });
    expect(t.now().inFlight[0]!.standing).toBe("paused");
    expect(needs(t.now())[0]!.id).toBe("claude");
    t.does("set-assistant", { id: "claude", state: "connected" });
    expect(t.now().inFlight[0]!.standing).toBe("building");
  });
  test("the Guide answers with a draft only when it is asked to change something", async () => {
    const shop = (await shopWith()).now(), card = (q: string) => reply(q, shop).card;
    expect([card("Add a wish list"), card("Put the sourdough up to $9")]).toEqual(["draft", "draft"]);
    expect([card("What is building right now?"), card("Does anything need me?"), card("How much of my plan is left?")]).toEqual(["builds", "needs", "usage"]);
  });
  test("the Guide answers what was asked, with somewhere to go, and says so when it can't", async () => {
    const shop = (await shopWith()).now(), to = (q: string) => reply(q, shop).links?.map((l) => l.to) ?? [];
    expect(to("Why does Faster checkout need an answer?")).toEqual(["/ask/fast"]);
    expect(reply("Why does Faster checkout need an answer?", shop).text).toContain("How should a returning customer pay?");
    expect(reply("What is a leftover?", shop).text).toMatch(/^A leftover is/);
    for (const q of ["Is my website live?", "Can my customers see my changes?"]) expect(reply(q, shop).text, q).toContain("doesn't publish anything");
    expect(to("How do I undo something?")).toEqual(shop.kept.slice(0, 3).map((r) => `/result/${r.id}`));
    expect(to("We don't sell coffee")).toContain("/about?correct=1");
    expect(to("Something is wrong")).toContain("/about?correct=1");
    expect(reply("What happens if my plan runs out?", shop).text).toContain("nothing is lost");
    expect(reply("Who won the World Cup?", shop).text).toMatch(/^I don't know that one/);
    for (const q of ["Something is wrong", "What is a leftover?", "Who won the World Cup?"]) expect(reply(q, shop).text, q).not.toContain("running normally");
  });
});

test.each(SCENES.map((s, i) => [i + 1, s.title, s] as const))("moment %i, %s, opens on a shop that loads", async (_n, _title, scene) => {
  const shop = (await shopWith(scene.seed as never)).now();
  // Before a project is chosen there is nothing to show; the practice shop is smaller than the real one.
  if (scene.path.startsWith("/welcome") && !scene.session?.settingUp) expect([shop.project.id, shop.parts.length]).toEqual(["", 0]);
  else expect(shop.parts.length).toBeGreaterThan(shop.project.id === "sample" ? 2 : 3);
  const id = /\/(building|result)\/([a-z-]+)/.exec(scene.path)?.[2];
  if (id) expect(shop.request(id)).toBeDefined();
});

describe("how a result came together", () => {
  const tell = async (id: string, title?: string) => { const t = await shopWith(...(title ? [SCENES.find((s) => s.title === title)!.seed as never] : [])), shop = t.now(), r = shop.request(id)!; return { t, r, said: storyOf(r, shop.saves(id).reduce((n, x) => n + x.saves.length, 0)) }; };
  const words = (said: ReturnType<typeof storyOf>) => said.map((m) => `${m.lead}. ${m.rest}`);

  test("is five short sentences, in the order they happened", async () => {
    const { r, said } = await tell("contact");
    expect(words(said)).toEqual([
      "You asked for it. “Add a contact page with a form that emails me”",
      "Claude built it in 3 steps. Build the page, add the menu link and send the email.",
      "Reviewers raised 3 possible problems. 2 were fixed and 1 was not a problem. Codex gave a second opinion and raised nothing more.",
      "All 14 tests passed. They ran before each step was saved.",
      "It is saved as 3 changes. Undo takes them all back out.",
    ]);
    expect([about(seconds(r)), began(r)]).toEqual(["about 12 minutes", "8:52 am"]);
  });
  test("names what was fixed or left, and only counts the false alarms", async () => {
    const { said } = await tell("contact");
    expect(said.find((m) => m.of === "review")!.found!.map((p) => p.state)).toEqual(["fixed", "fixed"]);
  });
  test("tells of a fix taken back out and a review that never came", async () => {
    const { said } = await tell("signup", "Result with something left for you"), review = said.find((m) => m.of === "review")!;
    expect(review.rest).toContain("One fix did not hold, so it was taken back out.");
    expect(review.rest).toContain("1 review never came back.");
    expect(review.rest).toContain("2 are left for you");
  });
  test("says who raised the thing that still needs an answer, and settles it when it is fixed", async () => {
    const { t, r, said } = await tell("contact", "Result with a problem");
    expect(said.find((m) => m.of === "review")!.rest).toContain("Codex gave a second opinion and raised 1 of them.");
    expect(leftIn(r)).toHaveLength(1);
    act(t.store as never, "ask-tweak", { id: "contact", tweak: "Add an email address to the settings", leftovers: true });
    for (let i = 0; i < 200 && t.now().request("contact")!.standing === "building"; i += 1) advance(t.store, t.now(), t.now().request("contact")!, 99);
    expect(leftIn(t.now().request("contact")!)).toHaveLength(0);
    expect(storyOf(t.now().request("contact")!, 4)[1]!.lead).toBe("Claude built it in 4 steps");
  });
  test("ends with the day it was kept", async () => {
    for (const [id, last] of [["logo", "You kept it yesterday. It is saved as one change. Undo still takes it back out."], ["card", "You kept it 3 weeks ago. It is saved as 3 changes. Undo still takes them back out."]] as const) expect(words((await tell(id)).said).at(-1)).toBe(last);
    expect((await tell("logo")).said.map((m) => m.lead)).toContain("Reviewers raised nothing");
  });
  test("says it the way a person would when all of it was fixed, and never as this week's use", async () => {
    const card = await tell("card"), left = await tell("signup", "Result with something left for you");
    expect(words(card.said)[2]).toBe("Reviewers raised 2 possible problems. Both were fixed. Codex gave a second opinion and raised nothing more.");
    expect(usedOf(card.r)).toBe("3% of a week's plan");
    expect(usedOf((await tell("logo")).r)).toBe("0.9% of this week's plan");
    expect(left.said.at(-1)!.lead).toBe("It is saved as 3 changes");
  });
  test("leaves out what the records do not say", async () => {
    const { r } = await tell("contact");
    expect(storyOf({ ...r, steps: [] }, 0).map((m) => m.of)).toEqual(["ask"]);
    expect(storyOf({ ...r, steps: r.steps.map((s) => ({ ...s, log: [], reviews: [] })) }, 3).map((m) => m.of)).toEqual(["ask", "build", "save"]);
  });
});

describe("the week's plan", () => {
  const at = async (title?: string) => shopWith(...(title ? [SCENES.find((s) => s.title === title)!.seed as never] : []));
  const add = (w: { projects: { used: number }[]; outside: number }) => w.projects.reduce((n, p) => n + p.used, 0) + w.outside;
  test("adds up: what each project used and the rest make the whole", async () => {
    const shop = (await at()).now();
    for (const ai of ["claude", "codex"]) { const w = shop.week(ai); expect(w.used, ai).toBeCloseTo(0.12, 6); expect(add(w), ai).toBeCloseTo(w.used, 6); }
    expect(shop.plan.projects.map((p) => [p.id, Math.round(p.used * 100)])).toEqual([["my-shop", 7], ["sample", 1]]);
    expect([...shop.plan.builds, ...shop.plan.also].reduce((n, x) => n + x.used, 0)).toBeCloseTo(0.07, 6);
  });
  test("only counts what was used this week", async () => {
    const t = await at();
    expect(t.now().plan.builds.map((b) => b.id)).not.toContain("card");
    expect(t.does("put-back", { id: "card" })).toBe(true);
    expect(t.now().plan.builds.map((b) => b.id)).not.toContain("card");
    expect(t.does("build-now", { id: "card" })).toBe(true);
    finish(t, "card");
    expect(t.now().plan.builds.find((b) => b.id === "card")!.used).toBeCloseTo(0.004 * t.now().request("card")!.steps.length, 6);
  });
  test("a build adds to it with every step", async () => {
    const t = await at(), was = t.now().plan.used;
    t.does("finish-step", { id: "signup", seconds: 30 }, CLAUDE);
    expect(t.now().plan.used).toBeCloseTo(was + 0.004, 6);
  });
  test("a project at its limit starts nothing, by any door, and what is under way finishes", async () => {
    const t = await at("A project reaches its limit"), d = understand("Sell birthday cakes to order");
    expect(t.now().stopped).toBe("limit");
    for (const [name, args] of [["build-now", { id: "gift" }], ["ask-tweak", { id: "contact", tweak: "Make the button bigger" }], ["fix-finding", { id: t.now().findings[0]!.id }], ["ask", { label: d.label, said: "cake", plain: d.plain, done: "x", part: "shop", build: true }]] as const) expect(t.does(name, args), name).toBe(false);
    expect(t.now().inFlight.map((r) => r.id)).toEqual(["signup"]);
    expect(t.does("ask", { label: d.label, said: "cake", plain: d.plain, done: "x", part: "shop" })).toBe(true);
    finish(t, "signup");
    expect(t.now().request("signup")!.standing).toBe("trying");
  });
  test("letting it use more is for this week, and starts builds again", async () => {
    const t = await at("A project reaches its limit");
    expect(needs(t.now())[0]!.id).toBe("limit");
    expect(t.does("allow-more", { id: "my-shop", by: 0.1 })).toBe(true);
    expect([t.now().most("my-shop"), t.now().project["atMost"]]).toEqual([0.6, 0.5]);
    expect(needs(t.now()).map((n) => n.id)).not.toContain("limit");
    expect(t.does("build-now", { id: "gift" })).toBe(true);
    expect(t.does("limit-week", { id: "my-shop" })).toBe(true);
    expect([t.now().most("my-shop"), t.now().more("my-shop")]).toEqual([undefined, undefined]);
  });
  test("the assistant cannot raise its own limit", async () => {
    const t = await at("A project reaches its limit");
    for (const [name, args] of [["allow-more", { id: "my-shop", by: 0.5 }], ["limit-week", { id: "my-shop" }], ["build-with", { id: "my-shop", ai: "codex" }]] as const) expect(t.does(name, args, CLAUDE), name).toBe(false);
  });
  test("with the plan used up, moving to Codex carries the build on and leaves what was used where it was", async () => {
    const t = await at("The week's plan is used up"), codex = t.now().week("codex").used, signup = t.now().request("signup")!.used;
    expect([t.now().stopped, t.now().request("signup")!.standing, t.does("build-now", { id: "gift" })]).toEqual(["plan", "paused", false]);
    expect(t.does("build-with", { id: "my-shop", ai: "codex" })).toBe(true);
    const now = t.now();
    expect([now.stopped, now.request("signup")!.standing, now.request("signup")!.ai.id, now.request("signup")!.used]).toEqual([undefined, "building", "codex", signup]);
    expect(now.week("claude").used).toBeCloseTo(1, 6); expect(now.week("codex").used).toBeCloseTo(codex, 6);
    expect(needs(now).map((n) => n.id)).not.toContain("claude-week");
    t.does("finish-step", { id: "signup", seconds: 30 }, CLAUDE);
    expect(t.now().week("codex").used).toBeCloseTo(codex + 0.004, 6);
    expect(t.does("build-now", { id: "gift" })).toBe(true);
    expect(t.now().request("gift")!.ai.id).toBe("codex");
  });
  test("says when the week starts again and when it runs out, from the plan's own dates", async () => {
    const shop = (await at()).now(), codex = shop.assistants.find((a) => a.id === "codex")!;
    expect([again(shop.claude), again(codex)]).toEqual(["Monday at 9:00 am", "Saturday at 3:00 pm"]);
    expect(Math.round(soFar(0.12, shop.claude) * 100)).toBe(28);
    expect([runsOut(0.12, 1, shop.claude), runsOut(0.55, 1, shop.claude), runsOut(0.99, 1, shop.claude), runsOut(1, 1, shop.claude)]).toEqual([undefined, "on Saturday", "later today", undefined]);
  });
});

describe("the first visit", () => {
  const fresh = (claude?: string) => shopWith((s) => newHere(s as never, claude));
  const begin = (t: Awaited<ReturnType<typeof shopWith>>, said: string, build = true) => {
    const d = understand(said, t.now());
    expect(t.does("ask", { label: d.label, said, plain: d.plain, done: d.done.join(" "), adds: d.adds, plan: d.plan, build, ...(d.sketch ? { sketch: d.sketch, sketchSays: d.sketchSays ?? [] } : {}), ...(d.part ? { part: d.part } : { newPart: d.newPart, newPartOne: d.newPartOne }) })).toBe(true);
    return t.now().requests.at(-1)!.id;
  };
  test("starts with an AI, no project and nothing that needs anybody", async () => {
    const shop = (await fresh()).now();
    expect([shop.project.id, shop.first, shop.parts, shop.requests, shop.leftovers, needs(shop), shop.assistants.map((a) => a.id)]).toEqual(["", false, [], [], [], [], ["claude"]]);
    expect([shop.stopped, shop.machine.behind, shop.machine.copies, worktrees(shop).length]).toEqual([undefined, 0, 1, 1]);
  });
  test("waits for an AI before it works in anybody's folder", async () => {
    const t = await fresh("signed out"), set = () => t.does("set-up", { found: foundIn("practice"), ai: "claude" });
    expect(set()).toBe(false); expect(t.now().project.id).toBe("");
    t.does("set-assistant", { id: "claude", state: "connected" });
    expect([set(), t.now().project.label]).toEqual([true, "practice-shop"]);
  });
  test("is the person's to say yes to, and only once", async () => {
    const t = await fresh();
    expect(t.does("set-up", { found: foundIn("practice"), ai: "claude" }, CLAUDE)).toBe(false);
    expect(t.does("set-up", { found: foundIn("practice"), ai: "claude" })).toBe(true);
    expect(t.does("set-up", { found: foundIn("folder"), ai: "claude" })).toBe(false);
  });
  test.each(["practice", "folder", "new"] as const)("by way of %s, goes from nothing to a kept result with a next step at every point", async (way) => {
    const t = await fresh(); t.does("set-up", { found: foundIn(way, "recipes", "Keep track of recipes"), ai: "claude" });
    const at = (path: string, tried = "") => { const n = nextFor(t.now(), path, tried); return [n.at, n.here, n.to]; };
    expect([t.now().first, t.now().requests.length, needs(t.now()).length]).toEqual([true, 0, 0]);
    expect(at("/")).toEqual([0, true, "/"]); expect(at("/about")).toEqual([0, false, "/"]);
    const id = begin(t, way === "new" ? "Keep track of recipes" : STARTS[t.now().project.id]![0]!);
    expect(at("/")).toEqual([1, false, `/building/${id}`]); expect(at(`/building/${id}`)[1]).toBe(true);
    finish(t, id);
    expect(at("/")).toEqual([2, false, `/result/${id}`]); expect(at(`/result/${id}`, id)).toEqual([3, true, `/result/${id}`]);
    expect(t.does("keep", { id, on: TODAY })).toBe(true);
    expect([t.now().first, t.now().project["firstKept"], t.now().kept.map((r) => r.id)]).toEqual([false, TODAY, [id]]);
    expect(t.now().parts.flatMap((p) => p.does).some((d) => d.request?.id === id && d.state === "works")).toBe(true);
    // Undoing it afterwards does not start the lesson again.
    t.does("put-back", { id }); expect(t.now().first).toBe(false);
  });
  test("undoing the first try leaves the way to another", async () => {
    const t = await fresh(); t.does("set-up", { found: foundIn("practice"), ai: "claude" });
    const id = begin(t, STARTS["sample"]![0]!); finish(t, id);
    t.does("put-back", { id });
    expect([t.now().first, nextFor(t.now(), "/", "").at]).toEqual([true, 0]);
  });
  test("only offers starts it can sketch and place, the quickest first", () => {
    for (const way of ["practice", "folder"] as const) {
      const f = foundIn(way), drafts = STARTS[f.id]!.map((x) => understand(x, { project: f, parts: f.parts }));
      expect(drafts.every((d) => d.sketch && (d.newPart || f.parts.some((p) => p.id === d.part)))).toBe(true);
      expect(Math.min(...drafts.map((d) => d.plan.length))).toBe(drafts[0]!.plan.length);
    }
  });
  test("never puts a request in a part the project does not have, or calls it by another's name", async () => {
    const f = foundIn("practice"), place = { project: f, parts: f.parts };
    expect(understand("Export the orders for the owner", place).part).toBe("shop");
    expect(JSON.stringify(understand("Let customers order a birthday cake ahead of time", place))).not.toContain("my-shop");
    expect(understand("Sell birthday cakes", { project: { id: "new", label: "recipes" }, parts: [] }).label).toBe("Your first page");
  });
  test("a shop that is already in use is never walked through it", async () => { expect((await shopWith()).now().first).toBe(false); });
});

describe("a teammate's first look", () => {
  const joined = () => shopWith((s) => joinIn(s as never));
  test("brings the shared record and leaves what is on the owner's computer behind", async () => {
    const shop = (await joined()).now(), owner = (await shopWith()).now();
    expect([shop.parts.length, shop.kept.length, shop.findings.length]).toEqual([owner.parts.length, owner.kept.length, owner.findings.length]);
    expect([shop.inFlight.length, shop.trying.length, shop.others.length, shop.leftovers.length, shop.machine.behind, needs(shop, { leftovers: true }).length]).toEqual([0, 0, 0, 0, 0, 0]);
    expect(shop.week("claude").used).toBeLessThan(owner.week("claude").used);
    // No review, test or time from somebody else's computer.
    expect(shop.kept.every((r) => !r.used && r.steps.every((x) => !x.seconds && !x.log.length && !x.reviews.length))).toBe(true);
  });
  test("never says you did what somebody else did", async () => {
    const shop = (await joined()).now();
    expect(shop.requests.filter((r) => r.source.startsWith("You"))).toEqual([]);
    expect(shop.kept.every((r) => keptBy(r).startsWith(SHARED.by))).toBe(true);
    expect(JSON.stringify(shop.kept.map((r) => storyOf(r, 1)))).not.toMatch(/You (kept|asked)|tests passed/);
  });
  test("says who has what, and will not start on it", async () => {
    const t = await joined();
    expect(people(t.now()).map((p) => [p.name, p.has.map((r) => r.id).sort()])).toEqual([["Alex", ["contact", "signup"]], ["Dana", ["sales"]]]);
    expect(["contact", "signup", "sales"].map((id) => t.now().request(id)!.standing)).toEqual(["held", "held", "held"]);
    expect(startsOf(t.now()).some((x) => /contact|signup|sales/.test(x.to))).toBe(false);
  });
  test("starts with what was saved for them, and every start has a picture", async () => {
    const all = startsOf((await joined()).now());
    expect([all.length, all[0]!.to, all[0]!.chip]).toEqual([3, "/ask/news", "Alex saved this for you"]);
    expect(all.every((x) => sketchOf(x.r) && x.steps > 0)).toBe(true);
  });
  test("goes to a kept result that only they have, until they send it", async () => {
    const t = await joined();
    expect(t.now().first).toBe(true);
    expect(t.does("send", { id: "news", to: "Alex" })).toBe(false);
    expect(t.does("build-now", { id: "news" })).toBe(true); finish(t, "news");
    expect(t.does("keep", { id: "news", on: TODAY })).toBe(true);
    expect([t.now().first, t.now().request("news")!.by, t.now().request("news")!.sentTo]).toEqual([false, undefined, undefined]);
    expect(t.does("send", { id: "news", to: "Alex" }, CLAUDE)).toBe(false);
    expect(t.does("send", { id: "news", to: "Alex" })).toBe(true);
    expect(t.now().request("news")!.sentTo).toBe("Alex");
    expect(t.does("send", { id: "logo", to: "Dana" })).toBe(false); // Alex's own, already everybody's
    t.does("put-back", { id: "news" }); expect(t.does("build-now", { id: "news" })).toBe(true); expect(t.now().request("news")!.sentTo).toBeUndefined();
  });
});

describe("a change a teammate sent", () => {
  const sent = (how?: Parameters<typeof arriving>[0]) => shopWith(arriving(how) as never);
  const news = (t: Awaited<ReturnType<typeof sent>>) => t.now().request("news")!;
  test("is the first thing that needs you, and nothing of yours has changed yet", async () => {
    const t = await sent();
    expect(needs(t.now(), { quiet: [] } as never)[0]).toMatchObject({ id: "sent-news", title: "Sam sent you Newsletter sign-up", to: "/result/news" });
    expect(news(t).standing).toBe("arrived");
    expect(t.now().kept.some((r) => r.id === "news")).toBe(false);
    expect(people(t.now()).find((p) => p.name === "Sam")!.sent.map((r) => r.id)).toEqual(["news"]);
  });
  test("cannot be added before it was tried and tested here, and never by the assistant", async () => {
    const t = await sent();
    expect(t.does("add-it", { id: "news", on: TODAY })).toBe(false);
    expect(t.does("try-here", { id: "news" })).toBe(true);
    expect(t.does("add-it", { id: "news", on: TODAY }, CLAUDE)).toBe(false);
    expect(t.does("add-it", { id: "news", on: TODAY })).toBe(true);
    expect([news(t).standing, news(t).reply, keptBy(news(t))]).toEqual(["kept", "added", "You added it today"]);
    expect(news(t).adds.map((a) => a["state"])).toEqual(["works"]);
    expect(t.now().week("claude").used).toBe((await sent()).now().week("claude").used); // Sam's plan, not yours
  });
  test("waits for a decision again when adding it is undone", async () => {
    const t = await sent({ reply: "added" });
    expect(t.does("put-back", { id: "news" })).toBe(true);
    expect([news(t).standing, news(t).from, news(t).reply, news(t).steps.length > 0]).toEqual(["arrived", "Sam", undefined, true]);
    expect(news(t).adds.map((a) => a["state"])).toEqual(["planned"]);
  });
  test("goes back in your words, and is theirs until they send it again", async () => {
    const t = await sent({ tested: true });
    expect(() => t.does("send-back", { id: "news", says: "" })).toThrow();
    expect(t.does("send-back", { id: "news", says: "Make the button say Sign me up" })).toBe(true);
    expect([news(t).standing, news(t).holder, news(t).replySays, news(t).testedHere]).toEqual(["held", "Sam", "Make the button say Sign me up", undefined]);
    expect(needs(t.now(), { quiet: [] } as never).some((n) => n.id.endsWith("-news"))).toBe(false);
    expect(t.does("add-it", { id: "news", on: TODAY })).toBe(false);
  });
  test("left out, it is an idea again and yours to build from the start", async () => {
    const t = await sent();
    expect(t.does("leave-out", { id: "news" })).toBe(true);
    expect([news(t).standing, news(t).reply, news(t).steps.length]).toEqual(["ready", "left out", 0]);
    expect(t.does("build-now", { id: "news" })).toBe(true); finish(t, "news");
    expect([news(t).standing, news(t).from, news(t).reply]).toEqual(["trying", undefined, undefined]);
  });
  test("in the way of something of yours, it is fitted in first and then tried", async () => {
    const t = await sent({ overlaps: "contact" }), steps = news(t).steps.length;
    expect(news(t).overlaps.map((x) => x.id)).toEqual(["contact"]);
    expect(t.does("try-here", { id: "news" })).toBe(false);
    expect(t.does("fit-in", { id: "news" })).toBe(true);
    expect(news(t).steps.at(-1)!.label).toBe("Fit it in with “Contact page”");
    expect(t.does("stop-build", { id: "news" })).toBe(true);
    expect([news(t).standing, news(t).steps.length, news(t).overlaps.length]).toEqual(["arrived", steps, 1]);
    t.does("fit-in", { id: "news" }); finish(t, "news");
    expect([news(t).standing, news(t).overlaps.length, news(t).testedHere]).toEqual(["arrived", 0, undefined]);
    expect(t.now().request("contact")!.standing).toBe("trying"); // yours is still yours to decide
    expect(t.does("fit-in", { id: "news" })).toBe(false);
    expect(t.does("try-here", { id: "news" })).toBe(true);
  });
  test("changed here, it is tested again before it can be added", async () => {
    const t = await sent({ tested: true });
    expect(t.does("ask-tweak", { id: "news", tweak: "Make the button bigger" })).toBe(true); finish(t, "news");
    expect([news(t).standing, news(t).testedHere]).toEqual(["arrived", undefined]);
    expect(t.does("add-it", { id: "news", on: TODAY })).toBe(false);
  });
  test("only a change somebody sent can take these, and yours is never sent on as your own", async () => {
    const t = await sent({ reply: "added" });
    for (const act of ["try-here", "leave-out", "fit-in"]) expect(t.does(act, { id: "contact" })).toBe(false);
    expect(t.does("send-back", { id: "contact", says: "No" })).toBe(false);
    expect(t.does("send", { id: "news", to: "Dana" })).toBe(false);
  });
  test("says what stayed on the other computer, and never guesses at it", async () => {
    const said = JSON.stringify(storyOf(news(await sent()), 1));
    expect(said).toContain("on Sam's computer");
    expect(said).not.toMatch(/tests? passed|\dm \d|\d+ seconds/i);
    expect(JSON.stringify(storyOf(news(await sent({ tested: true })), 1))).toContain("Every test passed here");
  });
  test("is answered on the other side: once when added, with a button when something is asked", async () => {
    const told = async (...how: Parameters<typeof joinedTo>) => { const t = await shopWith(joinedTo(...how) as never); return { t, needs: needs(t.now(), { quiet: [] } as never).map((n) => n.id) }; };
    expect((await told("sent", "added")).needs).toEqual([]);
    expect((await told("sent", "left out", "Not yet")).needs).toEqual([]);
    const { t, needs: now } = await told("sent", "asked", "Make the button say Sign me up");
    expect(now).toEqual(["asked-news"]);
    expect(t.does("ask-tweak", { id: "news", tweak: "Make the button say Sign me up" })).toBe(true); finish(t, "news");
    expect([news(t).standing, news(t).reply, news(t).sentTo]).toEqual(["trying", undefined, undefined]);
    t.does("keep", { id: "news", on: TODAY });
    expect(t.does("send", { id: "news", to: "Alex" })).toBe(true);
  });
});

test("a newer copy of the stage icons still makes room for their tops", async () => {
  const { readFileSync } = await import("node:fs");
  expect(readFileSync(new URL("../src/ui/drop-in/stage-icon.js", import.meta.url), "utf8")).toContain("surface.height < px");
});

describe("between asking and building", () => {
  test("words that say too little are not turned into a plan", async () => {
    for (const said of ["Make it better", "fix the website", "improve my shop", "can you make this nicer please", "do something"]) expect(tooLittle(said), said).toBe(true);
    for (const said of [...EXAMPLES, "A bigger logo", "Dark mode", "Make checkout faster"]) expect(tooLittle(said), said).toBe(false);
    expect(wantsBetter("Make it better")).toBe(true);
    expect(waysToBetter((await shopWith()).now()).map((w) => w.r.id)).toEqual(["dark", "fast", "untangle"]);
  });

  test("the three examples are each one new thing", async () => {
    const shop = (await shopWith()).now();
    for (const said of EXAMPLES) { expect(already(said, shop), said).toBeUndefined(); expect(pieces(said, shop), said).toBeUndefined(); }
  });

  test("asking again for what is there finds it, and asking for more than it does not", async () => {
    const shop = (await shopWith()).now(), id = (said: string) => already(said, shop)?.id;
    expect([id("Add a contact page"), id("dark mode please"), id("Let customers pay by card"), id("accept gift cards"), id("show our opening hours")]).toEqual(["contact", "dark", "card", "gift", "hours"]);
    for (const said of ["a contact page with a map of the shop", "email a gift card to a friend", "dark mode that turns on at night"]) expect(id(said), said).toBeUndefined();
  });

  test("something just asked for is found when it is asked for again", async () => {
    const t = await shopWith(), d = understand(EXAMPLES[1]!, t.now());
    t.does("ask", { label: d.label, said: EXAMPLES[1], plain: d.plain, done: d.done.join(" "), part: d.part, plan: d.plan, build: true });
    expect(already("a wish list", t.now())?.label).toBe(d.label);
  });

  test("several things in one sentence are each kept, in the order they can be built", async () => {
    const t = await shopWith(), said = "Let people order cakes for delivery, pay by card and track the driver", all = pieces(said, t.now())!;
    expect(all.map((p) => [p.key, p.have?.id ?? "", p.after ?? ""])).toEqual([["cake", "", ""], ["deliver", "", "cake"], ["track", "", "deliver"], ["card", "card", ""]]);
    expect(new Set(all.map((p) => p.d.label)).size).toBe(4);
  });

  test("one that comes after another waits for it, and one with a question asks it", async () => {
    const t = await shopWith(), latest = () => t.now().requests.find((r) => !seed.nodes.some((n) => n.id === r.id) && !seen.has(r.id))!, seen = new Set<string>();
    t.does("ask", { label: "Birthday cake orders", said: "Cakes, delivered", plain: "A page to order a cake.", done: "It can be ordered.", part: "shop", plan: ["The page"], question: "How should a cake order reach you?" });
    const cake = latest(); seen.add(cake.id);
    expect(cake.standing).toBe("question");
    expect(draftOf(cake).options?.map((o) => o[0])).toEqual(["Email me", "Keep a list", "Both"]);
    t.does("ask", { label: "Home delivery", said: "Cakes, delivered", plain: "A choice at checkout.", done: "It can be delivered.", part: "pay", plan: ["The choice"], after: cake.id });
    const deliver = latest();
    expect([deliver.standing, deliver.after?.label]).toEqual(["waiting", "Birthday cake orders"]);
    expect(t.does("build-now", { id: deliver.id })).toBe(false);
    expect(t.does("agree", { id: cake.id, done: "It can be ordered.", answer: "Email me" })).toBe(true);
    expect(t.does("build-now", { id: cake.id })).toBe(true); finish(t, cake.id); t.does("keep", { id: cake.id, on: TODAY });
    expect(t.does("build-now", { id: deliver.id })).toBe(true);
  });

  test("every answer says what it promises, and no plan says it twice", () => {
    for (const said of [...EXAMPLES, "Let customers order a birthday cake ahead of time"]) for (const [answer, , , promise] of understand(said).options ?? []) { expect(promise, answer).toBeTruthy(); expect(understand(said).done, answer).not.toContain(promise); }
  });
});

describe("ordinary requests", () => {
  const PLAIN = ["Put the sourdough up to $9", "Raise all prices by 5%", "The website is really slow on my phone", "I want people to leave reviews of our bread", "add a page about our wedding cakes", "make the buttons green", "Let customers sort products by price", "Email me when somebody orders", "Sell birthday cakes", "remove the newsletter box"];
  test.each(PLAIN)("“%s” is planned, and not by saying it back", (said) => {
    const d = understand(said);
    expect(drafts(said)).toBe(true);
    expect(d.plain).not.toContain(said);
    expect(d.done.length).toBeGreaterThan(1);
    expect(d.done.join(" ")).not.toContain("the way you described");
  });
  test.each([
    ["change the price of the sourdough", "What should the sourdough cost?", "$8.25"],
    ["Can the site say we're closed over the holidays", "Which days are you closed?", "December 24 to January 1"],
    ["The contact form doesn't work", "What happens when you try it?", "I press Send and nothing happens"],
    ["Karen keeps returning things after a month, can you stop her", "What would be different when it's done?", "customers can only return things for 30 days"],
  ])("“%s” is asked about, and the answer is enough to plan", (said, question, answer) => {
    expect(drafts(said)).toBe(false);
    expect(missing(said).question).toBe(question);
    const both = `${said} — ${answer}`;
    expect(drafts(both)).toBe(true);
    expect(understand(both).done.join(" ")).toContain(answer.replace(/^[a-z]/, (c) => c.toUpperCase()).replace("I press", "I press"));
  });
  test("two things that share a word are not mistaken for each other", () => {
    expect(understand("add a page about our wedding cakes").label).toBe("Wedding cakes page");
    expect(understand("Send customers a coupon on their birthday").label).not.toContain("cake");
    expect(understand("mark which breads are gluten free").label).not.toContain("Sold");
    expect(understand("Can people pay when they pick up?").plain).toContain("people can pay when they pick up");
  });
  test("a question is told from a request", () => {
    for (const said of ["Is my website live?", "Can my customers see my changes yet?", "How do I undo something?", "What is a worktree?"]) expect(asksUs(said), said).toBe(true);
    for (const said of ["Can the site say we're closed?", "Can you add a map", ...PLAIN]) expect(asksUs(said), said).toBe(false);
  });
});

describe("asking again for something of the same name", () => {
  test("a second new price is its own request, and the same price again is not", async () => {
    const t = await shopWith(asked("Put the sourdough up to $9", "trying") as never);
    t.does("keep", { id: "asked", on: TODAY });
    expect(already("make the sourdough 50 cents cheaper", t.now())).toBeUndefined();
    expect(understand("make the sourdough 50 cents cheaper", t.now()).done[0]).toBe("Sourdough loaf is $8.50 on every page.");
  });
});

describe("a result and what was agreed", () => {
  const resultOf = async (said: string, answer?: string) => { const t = await shopWith(asked(said, "trying", answer) as never); return { t, r: () => t.now().request("asked")! }; };
  test("a price that a test can check is said to be checked", async () => {
    const { r } = await resultOf("Put the sourdough up to $9");
    expect(agreed(r()).map((l) => [l.said, l.by])[0]).toEqual(["Sourdough loaf is $9.00 on every page.", "test"]);
    expect(checksOf(r()).said).toBe("All checks passed");
    expect(checking(r()).steps[0]).toEqual(["Find the sourdough loaf on Products.", "It should say $9.00."]);
  });
  test("a line only a person can judge is theirs, and the result never says all checks passed", async () => {
    const { r } = await resultOf("Can the site say we're closed over the holidays — December 24 to January 1");
    expect(agreed(r()).filter((l) => l.by === "you").map((l) => l.said)).toEqual(["It can be read on a phone."]);
    expect(checksOf(r())).toEqual({ tone: "go", said: "All tests passed, 1 thing for you to check" });
  });
  test("what somebody added in their own words is theirs to check", async () => {
    const t = await shopWith(), d = understand("Put the sourdough up to $9", t.now());
    t.does("ask", { label: d.label, said: "Put the sourdough up to $9", plain: d.plain, done: [...d.done, "It must say it is still the best."].join(" "), part: "shop", plan: d.plan, build: true });
    const r = t.now().requests.find((x) => x.label === d.label)!;
    expect(agreed(r).filter((l) => l.by === "you").map((l) => l.said)).toEqual(["It must say it is still the best."]);
  });
  test("a tweak changes the list, the check and the shop together", async () => {
    const { t, r } = await resultOf("Put the sourdough up to $9");
    t.does("ask-tweak", { id: "asked", tweak: "make it $8.50" }); finish(t, "asked");
    expect(agreed(r())[0]!.said).toBe("Sourdough loaf is $8.50 on every page.");
    expect(checking(r()).steps[0]![1]).toBe("It should say $8.50.");
    expect(pricesNow([r()])["Sourdough loaf"]).toBe(8.5);
    t.does("ask-tweak", { id: "asked", tweak: "add a picture of the oven" }); finish(t, "asked");
    expect(agreed(r()).at(-1)).toEqual({ said: "Your tweak: add a picture of the oven", by: "you" });
  });
  test("a kept price is where the next one starts", async () => {
    const t = await shopWith(asked("Put the sourdough up to $9", "kept") as never);
    expect(sense("make the sourdough 50 cents cheaper", pricesNow(t.now().kept))!.draft.plain).toContain("from $9.00 to $8.50");
  });
  test("the answer that was picked is what the result is checked for", async () => {
    const { r } = await resultOf("Let customers order a birthday cake ahead of time", "Keep a list");
    expect(agreed(r())[0]!.said).toBe("Every order is listed in the shop admin, newest first.");
    expect(checking(r()).steps[1]![1]).toContain("on the list");
  });
  test("a result with something missing never ticks that line", async () => {
    const r = (await shopWith((s) => Object.assign(s.nodes.find((n) => n.id === "contact")!, { trouble: "Messages have nowhere to go yet." }))).now().request("contact")!;
    expect(agreed(r).at(-1)!.by).toBe("not yet");
  });
});

describe("who can see a kept change", () => {
  test("it is said for every place a result can be, and never claims it is live", async () => {
    const shop = (await shopWith()).now();
    expect(whoSees(shop, shop.request("contact")).lead).toBe("Only you can see this for now.");
    const t = await shopWith(); t.does("keep", { id: "contact", on: TODAY });
    expect(whoSees(t.now(), t.now().request("contact")).lead).toBe("Customers don't see this yet.");
    expect(whoSees(shop, shop.request("card")).rest).toContain("it can't tell");
    const mine = (await shopWith(joinedTo("kept") as never)).now();
    expect(whoSees(mine, mine.request("news")).lead).toBe("Only your copy of my-shop has this.");
    const both = (await shopWith(joinedTo("sent", "added") as never)).now();
    expect(whoSees(both, both.request("news")).lead).toBe("Everybody who works on my-shop has this.");
  });
});

describe("putting right what n-dx wrote", () => {
  test("the owner changes the words, leaves a part out and adds one that was missed", async () => {
    const t = await shopWith(), code = t.now().code.length;
    expect(t.does("correct-project", { id: "my-shop", users: "Regulars, and the two of us" })).toBe(true);
    expect(t.does("correct-part", { id: "acct", label: "Customer accounts" })).toBe(true);
    expect(t.now().project["users"]).toBe("Regulars, and the two of us");
    expect(t.now().part("acct")!.label).toBe("Customer accounts");
    expect(t.does("correct-part", { id: "acct", leftOut: true })).toBe(true);
    expect([t.now().parts.some((p) => p.id === "acct"), t.now().leftOut.map((p) => p.label), t.now().code.length]).toEqual([false, ["Customer accounts"], code]);
    expect(t.does("correct-part", { id: "acct", leftOut: false })).toBe(true);
    expect(t.now().part("acct")!.does.length).toBeGreaterThan(0);
    expect(t.does("add-part", { label: "Wholesale", one: "Cafés order for the week." })).toBe(true);
    expect(t.now().parts.at(-1)!.label).toBe("Wholesale");
  });
  test("the AI may not rewrite them", async () => {
    const t = await shopWith();
    expect(t.does("correct-project", { id: "my-shop", users: "Robots" }, CLAUDE)).toBe(false);
  });
});
