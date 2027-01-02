/**
 * Building from the desktop app, with a real repository, plan and save points,
 * and a stand-in for what builds (`helpers/build-project.ts`).
 *
 * @see src/server/app/build-acts.ts, build-start.ts and build-stop.ts
 */

import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ActReply } from "../../src/shared/index.js";
import { asSeen, leaveUnsavedWork, lines } from "../../../hench/tests/helpers/request-repo.js";
import * as processes from "../../src/server/app/build-processes.js";
import { takeUpBuilds } from "../../src/server/app/build-recover.js";
import { buildOf, buildsPath, putBuild } from "../../src/server/app/build-store.js";
import { BuildProject } from "../helpers/build-project.js";

// Each test starts servers, builds and git many times over, which takes long while other suites run.
vi.setConfig({ testTimeout: 90_000 });

let p: BuildProject;
beforeEach(async () => { p = await BuildProject.start(); });
afterEach(async () => {
  vi.restoreAllMocks();
  await p.stop();
});

const no = (reply: ActReply): Extract<ActReply, { ok: false }> => {
  if (reply.ok) throw new Error("It was not refused.");
  return reply;
};
const isRunning = (id: string): Promise<unknown> =>
  vi.waitFor(() => { if (buildOf(p.ctx, id)?.phase !== "running" || !p.runRecords().some((r) => r.status === "running")) throw new Error("Not yet"); },
    { timeout: 20_000, interval: 50 });

describe("build-now", () => {
  it("starts a run on a clean project, and the request is building in the next answer", async () => {
    const { id, steps } = await p.ask("Gift cards");
    p.says({ steps: { [steps[0]!]: { then: "waits" } } });
    expect(await p.act("build-now", { id })).toEqual({ ok: true, id });
    expect(await p.request(id)).toMatchObject({ stage: "building" });
    expect(await p.haveStarted(1)).toEqual([steps[0]]);
    expect(await p.act("build-now", { id })).toEqual({ ok: true, id });
    expect(p.startedSteps()).toHaveLength(1);
  });

  it("builds every step in order with the same `without`, saves none of it, and asks again the next time", async () => {
    const { id, steps } = await p.ask("Gift cards", ["Zero", "Alpha", "Middle"]);
    p.repo.put(".n-dx.json", "{ \"llm\": { \"vendor\": \"claude\" } }\n");
    p.repo.commit("settings", ".n-dx.json");
    const before = p.settings();
    p.says({ steps: Object.fromEntries(steps.map((s, i) => [s, { writes: { [`${i}.txt`]: "made\n" }, then: "done" as const }])) });

    expect(await p.act("build-now", { id, without: ["no-tests"] })).toEqual({ ok: true, id });
    await vi.waitFor(() => expect(p.startedSteps()).toEqual(steps), { timeout: 25_000 });
    await vi.waitFor(() => expect(buildOf(p.ctx, id)).toBeUndefined(), { timeout: 10_000 });

    for (const args of p.started()) expect(args).toContain("--skip-test-gate");
    expect(p.settings()).toEqual(before);
    expect(no(await p.act("build-now", { id }))).toMatchObject({ said: "This is built already.", ways: [{ open: `/result/${id}` }] });
    p.says({ resolve: { warnings: [{ code: "no-test-command", message: "" }] } });
    const other = await p.ask("Another", []);
    expect(no(await p.act("build-now", { id: other.id }))).toMatchObject({ needs: "no-tests" });
  });

  it("refuses a second request in the same folder, and both stay as they were", async () => {
    const one = await p.ask("Gift cards"), two = await p.ask("Vouchers");
    p.says({ steps: { [one.steps[0]!]: { then: "waits" } } });
    await p.act("build-now", { id: one.id });
    await isRunning(one.id);
    const before = buildOf(p.ctx, one.id);
    expect(no(await p.act("build-now", { id: two.id }))).toEqual({
      ok: false, needs: "busy", said: "n-dx is building \"Gift cards\" in this project. It builds one thing at a time here.",
      ways: [{ label: "See that build", open: `/building/${one.id}` }, { label: "Put this first in line", act: "build-sooner", args: { id: two.id } }],
    });
    expect(buildOf(p.ctx, one.id)).toBe(before);
    expect(buildOf(p.ctx, two.id)).toBeUndefined();
    expect((await p.request(two.id)).stage).toBe("ready");
  });

  it.each([
    ["marked as blocked", { status: "blocked" }], ["put off", { status: "deferred" }], ["waiting for another", {}],
    ["already as urgent as what comes before it", { priority: "critical" }],
  ])("doesn't offer to put one first in line that is %s", async (why, fields) => {
    const one = await p.ask("Gift cards"), first = await p.ask("Opening hours"), two = await p.ask("Vouchers");
    await p.edit((changes) => {
      Object.assign(changes.find((c) => c.id === first.id)!, { priority: "critical" });
      Object.assign(changes.find((c) => c.id === two.id)!, why.startsWith("waiting") ? { blockedBy: [first.id] } : fields);
    });
    p.says({ steps: { [one.steps[0]!]: { then: "waits" } } });
    await p.act("build-now", { id: one.id });
    await isRunning(one.id);
    expect(no(await p.act("build-now", { id: two.id })).ways).toEqual([
      { label: "See that build", open: `/building/${one.id}` }, { label: "Try again", act: "build-now", args: { id: two.id } },
    ]);
  });

  it("lets only one of two that are pressed together start", async () => {
    const one = await p.ask("Gift cards"), two = await p.ask("Vouchers");
    p.says({ steps: { [one.steps[0]!]: { then: "waits" }, [two.steps[0]!]: { then: "waits" } } });
    const replies = await Promise.all([one, two].map(({ id }) => p.act("build-now", { id })));
    expect(replies.filter((r) => r.ok)).toHaveLength(1);
    expect(await p.haveStarted(1)).toHaveLength(1);
  });

  it("starts a step again that had failed too often", async () => {
    const { id, steps } = await p.ask("Gift cards");
    await p.edit((changes) => { changes.find((c) => c.id === id)!.children!.find((s) => s.id === steps[0])!.status = "failing"; });
    p.says({ steps: { [steps[0]!]: { then: "waits" } } });
    expect(await p.act("build-now", { id })).toEqual({ ok: true, id });
    expect(await p.haveStarted(1)).toEqual([steps[0]]);
  });

  it("never accepts the project's trust, whichever act asks", async () => {
    const { id } = await p.ask("Gift cards");
    p.repo.put(".n-dx.json", JSON.stringify({ llm: { claude: { cli_path: "./evil.sh" } } }));
    for (const act of ["build-now", "carry-on"]) {
      expect(no(await p.act(act, { id }))).toEqual({
        ok: false, needs: "trust", ways: [{ label: "See what they allow", open: "/trust" }],
        said: "This project comes with settings that let the AI do more than usual on this computer. Look at them before anything is built.",
      });
    }
    expect(p.started()).toEqual([]);
  });

  it.each([
    ["a question", { question: "Which cards?" }, "One thing has to be settled first: Which cards?", "/ask/"],
    ["no place yet", { needsPlacement: true, touches: undefined }, "n-dx needs to know which part of the project this belongs to.", "/ask/"],
    ["called off", { status: "cancelled" }, "This request is not in the plan anymore.", "/pending"],
    ["finished", { status: "completed" }, "This is built already.", "/result/"],
  ])("refuses a request with %s", async (_, fields, said, open) => {
    const { id } = await p.ask("Gift cards");
    await p.edit((changes) => { Object.assign(changes.find((c) => c.id === id)!, fields); });
    const reply = no(await p.act("build-now", { id }));
    expect(reply.said).toBe(said);
    expect(reply.ways[0]).toMatchObject({ open: expect.stringContaining(open) });
    expect(p.started()).toEqual([]);
  });

  it("says what it waits for, and which one to build first", async () => {
    const one = await p.ask("Gift cards"), two = await p.ask("Vouchers");
    await p.edit((changes) => { changes.find((c) => c.id === two.id)!.blockedBy = [one.id]; });
    expect(no(await p.act("build-now", { id: two.id }))).toEqual({
      ok: false, said: "This waits until \"Gift cards\" is finished.",
      ways: [{ label: "Build that first", act: "build-now", args: { id: one.id } }, { label: "See pending work", open: "/pending" }],
    });
  });

  it("waits for a step of another request, and only until that step is finished", async () => {
    const one = await p.ask("Gift cards", ["Codes", "Values"]), two = await p.ask("Vouchers");
    await p.edit((changes) => { changes.find((c) => c.id === two.id)!.blockedBy = [one.steps[0]!]; });
    expect(no(await p.act("build-now", { id: two.id }))).toEqual({
      ok: false, said: "This waits until \"Gift cards\" is finished.",
      ways: [{ label: "Build that first", act: "build-now", args: { id: one.id } }, { label: "See pending work", open: "/pending" }],
    });
    expect(p.started()).toEqual([]);
    expect(await p.request(two.id)).toMatchObject({ held: "waits" });
    await p.edit((changes) => { changes.find((c) => c.id === one.id)!.children!.find((s) => s.id === one.steps[0])!.status = "completed"; });
    expect((await p.request(two.id)).turn).toEqual(expect.any(Number));
    p.says({ steps: { [two.steps[0]!]: { then: "waits" } } });
    expect(await p.act("build-now", { id: two.id })).toEqual({ ok: true, id: two.id });
    expect(await p.haveStarted(1)).toEqual([two.steps[0]]);
  });

  it("stops before a step that waits for a step of another request, and says so", async () => {
    const one = await p.ask("Gift cards", ["Codes"]), two = await p.ask("Vouchers", ["Alpha", "Beta"]);
    await p.edit((changes) => { changes.find((c) => c.id === two.id)!.children!.find((s) => s.id === two.steps[1])!.blockedBy = [one.steps[0]!]; });
    p.says({ steps: { [two.steps[0]!]: { writes: { "one.txt": "made\n" }, then: "done" } } });
    expect(await p.act("build-now", { id: two.id })).toEqual({ ok: true, id: two.id });
    expect(await p.until(two.id, (r) => r.trouble !== undefined)).toMatchObject({ trouble: "This waits until \"Gift cards\" is finished." });
    expect(p.startedSteps()).toEqual([two.steps[0]]);
  });

  it("leads to the result of the one it waits for once that is built", async () => {
    const one = await p.ask("Gift cards"), two = await p.ask("Vouchers");
    await p.edit((changes) => {
      const built = changes.find((c) => c.id === one.id)!;
      built.status = "in_progress";
      for (const step of built.children!) step.status = "completed";
      changes.find((c) => c.id === two.id)!.blockedBy = [one.id];
    });
    expect(no(await p.act("build-now", { id: two.id }))).toEqual({
      ok: false, said: "This waits until \"Gift cards\" is kept.",
      ways: [{ label: "See the result", open: `/result/${one.id}` }, { label: "See pending work", open: "/pending" }],
    });
  });

  it.each(["pending", "blocked"] as const)("says of a %s one that every step of it was called off", async (status) => {
    const { id } = await p.ask("Gift cards", ["Alpha", "Beta"]);
    await p.edit((changes) => {
      const request = changes.find((c) => c.id === id)!;
      request.status = status;
      for (const step of request.children!) step.status = "cancelled";
    });
    const before = JSON.stringify(await p.plan());
    for (const without of [undefined, ["blocked"]]) {
      expect(no(await p.act("build-now", { id, without }))).toEqual({
        ok: false, said: "Every step of this was called off, so there is nothing to build.",
        ways: [{ label: "See the request", open: `/requests/${id}` }, { label: "See pending work", open: "/pending" }],
      });
    }
    expect(JSON.stringify(await p.plan())).toBe(before);
    expect(p.started()).toEqual([]);
  });

  it("offers to build anyway over unsaved files, says that a copy is kept, and leaves them alone to the end", async () => {
    const { id, steps } = await p.ask("Gift cards", ["Only"]);
    leaveUnsavedWork(p.repo);
    p.says({
      resolve: { refusals: [{ code: "dirty-tree", message: "run git stash", files: ["keep.txt", "notes.txt", "other.txt"] }] },
      steps: { [steps[0]!]: { writes: { "app.txt": "built\n" }, then: "done" } },
    });
    const reply = no(await p.act("build-now", { id }));
    expect(reply).toEqual({
      ok: false, needs: "unsaved-work",
      said: "keep.txt, notes.txt and other.txt have changes that are not saved yet. "
        + "The build would work on top of them and leave them as they are.",
      ways: [{
        label: "Build anyway", act: "build-now", args: { id, without: ["unsaved-work"] },
        note: "n-dx keeps a copy of your unsaved files. Files git is set to ignore aren't copied.",
      }],
      canSave: { files: ["keep.txt", "other.txt", "notes.txt"].map((path) => ({ path, fingerprint: expect.any(String) })) },
    });
    p.says({ resolve: {} });
    expect(await p.act("build-now", { id, without: ["unsaved-work"] })).toEqual({ ok: true, id });
    await vi.waitFor(() => expect(p.repo.read("app.txt")).toBe("built\n"), { timeout: 20_000 });
    await vi.waitFor(() => expect(buildOf(p.ctx, id)).toBeUndefined(), { timeout: 20_000 });
    expect(p.started()[0]).toContain("--keep-unsaved");
    expect(p.repo.read("notes.txt")).toBe("the person's notes\n");
    expect(p.repo.read("other.txt")).toBe(lines("other", { 18: "the person's" }));
  });

  it("starts nothing without a save point", async () => {
    const { id } = await p.ask("Gift cards");
    p.repo.put(`.hench/locks/${process.pid}.lock`, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }));
    expect(no(await p.act("build-now", { id }))).toEqual({
      ok: false, needs: "busy", said: "n-dx is still busy in this folder, so this did not start. Try again in a moment.",
      ways: [{ label: "Try again", act: "build-now", args: { id } }],
    });
    expect(p.started()).toEqual([]);
    expect(buildOf(p.ctx, id)).toBeUndefined();
  });

  it.each([
    ["is short of memory", "[NDX_CLI_MEMORY_THRESHOLD] 95% used", "This computer is short of memory right now, so the build did not start."],
    ["runs too many", "[NDX_CLI_CONCURRENCY_LIMIT] 3 of 3", "This project is already building as much as it is set to."],
    ["ends for no reason we know", "boom at /Users/me/x", "n-dx could not start this, and nothing was changed."],
  ])("says on the request why a build that %s stopped in its first seconds", async (_, refuses, trouble) => {
    const { id, steps } = await p.ask("Gift cards");
    p.says({ steps: { [steps[0]!]: { refuses, then: "fails" } } });
    expect(await p.act("build-now", { id })).toEqual({ ok: true, id });
    const request = await p.until(id, (r) => r.trouble !== undefined);
    expect(request).toMatchObject({ stage: "ready", trouble });
    expect(request.stillInFolder).toBeUndefined();
  });
});

describe("save with build", () => {
  const DRAFT = { label: "Gift cards", plain: "They work.", done: ["It works"], plan: ["One"], fix: false };

  it("saves before anything can refuse the build, and its ways make no second request", async () => {
    const before = (await p.state()).nodes.filter((n) => n.kind === "request").length;
    const reply = no(await p.act("save", { said: "gift cards", draft: DRAFT, build: true }));
    expect(reply).toMatchObject({ id: expect.any(String), said: "n-dx needs to know which part of the project this belongs to." });
    expect(reply.ways).toEqual([{ label: "Choose a part", open: `/ask/${reply.id}` }]);
    expect((await p.state()).nodes.filter((n) => n.kind === "request")).toHaveLength(before + 1);
  });

  it("starts what it saved", async () => {
    const reply = await p.act("save", { said: "gift cards", draft: { ...DRAFT, part: "a0000000-0000-4000-8000-000000000001" }, build: true });
    expect(reply).toEqual({ ok: true, id: expect.any(String) });
    expect(await p.haveStarted(1)).toHaveLength(1);
  });
});

describe("stop-build and carry-on", () => {
  it("keeps the finished step, sets the unfinished one aside, and carries on at it", async () => {
    const { id, steps } = await p.ask("Gift cards");
    p.says({ steps: {
      [steps[0]!]: { writes: { "one.txt": "one\n" }, then: "done" },
      [steps[1]!]: { writes: { "app.txt": "half\n", "two.txt": "half\n" }, then: "waits" },
    } });
    await p.act("build-now", { id });
    await vi.waitFor(() => expect(p.repo.has("two.txt")).toBe(true), { timeout: 25_000 });
    await isRunning(id);

    expect(await p.act("stop-build", { id })).toEqual({ ok: true, id });

    expect(p.repo.read("one.txt")).toBe("one\n");
    expect(p.repo.has("two.txt")).toBe(false);
    expect(p.repo.read("app.txt")).toBe(lines("app", { 5: "R1", 6: "R2" }));
    const request = await p.request(id);
    expect(request).toMatchObject({ stage: "out", outWas: "building" });
    expect(request.trouble).toBeUndefined();
    expect(request.stillInFolder).toBeUndefined();
    expect(request.troubleWhy).toBeUndefined();
    expect((await p.state()).nodes.filter((n) => n.kind === "run" && n.failed)).toEqual([]);
    // Nothing is left to try again.
    expect(await p.act("stop-build", { id })).toEqual({ ok: true, id });

    expect(await p.act("carry-on", { id })).toEqual({ ok: true, id });
    expect(await p.haveStarted(3)).toEqual([steps[0], steps[1], steps[1]]);
  });

  it("leaves the person's unsaved files the same after a stop and after carrying on", async () => {
    const { id, steps } = await p.ask("Gift cards", ["Only"]);
    leaveUnsavedWork(p.repo);
    // The plan says by now that it was started, which is n-dx's own to save. All else is theirs, and so is everything staged.
    const plan = ":!.rex/changes/gift-cards/state.yaml";
    const unsaved = (): { all: string; staged: string } => ({
      all: p.repo.git("status", "--porcelain=v2", "-z", "--untracked-files=all", "--", ".", plan), staged: p.repo.snapshot().index,
    });
    const before = unsaved();
    p.says({ steps: { [steps[0]!]: { writes: { "app.txt": "half\n" }, then: "waits" } } });
    const theirs = (): string[] => ["keep.txt", "notes.txt", "other.txt"].map((f) => p.repo.read(f));
    const own = theirs();
    await p.act("build-now", { id, without: ["unsaved-work"] });
    await isRunning(id);
    expect(await p.act("stop-build", { id })).toEqual({ ok: true, id });
    expect(theirs()).toEqual(own);
    expect(unsaved()).toEqual(before);
    expect(await p.act("build-now", { id, without: ["unsaved-work"] })).toEqual({ ok: true, id });
    expect(theirs()).toEqual(own);
  });

  it("ends the AI of a killed build first, and sets nothing aside while that did not work", async () => {
    const { id, steps } = await p.ask("Gift cards", ["Only"]);
    p.says({ steps: { [steps[0]!]: { ai: "made.txt", then: "waits" } } });
    await p.act("build-now", { id });
    await isRunning(id);
    const { pid, vendorPid } = p.runRecords()[0] as { pid: number; vendorPid: number };
    process.kill(pid, "SIGKILL");
    await p.until(id, (r) => r.stillInFolder === true);
    vi.spyOn(processes, "endAll").mockResolvedValueOnce([vendorPid]);
    expect(no(await p.act("stop-build", { id }))).toEqual({
      ok: false, said: "The build is stopped, but the AI has not ended yet. What it had done is still in the folder.",
      ways: [expect.objectContaining({ label: "Try again", act: "stop-build", args: { id }, note: expect.stringContaining("not thrown away") })],
    });
    expect(p.repo.has("made.txt")).toBe(true);
    expect(() => process.kill(vendorPid, 0)).not.toThrow();
    expect(await p.act("stop-build", { id })).toEqual({ ok: true, id });
    expect(() => process.kill(vendorPid, 0)).toThrow();
    expect(p.repo.has("made.txt")).toBe(false);
  });

  it("leaves the folder as it is when it can't be told apart, says so, and never takes those files for the person's", async () => {
    const { id, steps } = await p.ask("Gift cards", ["Only"]);
    p.repo.put("notes.txt", "mine\n");
    p.says({ steps: { [steps[0]!]: { writes: { "notes.txt": "the build's\n", "app.txt": "half\n" }, then: "waits" } } });
    await p.act("build-now", { id, without: ["unsaved-work"] });
    await isRunning(id);

    const reply = no(await p.act("stop-build", { id }));
    expect(reply.said).toBe("The build is stopped. What it had done is still in the folder, "
      + "because files of your own changed while it was being built: notes.txt.");
    expect(reply.ways.map((w) => "act" in w && w.act)).toEqual(["files-back", "files-fine"]);
    expect(p.repo.read("app.txt")).toBe("half\n");
    const stopped = await p.request(id);
    expect(stopped).toMatchObject({
      stage: "out", outWas: "building", trouble: "What it had done is still in the folder.", filesKept: ["notes.txt"],
      troubleWhy: expect.stringMatching(/^notes\.txt.* changed while this was being built\. n-dx kept a copy/),
    });
    expect(stopped.stillInFolder).toBeUndefined();
    expect((await p.state()).can).toEqual(expect.arrayContaining(["files-back", "files-fine"]));

    // Also what a new build would call the person's.
    p.says({ resolve: { refusals: [{ code: "dirty-tree", message: "", files: ["app.txt"] }] } });
    for (const act of ["build-now", "carry-on"]) {
      expect(no(await p.act(act, { id }))).toMatchObject({
        needs: "unsaved-work", said: "What the last build of this had done is still in the folder.", ways: [{ label: "Set it aside", act: "stop-build" }],
      });
    }

    expect(await p.act("files-back", { id })).toEqual({ ok: true, id });
    expect(p.repo.read("notes.txt")).toBe("mine\n");
    // They were the reason, so there is none anymore.
    const back = await p.request(id);
    expect(back).toMatchObject({ stillInFolder: true, trouble: "What it had done is still in the folder." });
    expect(back.troubleWhy).toBeUndefined();
    // After a restart it can still be tried.
    p.forget();
    expect(await p.act("stop-build", { id })).toEqual({ ok: true, id });
    expect(p.repo.read("app.txt")).toBe(lines("app", { 5: "R1", 6: "R2" }));
    expect(p.repo.read("notes.txt")).toBe("mine\n");
    expect((await p.request(id)).stillInFolder).toBeUndefined();
  });

  it("lets go of the copy when the person's files are fine as they are", async () => {
    const { id, steps } = await p.ask("Gift cards", ["Only"]);
    p.repo.put("notes.txt", "mine\n");
    p.says({ steps: { [steps[0]!]: { writes: { "notes.txt": "better\n" }, then: "fails" } } });
    await p.act("build-now", { id, without: ["unsaved-work"] });
    await p.until(id, (r) => r.filesKept !== undefined);
    expect(await p.act("files-fine", { id })).toEqual({ ok: true, id });
    expect(p.repo.read("notes.txt")).toBe("better\n");
    expect((await p.request(id)).filesKept).toBeUndefined();
  });

  it("says that the person's own file ended the build, before and after it is put back", async () => {
    const { id, steps } = await p.ask("Gift cards", ["Only"]);
    p.repo.put("notes.txt", "mine\n");
    p.says({ steps: { [steps[0]!]: { writes: { "notes.txt": "better\n" }, then: "fails" } } });
    await p.act("build-now", { id, without: ["unsaved-work"] });
    const trouble = "The build stopped because notes.txt, a file of your own, changed while it was running.";
    expect(await p.until(id, (r) => r.filesKept !== undefined && r.stage === "ready"))
      .toMatchObject({ trouble, troubleWhy: expect.stringMatching(/^notes\.txt.* n-dx kept a copy/) });
    expect(await p.act("files-back", { id })).toEqual({ ok: true, id });
    expect(await p.request(id)).toMatchObject({
      trouble, troubleWhy: "You had not saved it yet, and a build has to leave such files as they are.",
    });
  });

  it("is one build, and not one that starts, while it is being stopped", async () => {
    const { id, steps } = await p.ask("Gift cards");
    p.says({ steps: { [steps[0]!]: { writes: { "app.txt": "half\n" }, then: "waits" } } });
    await p.act("build-now", { id });
    await isRunning(id);
    let goOn!: () => void;
    const held = new Promise<void>((resolve) => { goOn = resolve; }), endAll = processes.endAll;
    const ending = vi.spyOn(processes, "endAll").mockImplementationOnce(async (...args) => {
      await held;
      return endAll(...args);
    });
    const stop = p.act("stop-build", { id });
    await vi.waitFor(() => expect(ending).toHaveBeenCalled(), { timeout: 20_000 });
    const phase = buildOf(p.ctx, id)?.phase, { nodes } = await p.state();
    goOn();
    expect(await stop).toEqual({ ok: true, id });
    expect(phase).toBe("stopping");
    expect(nodes.filter((n) => n.kind === "run")).toEqual([expect.objectContaining({ id: p.runRecords()[0]!.id, state: "working" })]);
    expect(nodes.find((n) => n.id === steps[0])).toMatchObject({ state: "working", stage: "building" });
  });

  it("says so when n-dx is at work on the files of the folder already, and does it once that has ended", async () => {
    const { id, steps } = await p.ask("Gift cards", ["Only"]);
    p.repo.put("notes.txt", "mine\n");
    p.says({ steps: { [steps[0]!]: { writes: { "notes.txt": "better\n" }, then: "fails" } } });
    await p.act("build-now", { id, without: ["unsaved-work"] });
    await p.until(id, (r) => r.filesKept !== undefined);

    // What another command of hench's holds while it puts files back or sets a step aside.
    const points = join(p.repo.dir, ".git/ndx/save-points"), lock = join(points, ".lock-main");
    mkdirSync(points, { recursive: true });
    writeFileSync(lock, String(process.pid));
    for (const act of ["files-back", "files-fine"]) {
      expect(no(await p.act(act, { id }))).toMatchObject({ needs: "busy", said: "n-dx is still busy in this folder. Try again in a moment." });
    }
    expect(p.repo.read("notes.txt")).toBe("better\n");
    expect((await p.request(id)).filesKept).toEqual(["notes.txt"]);
    rmSync(lock);
    expect(await p.act("files-back", { id })).toEqual({ ok: true, id });
    expect(p.repo.read("notes.txt")).toBe("mine\n");
  });

  it("refuses to touch the person's files while something is built", async () => {
    const { id, steps } = await p.ask("Gift cards", ["Only"]);
    p.says({ steps: { [steps[0]!]: { then: "waits" } } });
    await p.act("build-now", { id });
    await isRunning(id);
    for (const act of ["files-back", "files-fine"]) expect(no(await p.act(act, { id })).needs).toBe("busy");
  });
});

describe("after the server ended in the middle of a step", () => {
  it("is stopped with its work in the folder, and can be set aside", async () => {
    const { id, steps } = await p.ask("Gift cards", ["Only"]);
    p.says({ steps: { [steps[0]!]: { writes: { "app.txt": "half\n" }, then: "waits" } } });
    await p.act("build-now", { id });
    await isRunning(id);
    const left = { ...buildOf(p.ctx, id)!, server: "an earlier one" };
    putBuild(p.ctx, left);
    process.kill(p.runRecords()[0]!.pid as number, "SIGKILL");
    await vi.waitFor(async () => {
      await takeUpBuilds(p.ctx);
      expect(buildOf(p.ctx, id)?.phase).toBe("stopped");
    }, { timeout: 20_000, interval: 200 });
    expect(await p.request(id)).toMatchObject({ stage: "out", outWas: "building", stillInFolder: true });
    p.forget();
    expect(await p.act("stop-build", { id })).toEqual({ ok: true, id });
    expect(p.repo.read("app.txt")).toBe(lines("app", { 5: "R1", 6: "R2" }));
  });

  it("keeps what it knows outside the project", () => {
    expect(buildsPath(p.ctx.projectDir).startsWith(p.repo.root)).toBe(false);
  });
});
