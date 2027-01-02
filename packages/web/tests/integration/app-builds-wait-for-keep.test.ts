/**
 * What a build from the desktop app does to its request in the plan: a finished
 * one stays open until somebody keeps it, and one that is marked as blocked is
 * released only when the person says so. The project is `helpers/build-project.ts`.
 *
 * @see src/server/app/build-acts.ts and src/server/app/build-folder.ts
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ActReply, AppState } from "../../src/shared/index.js";
import { REQUEST } from "../../../hench/tests/helpers/request-repo.js";
import { parseAppAnswer, takeAnswer, type Known } from "../../../desktop/src/shared/waiting.js";
import { buildOf, putBuild } from "../../src/server/app/build-store.js";
import * as savePoints from "../../src/server/app/save-points.js";
import { addChangeNode, findActionableWork, openClaimsStore } from "../../src/server/rex-gateway.js";
import type { ChangeNode, RuleNode } from "../../src/server/rex-gateway.js";
import { BuildProject } from "../helpers/build-project.js";

// Each test starts servers, builds and git many times over, which takes long while other suites run.
vi.setConfig({ testTimeout: 90_000 });

let p: BuildProject;
beforeEach(async () => { p = await BuildProject.start(); });
afterEach(async () => {
  vi.restoreAllMocks();
  await p.stop();
});

type Request = RuleNode & ChangeNode;
const allOf = (nodes: RuleNode[]): RuleNode[] => nodes.flatMap((node) => [node, ...allOf(node.children ?? [])]);
const inPlan = async (id: string): Promise<Request> => allOf((await p.plan()).changes).find((c) => c.id === id)! as Request;
const set = (id: string, fields: Partial<Request>): Promise<void> => p.edit((changes) => {
  Object.assign(allOf(changes).find((node) => node.id === id)!, fields);
});
const statuses = async (id: string): Promise<unknown[]> => {
  const request = await inPlan(id);
  return [request.status ?? "pending", ...(request.children ?? []).filter((c) => c.type !== "change").map((step) => step.status ?? "pending")];
};
const isOver = (id: string): Promise<void> => vi.waitFor(() => expect(buildOf(p.ctx, id)).toBeUndefined(), { timeout: 60_000, interval: 50 });
const hasFailed = (id: string): Promise<void> =>
  vi.waitFor(() => expect(buildOf(p.ctx, id)?.phase).toBe("failed"), { timeout: 60_000, interval: 50 });

const BLOCKED = (id: string, without: string[] = [], which = "This is marked as blocked."): ActReply => ({
  ok: false, said: `${which} Somebody may have done that on purpose.`, needs: "blocked",
  ways: [{ label: "Build it anyway", act: "build-now", args: { id, without: [...without, "blocked"] } }],
});

describe("a request whose last step is built", () => {
  it.each(["complete", "review", "release"] as const)("waits to be kept, is said to be ready to try, and takes a tweak (%s)", async (applyOn) => {
    p.says({ applyOn });
    const { id } = await p.ask("Gift cards");
    let known: Known | null = null;
    const said = (state: AppState): string[] => {
      const taken = takeAnswer(known, parseAppAnswer(JSON.parse(JSON.stringify(state)))!);
      known = taken.known;
      return taken.notices.map((n) => n.title);
    };
    said(await p.state());
    expect(await p.act("build-now", { id })).toEqual({ ok: true, id });
    await isOver(id);
    expect(await statuses(id)).toEqual(["in_progress", "completed", "completed"]);
    expect((await inPlan(id)).appliedAt).toBeUndefined();
    expect(await p.request(id)).toMatchObject({ stage: "trying", lines: [{ said: "It works", by: "you" }] });
    expect(said(await p.state())).toEqual(["Gift cards is ready to try"]);
    expect(findActionableWork(await p.plan()).map((unit) => unit.change.id)).not.toContain(id);

    const { tree, split } = addChangeNode(await p.plan(), { type: "task", parentId: id, title: "Make it green" }, { now: new Date() });
    expect(split).toBeNull();
    await p.edit((changes) => { changes.splice(0, changes.length, ...tree.changes); });
    expect((await p.request(id)).stage).toBe("ready");
    expect(said(await p.state())).toEqual([]);
    expect(await p.act("build-now", { id })).toEqual({ ok: true, id });
    await isOver(id);
    expect(await statuses(id)).toEqual(["in_progress", "completed", "completed", "completed"]);
    expect((await p.request(id)).stage).toBe("trying");
    expect(said(await p.state())).toEqual(["Gift cards is ready to try"]);
  });

  it("was given one step of its own first when it had none", async () => {
    const { id } = await p.ask("Gift cards", []);
    // One that somebody had begun is not split, which would take its finish line from it.
    await set(id, { status: "in_progress", startedAt: "2026-12-30T10:00:00.000Z" });
    expect(await p.act("build-now", { id })).toEqual({ ok: true, id });
    await isOver(id);
    const request = await inPlan(id), [step, ...more] = request.children!;
    expect(more).toEqual([]);
    expect(p.startedSteps()).toEqual([step!.id]);
    expect(step).toMatchObject({ type: "task", title: "Gift cards", acceptanceCriteria: ["It works"], status: "completed" });
    expect(request).toMatchObject({ status: "in_progress", acceptanceCriteria: ["It works"] });
    expect((await p.request(id)).stage).toBe("trying");
  });

  it("is not in the way of the next one, which is first in line while it is built", async () => {
    const one = await p.ask("Gift cards"), two = await p.ask("Vouchers");
    // The project comes with a request of its own, which would be first.
    await set(REQUEST, { status: "deferred" });
    p.says({ steps: { [one.steps[0]!]: { then: "waits" } } });
    await p.act("build-now", { id: one.id });
    const building = await p.until(one.id, (r) => r.stage === "building");
    expect(building.turn).toBeUndefined();
    expect((await p.request(two.id)).turn).toBe(1);
    expect(await p.act("build-sooner", { id: two.id })).toEqual({ ok: true, id: two.id });
    expect((await inPlan(two.id)).priority).toBeUndefined();
  });
});

describe("a request that was put off", () => {
  it("is released by its build, and no other one", async () => {
    const one = await p.ask("Gift cards", ["Only"]), two = await p.ask("Vouchers", ["Only"]);
    for (const id of [one.id, ...one.steps, two.id, ...two.steps]) await set(id, { status: "deferred" });
    expect(await p.act("build-now", { id: one.id })).toEqual({ ok: true, id: one.id });
    await isOver(one.id);
    expect(await statuses(one.id)).toEqual(["in_progress", "completed"]);
    expect(await statuses(two.id)).toEqual(["deferred", "deferred"]);
  });
});

describe("a build that did not begin", () => {
  const pause = (): Promise<Response> => fetch(`${p.url}/api/hench/throttle/pause`, { method: "POST", body: "{}", headers: p.headers });
  /** Each with the mark that a press would take away. */
  const MARKED: Record<string, () => Promise<string>> = {
    "a blocked request": async () => {
      const { id } = await p.ask("Gift cards");
      await set(id, { status: "blocked" });
      return id;
    },
    "a blocked one without steps": async () => {
      const { id } = await p.ask("Gift cards", []);
      await set(id, { status: "blocked" });
      return id;
    },
    "one whose next step is blocked": async () => {
      const { id, steps } = await p.ask("Gift cards");
      await set(steps[0]!, { status: "blocked" });
      return id;
    },
    "one whose steps were given up on": async () => {
      const { id, steps } = await p.ask("Gift cards");
      for (const step of steps) await set(step, { status: "failing" });
      return id;
    },
    "one that was put off": async () => {
      const { id } = await p.ask("Gift cards");
      await set(id, { status: "deferred" });
      return id;
    },
  };
  const press = (id: string) => p.act("build-now", { id, without: ["blocked"] });
  /** All the plan says of it, but not when it was last written. */
  const said = async (id: string): Promise<unknown> =>
    JSON.parse(JSON.stringify(await inPlan(id), (key, value: unknown) => (key.startsWith("lastModified") ? undefined : value)));

  it.each(Object.keys(MARKED))("writes nothing while building is paused: %s", async (kind) => {
    const id = await MARKED[kind]!(), before = await p.plan();
    await pause();
    expect(await press(id)).toMatchObject({ ok: false, said: "Building is paused for this project." });
    expect(await p.plan()).toEqual(before);
  });

  it.each(Object.keys(MARKED))("leaves the plan as it was when something else stands in the way at the last moment: %s", async (kind) => {
    const id = await MARKED[kind]!(), before = await said(id);
    vi.spyOn(savePoints, "savePoint").mockResolvedValue({ ok: false, code: "no-answer", said: "", files: [] });
    expect(await press(id)).toMatchObject({ ok: false, said: "n-dx could not keep a copy of this folder first, so it did not start." });
    expect(await said(id)).toEqual(before);
    expect(p.started()).toEqual([]);
  });

  it.each(Object.keys(MARKED))("leaves the plan as it was when it is taken out of the line again: %s", async (kind) => {
    const id = await MARKED[kind]!(), before = await said(id);
    await p.behindHub({ full: true });
    expect(await press(id)).toEqual({ ok: true, id });
    expect(buildOf(p.ctx, id)?.phase).toBe("waiting");
    expect(await p.act("stop-build", { id })).toEqual({ ok: true, id });
    expect(await said(id)).toEqual(before);
    expect(buildOf(p.ctx, id)).toBeUndefined();
  });

  it("gives the mark back when it is refused at its turn, also by the next server", async () => {
    const id = await MARKED["one whose next step is blocked"]!();
    const { makeRoom } = await p.behindHub({ full: true });
    await press(id);
    p.forget();
    await set(id, { question: "Which cards?" });
    makeRoom();
    await hasFailed(id);
    await vi.waitFor(async () => expect(await statuses(id)).toEqual(["pending", "blocked", "pending"]), { timeout: 20_000 });
  });

  it("gives the mark back when the server ended while it was starting", async () => {
    const id = await MARKED["a blocked request"]!(), before = await said(id);
    await p.behindHub({ full: true });
    await press(id);
    putBuild(p.ctx, { ...buildOf(p.ctx, id)!, phase: "starting" });
    await p.restart(id);
    expect(buildOf(p.ctx, id)).toMatchObject({ phase: "failed" });
    expect(await said(id)).toEqual(before);
  });

  it("gives the mark back when it ends before it did anything", async () => {
    const { id, steps } = await p.ask("Gift cards");
    await set(steps[0]!, { status: "blocked" });
    p.says({ steps: { [steps[0]!]: { refuses: "Error: no", then: "done" } } });
    await press(id);
    await hasFailed(id);
    expect(await statuses(id)).toEqual(["pending", "blocked", "pending"]);
    expect(await p.act("build-now", { id })).toEqual(BLOCKED(id));
  });

  it("gives back only what nobody else changed meanwhile", async () => {
    const { id, steps } = await p.ask("Gift cards");
    for (const step of steps) await set(step, { status: "failing" });
    await p.behindHub({ full: true });
    await press(id);
    await set(steps[1]!, { status: "completed" });
    await p.act("stop-build", { id });
    expect(await statuses(id)).toEqual(["pending", "failing", "completed"]);
  });

  it("releases no step that another copy of the project works on", async () => {
    const { id, steps } = await p.ask("Gift cards");
    await set(steps[0]!, { status: "blocked" });
    await openClaimsStore(p.ctx.projectDir).claim(steps[0]!, { worktreeRoot: `${p.ctx.projectDir}-other`, pid: process.pid });
    expect(await press(id)).toMatchObject({ ok: false, needs: "busy", said: "Another copy of this project on this computer is building this now." });
    expect(await statuses(id)).toEqual(["pending", "blocked", "pending"]);
  });
});

describe("a request that is marked as blocked", () => {
  it("is asked about before anything is written, and only \"Build it anyway\" releases it, and only it", async () => {
    const { id } = await p.ask("Gift cards"), other = await p.ask("Vouchers", ["Only"]);
    for (const blocked of [id, other.id]) await set(blocked, { status: "blocked" });
    for (const act of ["build-now", "carry-on"]) expect(await p.act(act, { id })).toEqual(BLOCKED(id));
    expect(await p.act("build-now", { id, without: ["no-tests"] })).toEqual(BLOCKED(id, ["no-tests"]));
    expect(await statuses(id)).toEqual(["blocked", "pending", "pending"]);
    expect(buildOf(p.ctx, id)).toBeUndefined();
    expect(p.started()).toEqual([]);

    // Whatever else is asked about comes first, so nobody is asked about this twice, and it carries nothing of it.
    p.says({ resolve: { warnings: [{ code: "no-test-command", message: "" }] } });
    for (const without of [[], ["blocked"]]) {
      expect(await p.act("build-now", { id, without })).toMatchObject({
        needs: "no-tests", ways: [{ act: "build-now", args: { id, without: ["no-tests"] } }],
      });
    }
    expect(await p.act("build-now", { id, without: ["no-tests"] })).toEqual(BLOCKED(id, ["no-tests"]));
    expect(await statuses(id)).toEqual(["blocked", "pending", "pending"]);

    expect(await p.act("build-now", { id, without: ["no-tests", "blocked"] })).toEqual({ ok: true, id });
    expect(buildOf(p.ctx, id)!.without).toEqual(["no-tests"]);
    await isOver(id);
    expect(await statuses(id)).toEqual(["in_progress", "completed", "completed"]);
    expect(await statuses(other.id)).toEqual(["blocked", "pending"]);
  });

  it("is given its one step by the same press when it has none", async () => {
    const { id } = await p.ask("Gift cards", []);
    await set(id, { status: "blocked" });
    expect(await p.act("build-now", { id })).toEqual(BLOCKED(id));
    expect(await statuses(id)).toEqual(["blocked"]);
    expect(await p.act("build-now", { id, without: ["blocked"] })).toEqual({ ok: true, id });
    await isOver(id);
    expect(await statuses(id)).toEqual(["in_progress", "completed"]);
  });

  it("is the same question for its next step", async () => {
    const { id, steps } = await p.ask("Gift cards");
    await set(steps[0]!, { status: "blocked" });
    expect(await p.act("build-now", { id })).toEqual(BLOCKED(id));
    expect(await statuses(id)).toEqual(["pending", "blocked", "pending"]);
    expect(await p.act("build-now", { id, without: ["blocked"] })).toEqual({ ok: true, id });
    await isOver(id);
    expect(await statuses(id)).toEqual(["in_progress", "completed", "completed"]);
  });

  it("goes no further when it was marked while one step was built", async () => {
    const { id, steps } = await p.ask("Gift cards", ["First", "Second", "Third"]);
    p.says({ steps: { [steps[0]!]: { waitsFor: "marked", then: "done" } } });
    await p.act("build-now", { id });
    await p.haveStarted(1);
    await set(id, { status: "blocked" });
    p.goOn("marked");
    await hasFailed(id);
    expect(p.startedSteps()).toEqual([steps[0]]);
    expect(await p.request(id)).toMatchObject({
      stage: "ready", held: "blocked", trouble: "This is marked as blocked.", troubleWhy: "Somebody may have done that on purpose.",
    });
    for (const act of ["build-now", "carry-on"]) expect(await p.act(act, { id })).toEqual(BLOCKED(id));

    // The step after the released one can be marked as well, and that is asked anew.
    p.says({ steps: { [steps[1]!]: { waitsFor: "marked too", then: "done" } } });
    expect(await p.act("build-now", { id, without: ["blocked"] })).toEqual({ ok: true, id });
    await p.haveStarted(2);
    await set(steps[2]!, { status: "blocked" });
    p.goOn("marked too");
    await hasFailed(id);
    expect(await statuses(id)).toEqual(["in_progress", "completed", "completed", "blocked"]);
    expect((await p.request(id)).trouble).toBe("This is marked as blocked.");
  });

  it.each(["the request", "its step"])("does not start at its turn when %s was marked while it waited", async (which) => {
    const { id, steps } = await p.ask("Gift cards", ["Only"]);
    const { makeRoom } = await p.behindHub({ full: true });
    expect(await p.act("build-now", { id })).toEqual({ ok: true, id });
    await set(which === "the request" ? id : steps[0]!, { status: "blocked" });
    makeRoom();
    await hasFailed(id);
    expect(p.started()).toEqual([]);
    expect(buildOf(p.ctx, id)).toMatchObject({ trouble: "This is marked as blocked." });
  });

  it("is never released while it lacks its finish line, has a question, or waits for another", async () => {
    const one = await p.ask("Gift cards"), two = await p.ask("Vouchers");
    const press = () => p.act("build-now", { id: one.id, without: ["blocked"] });
    await set(one.id, { status: "blocked", acceptanceCriteria: [] });
    expect(await press()).toEqual({
      ok: false, said: "Nobody has said yet how to tell when this is finished.", ways: [{ label: "Say how", open: `/ask/${one.id}` }],
    });
    await set(one.id, { acceptanceCriteria: ["It works"], question: "Which cards?" });
    expect(await press()).toMatchObject({ said: "One thing has to be settled first: Which cards?", ways: [{ open: `/ask/${one.id}` }] });
    await p.edit((changes) => {
      const request = changes.find((c) => c.id === one.id)!;
      delete request.question;
      request.blockedBy = [two.id];
    });
    expect(await press()).toMatchObject({ said: "This waits until \"Vouchers\" is finished." });
    expect(await statuses(one.id)).toEqual(["blocked", "pending", "pending"]);
  });
});

describe("a request inside one that is marked as blocked", () => {
  /** "Gift cards" and what is given, in "Payments". */
  const inside = async (steps: string[]): Promise<{ id: string; steps: string[]; outer: string; other: string }> => {
    const outer = await p.ask("Payments", []), one = await p.ask("Gift cards", steps), other = await p.ask("Vouchers", ["Only"]);
    await p.edit((changes) => {
      const its = changes.filter((c) => c.id === one.id || c.id === other.id);
      changes.splice(0, changes.length, ...changes.filter((c) => !its.includes(c)));
      changes.find((c) => c.id === outer.id)!.children = its;
    });
    p.repo.commit("all in one", ".rex/changes");
    return { ...one, outer: outer.id, other: other.id };
  };
  const ASKED = (id: string, without: string[] = []): ActReply => BLOCKED(id, without, "This is part of \"Payments\", which is marked as blocked.");

  it.each([["with steps", ["First", "Second"]], ["without steps", []]])("is asked about, and built without releasing that one (%s)", async (_, steps) => {
    const { id, outer, other } = await inside(steps);
    await set(outer, { status: "blocked" });
    const before = await p.plan();
    for (const act of ["build-now", "carry-on"]) expect(await p.act(act, { id })).toEqual(ASKED(id));
    expect(await p.act("build-now", { id, without: ["no-tests"] })).toEqual(ASKED(id, ["no-tests"]));
    expect(await p.plan()).toEqual(before);

    expect(await p.act("build-now", { id, without: ["blocked"] })).toEqual({ ok: true, id });
    await isOver(id);
    expect(p.startedSteps()).toHaveLength(Math.max(steps.length, 1));
    expect(await statuses(id)).toEqual(["in_progress", ...p.startedSteps().map(() => "completed")]);
    expect(await statuses(outer)).toEqual(["blocked"]);
    expect(await statuses(other)).toEqual(["pending", "pending"]);
    expect((await p.request(id)).stage).toBe("trying");
  });

  it("starts at its turn when that was said before it got in line", async () => {
    const { id, outer } = await inside(["Only"]);
    await set(outer, { status: "blocked" });
    const { makeRoom } = await p.behindHub({ full: true });
    expect(await p.act("build-now", { id, without: ["blocked"] })).toEqual({ ok: true, id });
    makeRoom();
    await isOver(id);
    expect(await statuses(id)).toEqual(["in_progress", "completed"]);
  });

  it("goes no further when that one was marked while a step was built, and is asked about at the next press", async () => {
    const { id, steps, outer } = await inside(["First", "Second"]);
    p.says({ steps: { [steps[0]!]: { waitsFor: "marked", then: "done" } } });
    await p.act("build-now", { id });
    await p.haveStarted(1);
    await set(outer, { status: "blocked" });
    p.goOn("marked");
    await hasFailed(id);
    expect(p.startedSteps()).toEqual([steps[0]]);
    expect(await p.request(id)).toMatchObject({
      trouble: "This is part of \"Payments\", which is marked as blocked.", troubleWhy: "Somebody may have done that on purpose.",
    });
    expect(await p.act("carry-on", { id })).toEqual(ASKED(id));
    expect(await p.act("build-now", { id, without: ["blocked"] })).toEqual({ ok: true, id });
    await isOver(id);
    expect(await statuses(id)).toEqual(["in_progress", "completed", "completed"]);
  });
});
