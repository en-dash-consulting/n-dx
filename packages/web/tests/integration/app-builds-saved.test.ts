/**
 * A step that had saved something in the project before it was stopped or went
 * wrong. Setting it aside takes out only what is not saved, so the request says
 * what stays, and says so most of all when it was work of the person's own.
 * The project is `helpers/build-project.ts`.
 *
 * @see src/server/app/build-saved.ts
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { lines } from "../../../hench/tests/helpers/request-repo.js";
import { takeUpBuilds } from "../../src/server/app/build-recover.js";
import { buildOf, putBuild } from "../../src/server/app/build-store.js";
import { BuildProject, type StepWork } from "../helpers/build-project.js";

// Each test starts servers, builds and git many times over, which takes long while other suites run.
vi.setConfig({ testTimeout: 90_000 });

let p: BuildProject;
beforeEach(async () => { p = await BuildProject.start(); });
afterEach(async () => {
  vi.restoreAllMocks();
  await p.stop();
});

const MINE = lines("app", { 5: "R1", 6: "R2", 18: "mine" });
const STAYS = "What was saved in the project while this was being built stays there";
const OVER = ["unsaved-work"];
const isOn = (step: string): Promise<void> =>
  vi.waitFor(() => expect(p.runRecords().some((r) => r.taskId === step && r.status === "running")).toBe(true), { timeout: 40_000 });

/** A build with work of the person's in the folder, which its step saves along with its own. */
async function takesMine(then: StepWork["then"]): Promise<{ id: string; step: string }> {
  p.repo.put("app.txt", MINE);
  p.repo.put("mine.txt", "mine\n");
  const { id, steps } = await p.ask("Gift cards", ["Only"]);
  const saves = ["app.txt", "mine.txt", "wire.txt"];
  const work: StepWork = { writes: { "wire.txt": "half\n" }, saves, leaves: { "wire2.txt": "more\n" }, then };
  p.says({ steps: { [steps[0]!]: work } });
  expect(await p.act("build-now", { id, without: OVER })).toEqual({ ok: true, id });
  return { id, step: steps[0]! };
}

describe("a stopped step that had saved something already", () => {
  it("is set aside as far as it goes, and the request names what stays in the project", async () => {
    const { id, steps } = await p.ask("Gift cards");
    p.says({ steps: {
      [steps[0]!]: { writes: { "one.txt": "1\n" }, then: "done" },
      [steps[1]!]: { writes: { "wire.txt": "half\n" }, saves: ["wire.txt"], leaves: { "wire2.txt": "more\n" }, then: "waits" },
    } });
    await p.act("build-now", { id });
    await isOn(steps[1]!);
    expect(await p.act("stop-build", { id })).toEqual({ ok: true, id });
    expect([p.repo.has("one.txt"), p.repo.has("wire.txt"), p.repo.has("wire2.txt")]).toEqual([true, true, false]);

    // Of the finished step nothing is said: that one is meant to stay.
    const request = await p.request(id);
    expect(request).toMatchObject({ stage: "out", outWas: "building", trouble: `${STAYS}: wire.txt.` });
    expect([request.stillInFolder, request.filesKept]).toEqual([undefined, undefined]);
    p.says({ steps: { [steps[1]!]: { then: "waits" } } });
    expect(await p.act("carry-on", { id })).toEqual({ ok: true, id });
  });

  it("is said to have saved the person's own files, and the copy of them is kept until they decide", async () => {
    const { id, step } = await takesMine("waits");
    await isOn(step);
    expect(await p.act("stop-build", { id })).toEqual({ ok: true, id });
    const said = "app.txt and mine.txt, files of your own, were saved in the project while this was being built, "
      + "though you had not saved them yet.";
    expect(await p.request(id)).toMatchObject({
      stage: "out", trouble: `${STAYS}: wire.txt.`, troubleWhy: said, filesKept: ["app.txt", "mine.txt"],
    });
    expect(buildOf(p.ctx, id)!.kept).toHaveLength(1);

    const fine = { label: "They are fine as they are", act: "files-fine", args: { id } };
    expect(await p.act("files-back", { id })).toEqual({
      ok: false,
      said: "app.txt and mine.txt are in the folder as you had them, but they are saved in the project too. n-dx can't undo that here.",
      ways: [fine],
    });
    expect([p.repo.read("app.txt"), p.repo.read("mine.txt")]).toEqual([MINE, "mine\n"]);
    expect(await p.act("files-fine", { id })).toEqual({ ok: true, id });
    const after = await p.request(id);
    expect(after.filesKept).toBeUndefined();
    expect(after.trouble).toBe(`${STAYS}: wire.txt.`);
  });
});

describe("a step that went wrong after it had saved the person's own files", () => {
  it("says so beside what went wrong, and what is left of it can still be set aside", async () => {
    const { id } = await takesMine("fails");
    const request = await p.until(id, (r) => r.filesKept !== undefined);
    expect(request).toMatchObject({
      stage: "ready", trouble: "The build stopped before it finished.",
      troubleWhy: expect.stringMatching(/^app\.txt and mine\.txt, files of your own, were saved/),
      filesKept: ["app.txt", "mine.txt"], stillInFolder: true,
    });
    expect(await p.act("stop-build", { id })).toEqual({ ok: true, id });
    expect(p.repo.has("wire2.txt")).toBe(false);
    expect(p.repo.read("mine.txt")).toBe("mine\n");
    expect(await p.request(id)).toMatchObject({ filesKept: ["app.txt", "mine.txt"] });
  });
});

describe("a build whose server ended, after it had saved something", () => {
  it("says what stays in the project once the rest is set aside", async () => {
    const { id, step } = await takesMine("waits");
    await isOn(step);
    const { pid } = p.runRecords()[0] as { pid: number };
    process.kill(pid, "SIGKILL");
    await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow(), { timeout: 20_000 });
    putBuild(p.ctx, { ...buildOf(p.ctx, id)!, phase: "running", server: "an earlier one" });
    await takeUpBuilds(p.ctx);
    expect(await p.request(id)).toMatchObject({ stillInFolder: true, filesKept: ["app.txt", "mine.txt"] });
    // Saved by the person afterwards, so it is not what the build did.
    p.repo.put("later.txt", "later\n");
    p.repo.commit("later", "later.txt");
    expect(await p.act("stop-build", { id })).toEqual({ ok: true, id });
    expect(await p.request(id)).toMatchObject({ stage: "out", trouble: `${STAYS}: wire.txt.`, filesKept: ["app.txt", "mine.txt"] });
  });
});
