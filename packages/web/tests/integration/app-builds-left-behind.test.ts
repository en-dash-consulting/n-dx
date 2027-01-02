/**
 * What a build that stopped or went wrong left in the folder, when the next
 * thing is asked for: whose it is said to be, and that there is always a way on.
 * The project is `helpers/build-project.ts`.
 *
 * @see src/server/app/build-left.ts, build-acts.ts and build-stop.ts
 */

import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { lines } from "../../../hench/tests/helpers/request-repo.js";
import { isAsked } from "../../src/server/app/build-acts.js";
import { takeUpBuilds } from "../../src/server/app/build-recover.js";
import { buildOf, putBuild } from "../../src/server/app/build-store.js";
import * as savePoints from "../../src/server/app/save-points.js";
import { dashboardExecutionsFor } from "../../src/server/routes-hench.js";
import { BuildProject } from "../helpers/build-project.js";

// Each test starts servers, builds and git many times over, which takes long while other suites run.
vi.setConfig({ testTimeout: 90_000 });

let p: BuildProject;
beforeEach(async () => { p = await BuildProject.start(); });
afterEach(async () => {
  vi.restoreAllMocks();
  await p.stop();
});

const APP = lines("app", { 5: "R1", 6: "R2" });
const OVER = ["unsaved-work"];
const aside = (id: string) => expect.objectContaining({ label: "Set it aside", act: "stop-build", args: { id } });
const anyway = (id: string) => ({
  label: "Build anyway", act: "build-now", args: { id, without: OVER },
  note: "What it had done stays in the folder, and counts as your own work from then on. "
    + "n-dx keeps a copy of your unsaved files. Files git is set to ignore aren't copied.",
});

/** A request whose build went wrong, with a changed `app.txt` left in the folder. */
async function leftBehind(label: string): Promise<{ id: string; steps: string[] }> {
  const asked = await p.ask(label, ["Only"]);
  p.says({ steps: { [asked.steps[0]!]: { writes: { "app.txt": "half\n" }, then: "fails" } } });
  expect(await p.act("build-now", { id: asked.id, without: OVER })).toMatchObject({ ok: true });
  await p.until(asked.id, (r) => r.stillInFolder === true);
  return asked;
}

describe("what another request's build left", () => {
  it("is said to be that request's, and is set aside from there", async () => {
    const other = await p.ask("Vouchers", ["Only"]), { id } = await leftBehind("Photos on a walk");
    // hench takes it for the person's.
    p.says({ resolve: { refusals: [{ code: "dirty-tree", message: "", files: ["app.txt"] }] } });
    const refused = {
      ok: false, needs: "unsaved-work", said: "What the build of \"Photos on a walk\" had done is still in the folder.", ways: [aside(id)],
    };
    expect(await p.act("build-now", { id: other.id })).toEqual(refused);
    // Also when somebody accepted unsaved files before.
    expect(await p.act("build-now", { id: other.id, without: OVER })).toEqual(refused);
    expect(p.started()).toHaveLength(1);

    expect(await p.act("stop-build", { id })).toEqual({ ok: true, id });
    expect(p.repo.read("app.txt")).toBe(APP);
    p.says({ resolve: { refusals: [] }, steps: { [other.steps[0]!]: { then: "waits" } } });
    expect(await p.act("build-now", { id: other.id })).toEqual({ ok: true, id: other.id });
  });

  it("is nothing anymore once somebody cleaned up", async () => {
    const other = await p.ask("Vouchers", ["Only"]), { id } = await leftBehind("Photos on a walk");
    p.repo.put("app.txt", APP);
    p.says({ steps: { [other.steps[0]!]: { then: "waits" } } });
    expect(await p.act("build-now", { id: other.id })).toEqual({ ok: true, id: other.id });
    expect((await p.request(id)).stillInFolder).toBeUndefined();
  });
});

describe("what can't be set aside anymore", () => {
  it("does not keep the request, or another one, from ever being built", async () => {
    p.repo.put("notes.txt", "mine\n");
    const other = await p.ask("Vouchers", ["Only"]), { id, steps } = await leftBehind("Photos on a walk");
    // The person goes on working on a file of their own, as anybody would.
    p.repo.put("notes.txt", "mine, and more\n");
    expect(await p.act("carry-on", { id })).toMatchObject({ ways: [aside(id)] });
    expect(await p.act("stop-build", { id })).toEqual({
      ok: false,
      said: "The build is stopped. What it had done is still in the folder, because notes.txt can't be told apart from your own work.",
      ways: [expect.objectContaining({ label: "Try again", act: "stop-build" }), anyway(id)],
    });
    expect(await p.act("carry-on", { id })).toMatchObject({ needs: "unsaved-work", ways: [aside(id), anyway(id)] });
    expect(await p.act("build-now", { id: other.id })).toMatchObject({ needs: "unsaved-work", ways: [aside(id), anyway(other.id)] });

    p.says({ steps: { [steps[0]!]: { writes: { "made.txt": "made\n" }, then: "done" } } });
    expect(await p.act("build-now", { id, without: OVER })).toEqual({ ok: true, id });
    await vi.waitFor(() => expect(buildOf(p.ctx, id)).toBeUndefined(), { timeout: 20_000 });
    expect(p.repo.read("made.txt")).toBe("made\n");
    expect(p.repo.read("notes.txt")).toBe("mine, and more\n");
    expect(p.repo.read("app.txt")).toBe("half\n");
  });

  it("asks about the person's own files before it offers that", async () => {
    p.repo.put("notes.txt", "mine\n");
    const { id, steps } = await p.ask("Gift cards", ["Only"]);
    p.says({ steps: { [steps[0]!]: { writes: { "notes.txt": "the build's\n", "app.txt": "half\n" }, then: "fails" } } });
    await p.act("build-now", { id, without: OVER });
    await p.until(id, (r) => r.filesKept !== undefined);
    expect(await p.act("stop-build", { id })).toMatchObject({ ways: [{ act: "files-back" }, { act: "files-fine" }] });
    expect(await p.act("carry-on", { id })).toMatchObject({ ways: [aside(id)] });
    expect(await p.act("files-fine", { id })).toEqual({ ok: true, id });
    expect(await p.act("carry-on", { id })).toMatchObject({ ways: [aside(id), anyway(id)] });
  });
});

describe("what the person had staged, when the build staged over it", () => {
  /** In part, and with nothing of it in the folder: git's list is the only place it is in. */
  async function stagedOver(): Promise<string> {
    const { id, steps } = await p.ask("Gift cards", ["Only"]);
    p.repo.put("app.txt", "staged\n");
    p.repo.put("only/new.txt", "only staged\n");
    p.repo.git("add", "app.txt", "only/new.txt");
    p.repo.put("app.txt", "in the folder\n");
    rmSync(p.repo.at("only"), { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    p.says({ steps: { [steps[0]!]: { writes: { only: "the build's\n" }, stages: ["app.txt", "only"], then: "fails" } } });
    expect(await p.act("build-now", { id, without: OVER })).toEqual({ ok: true, id });
    await p.until(id, (r) => r.filesKept !== undefined);
    return id;
  }
  const staged = () => [p.repo.git("show", ":app.txt"), p.repo.git("show", ":only/new.txt")];

  it("is said, and is staged again when the person says so", async () => {
    const id = await stagedOver();
    expect(await p.request(id)).toMatchObject({
      filesKept: ["app.txt", "only/new.txt"],
      troubleWhy: "What is staged for app.txt and only/new.txt changed while this was being built. n-dx kept a copy of it as it was, on this computer.",
    });
    expect(await p.act("files-back", { id })).toEqual({ ok: true, id });
    expect(staged()).toEqual(["staged\n", "only staged\n"]);
    expect(p.repo.read("app.txt")).toBe("in the folder\n");
    expect((await p.request(id)).filesKept).toBeUndefined();
  });

  it("is staged again with the step set aside, and then there is nothing to say of it", async () => {
    const id = await stagedOver();
    expect(await p.act("stop-build", { id })).toEqual({ ok: true, id });
    expect(staged()).toEqual(["staged\n", "only staged\n"]);
    expect((await p.request(id)).filesKept).toBeUndefined();
  });

  it("is left as it is when the person says that it is fine", async () => {
    const id = await stagedOver();
    expect(await p.act("files-fine", { id })).toEqual({ ok: true, id });
    expect(p.repo.git("show", ":app.txt")).toBe("in the folder\n");
    expect((await p.request(id)).filesKept).toBeUndefined();
    expect(p.copies()).toEqual([]);
  });
});

describe("a file the person had just taken out of git", () => {
  it("gets back what was staged for it, and is never said to be as it was", async () => {
    p.repo.put("settings.json", "{}\n");
    p.repo.commit("settings");
    const { id, steps } = await p.ask("Gift cards", ["Only"]);
    p.repo.git("rm", "-q", "--cached", "settings.json");
    p.repo.put("settings.json", "my settings\n");
    p.repo.put(".gitignore", `${p.repo.read(".gitignore")}settings.json\n`);
    p.repo.put("notes.txt", "mine\n");
    p.says({ steps: { [steps[0]!]: { writes: { "notes.txt": "the build's\n" }, then: "fails" } } });
    expect(await p.act("build-now", { id, without: OVER })).toEqual({ ok: true, id });
    await p.until(id, (r) => r.filesKept !== undefined);
    p.repo.git("add", "-f", "settings.json");

    expect(await p.act("files-back", { id })).toEqual({ ok: true, id });
    expect(p.repo.read("notes.txt")).toBe("mine\n");
    expect(p.repo.git("ls-files", "settings.json")).toBe("");
    expect(p.repo.read("settings.json")).toBe("my settings\n");
    expect((await p.request(id)).troubleWhy).toBe(
      "What you had staged for settings.json is back. n-dx has no copy of the file itself, because git ignores it, so check that it is as you had it.",
    );
  });
});

describe("what the person did in the folder while a step was built", () => {
  const isOn = (): Promise<void> =>
    vi.waitFor(() => expect(p.runRecords().some((r) => r.status === "running")).toBe(true), { timeout: 40_000 });

  it("is named when stopping set it aside with the step", async () => {
    const { id, steps } = await p.ask("Gift cards", ["Only"]);
    p.says({ steps: { [steps[0]!]: { writes: { "wire.txt": "half\n" }, then: "waits" } } });
    await p.act("build-now", { id });
    await isOn();
    p.repo.put("notes.txt", "mine\n");
    expect(await p.act("stop-build", { id })).toEqual({ ok: true, id });
    expect([p.repo.has("wire.txt"), p.repo.has("notes.txt")]).toEqual([false, false]);
    expect(await p.request(id)).toMatchObject({
      outWas: "building", trouble: "This changed as well while it was being built, and was set aside with it: notes.txt.",
    });
  });

  it("is no reason anymore, on the page either, once their files are back as they were", async () => {
    p.repo.put("notes.txt", "mine\n");
    const { id, steps } = await p.ask("Gift cards", ["Only"]);
    p.says({ steps: { [steps[0]!]: { writes: { "wire.txt": "half\n" }, then: "waits" } } });
    await p.act("build-now", { id, without: OVER });
    await isOn();
    p.repo.put("notes.txt", "mine, and more\n");
    expect(await p.act("stop-build", { id })).toMatchObject({ ways: [{ act: "files-back" }, { act: "files-fine" }] });
    expect(await p.act("files-back", { id })).toEqual({ ok: true, id });
    const request = await p.request(id);
    expect(request).toMatchObject({ trouble: "What it had done is still in the folder.", stillInFolder: true });
    expect(request.troubleWhy).toBeUndefined();
    expect(await p.act("stop-build", { id })).toEqual({ ok: true, id });
    expect(p.repo.read("notes.txt")).toBe("mine\n");
  });
});

describe("Stop right after the build was asked for", () => {
  it.each([0, 100, 300])("keeps it from starting, or ends it (%d ms later)", async (ms) => {
    const { id, steps } = await p.ask("Gift cards", ["Only"]);
    p.says({ steps: { [steps[0]!]: { writes: { "wire.txt": "half\n" }, then: "waits" } } });
    const pressed = p.act("build-now", { id });
    await new Promise((resolve) => setTimeout(resolve, ms));
    // It can arrive before the other one when both are sent at once.
    if (ms === 0) await vi.waitFor(() => expect(isAsked(p.ctx, id)).toBe(true));
    expect(await p.act("stop-build", { id })).toEqual({ ok: true, id });
    expect(await pressed).toMatchObject({ ok: true });
    expect((await p.request(id)).stage).not.toBe("building");
    expect(dashboardExecutionsFor(p.ctx.projectDir)).toEqual([]);
    expect(p.repo.has("wire.txt")).toBe(false);
  });
});

describe("a step that was set aside only in part, with files changed since", () => {
  it("is brought back and set aside whole, when somebody presses for it", async () => {
    const { id } = await p.ask("Gift cards");
    vi.spyOn(savePoints, "halfDoneSteps").mockResolvedValue({ ok: true, steps: [{ aside: "a1", before: "b1", request: id }] });
    const back = vi.spyOn(savePoints, "bringBackStep").mockResolvedValue({ ok: true, id: "a1", files: [], kept: [] });
    const set = vi.spyOn(savePoints, "setStepAside")
      .mockResolvedValueOnce({ ok: false, code: "changed-meanwhile", files: ["app.txt"], said: "" })
      .mockResolvedValueOnce({ ok: true, aside: "a2", files: ["app.txt"], unnamed: [] });
    expect(await p.act("stop-build", { id })).toEqual({ ok: true, id });
    expect(back).toHaveBeenCalledExactlyOnceWith(p.ctx.projectDir, "a1");
    expect(set).toHaveBeenCalledTimes(2);
  });
});

describe("a build that went on after its server ended", () => {
  it("went wrong and was not stopped, when it said so itself", async () => {
    const { id, steps } = await p.ask("Gift cards", ["Only"]);
    p.says({ steps: { [steps[0]!]: { writes: { "app.txt": "half\n" }, then: "waits" } } });
    await p.act("build-now", { id });
    await vi.waitFor(() => expect(p.runRecords().some((r) => r.status === "running")).toBe(true), { timeout: 20_000 });
    const { pid, id: run } = p.runRecords()[0] as { pid: number; id: string };
    putBuild(p.ctx, { ...buildOf(p.ctx, id)!, server: "an earlier one" });
    await takeUpBuilds(p.ctx);
    expect(await p.request(id)).toMatchObject({ stage: "building" });

    const path = p.repo.at(`.hench/runs/${run}.json`);
    const record = JSON.parse(readFileSync(path, "utf-8")) as Record<string, unknown>;
    writeFileSync(path, JSON.stringify({ ...record, status: "failed", finishedAt: new Date().toISOString(), error: "The tests failed." }));
    process.kill(pid, "SIGKILL");
    const request = await p.until(id, (r) => r.stillInFolder === true);
    expect(request.stage).toBe("ready");
    expect(request.outWas).toBeUndefined();
    expect(request.troubleWhy).not.toMatch(/n-dx ended/);
  });
});
