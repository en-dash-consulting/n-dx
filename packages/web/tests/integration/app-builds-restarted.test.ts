/**
 * A build that is only starting when the server is restarted: hench has made its
 * copy of the person's unsaved files, and has not recorded its run yet. That takes
 * minutes when it waits for free memory.
 *
 * @see src/server/app/build-recover.ts
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { writeFileSync } from "node:fs";
import { buildOf } from "../../src/server/app/build-store.js";
import { readKept } from "../../src/server/app/own-files.js";
import { isPidAlive } from "../../src/server/run-staleness.js";
import { BuildProject, type StepWork } from "../helpers/build-project.js";

vi.setConfig({ testTimeout: 90_000 });

let p: BuildProject;
let pid: number | undefined;
beforeEach(async () => { p = await BuildProject.start(); });
afterEach(async () => {
  // Nobody else ends a build whose server is gone.
  if (pid !== undefined && isPidAlive(pid)) process.kill(pid, "SIGKILL");
  pid = undefined;
  await p.stop();
});

/** Build a request over an unsaved file of the person's, and restart the server once hench made its copy. */
async function restartedAtItsCopy(work: StepWork): Promise<string> {
  const { id, steps } = await p.ask("Gift cards", ["Only"]);
  p.repo.put("notes.txt", "mine\n");
  p.says({ steps: { [steps[0]!]: { ...work, waitsFor: "go-on" } } });
  expect(await p.act("build-now", { id, without: ["unsaved-work"] })).toEqual({ ok: true, id });
  await vi.waitFor(() => expect(p.copies()).toHaveLength(1), { timeout: 40_000 });
  pid = buildOf(p.ctx, id)?.child?.pid;
  expect(isPidAlive(pid ?? 0)).toBe(true);
  await p.restart(id);
  return id;
}

describe("a build that has not recorded itself when the server is restarted", () => {
  it("keeps the copy of the person's files, so they can still be put back", async () => {
    const id = await restartedAtItsCopy({ writes: { "notes.txt": "the build's\n" }, then: "fails" });
    expect(p.copies()).toHaveLength(1);
    expect((await p.request(id)).stage).toBe("building");
    // What it is about to write over is not touched under its hands.
    for (const act of ["files-back", "files-fine"]) expect(await p.act(act, { id })).toMatchObject({ ok: false, needs: "busy" });

    p.goOn("go-on");
    expect(await p.until(id, (r) => r.filesKept !== undefined)).toMatchObject({ filesKept: ["notes.txt"] });
    expect(await p.act("files-back", { id })).toEqual({ ok: true, id });
    expect(p.repo.read("notes.txt")).toBe("mine\n");
  });

  it("lets go of the copy once it ended with nothing of theirs changed", async () => {
    const id = await restartedAtItsCopy({ writes: { "wire.txt": "all\n" }, then: "fails" });
    p.goOn("go-on");
    await p.until(id, (r) => r.stage !== "building");
    expect(p.copies()).toEqual([]);
    expect((await p.request(id)).filesKept).toBeUndefined();
  });

  it("is ended by Stop, and says nothing of a copy nobody needs", async () => {
    const id = await restartedAtItsCopy({ writes: { "notes.txt": "the build's\n" }, then: "waits" });
    expect(await p.act("stop-build", { id })).toEqual({ ok: true, id });
    expect(isPidAlive(pid!)).toBe(false);
    p.goOn("go-on");
    expect(p.repo.read("notes.txt")).toBe("mine\n");
    expect(await p.request(id)).toMatchObject({ stage: "out", outWas: "building" });
    expect((await p.request(id)).filesKept).toBeUndefined();
  });
});

describe("a copy whose run has ended while its build goes on with the next one", () => {
  it("is kept until the build is gone", async () => {
    const id = await restartedAtItsCopy({ then: "waits" });
    p.goOn("go-on");
    const run = await vi.waitFor(() => {
      const [first] = p.runRecords();
      if (!first) throw new Error("Not yet");
      return first;
    }, { timeout: 20_000 });
    writeFileSync(p.repo.at(`.hench/runs/${String(run.id)}.json`), JSON.stringify({ ...run, status: "completed" }));
    expect(await readKept(p.ctx.projectDir, [], "2026")).toHaveLength(1);
    expect(p.copies()).toEqual([run.id]);

    expect(await p.act("stop-build", { id })).toEqual({ ok: true, id });
    expect(p.copies()).toEqual([]);
  });
});
