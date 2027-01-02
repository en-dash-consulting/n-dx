/**
 * A step that is finished in the plan when n-dx or the computer ends, in the
 * moment before its work is saved in the project. Nothing of it is ever set
 * aside: it is saved as its step's commit, and until that works the request
 * says that it is not.
 *
 * @see src/server/app/build-finished.ts
 */

import { createHash } from "node:crypto";
import { chmodSync, rmSync, utimesSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ActReply } from "../../src/shared/index.js";
import { buildOf, putBuild } from "../../src/server/app/build-store.js";
import { BuildProject } from "../helpers/build-project.js";

// Each test starts servers, builds and git many times over, which takes long while other suites run.
vi.setConfig({ testTimeout: 90_000 });

let p: BuildProject;
beforeEach(async () => { p = await BuildProject.start(); });
afterEach(async () => { await p.stop(); });

const HOOK = ".git/hooks/pre-commit";
const nothingCanBeSaved = (): void => {
  // The test setup turns hooks off for every repository.
  p.repo.git("config", "core.hooksPath", p.repo.at(".git/hooks"));
  p.repo.put(HOOK, "#!/bin/sh\nexit 1\n");
  chmodSync(p.repo.at(HOOK), 0o755);
};
const is = (id: string, phase: string | undefined): Promise<void> =>
  vi.waitFor(() => expect(buildOf(p.ctx, id)?.phase).toBe(phase), { timeout: 60_000, interval: 50 });
const unsaved = (): string[] => p.repo.git("status", "--porcelain", "--", ".", ":!.rex", ":!.gitignore", ":!.hench-commit-msg.txt").split("\n").filter(Boolean);
const inLast = (...args: string[]): string => p.repo.git("show", "-s", ...args, "HEAD").trim();
const filesOfLast = (): string[] => p.repo.git("show", "--name-only", "--format=", "HEAD").trim().split("\n");

/** A request whose only step was finished when everything ended, as the next server finds it. */
async function cutOff(steps = ["Only"], first = (): void => {}): Promise<{ id: string; steps: string[] }> {
  const asked = await p.ask("Gift cards", steps);
  first();
  p.says({ steps: { [asked.steps[0]!]: { waitsFor: "go-on", writes: { "gift.txt": "all\n" }, then: "cut" } } });
  expect(await p.act("build-now", { id: asked.id, without: ["unsaved-work"] })).toEqual({ ok: true, id: asked.id });
  await p.haveStarted(1);
  return asked;
}
async function andTheServerToo(id: string): Promise<void> {
  const { child } = buildOf(p.ctx, id)!;
  putBuild(p.ctx, { ...buildOf(p.ctx, id)!, phase: "stopping" });
  p.goOn("go-on");
  await vi.waitFor(() => { expect(() => process.kill(child!.pid, 0)).toThrow(); }, { timeout: 30_000 });
  putBuild(p.ctx, { ...buildOf(p.ctx, id)!, phase: "running" });
  await p.restart(id);
}

const NOT_SAVED = { trouble: "What was built isn't saved in the project yet.", notSaved: true };

describe("a step that was finished and not saved when n-dx ended", () => {
  it("is saved as its own commit by the next server, without anything of the person's", async () => {
    const { id, steps } = await cutOff(["Only"], () => {
      p.repo.put("notes.txt", "mine\n");
      p.repo.put("other.txt", "staged by me\n");
      p.repo.git("add", "other.txt");
    });
    await andTheServerToo(id);
    await is(id, undefined);
    expect(filesOfLast()).toEqual(["gift.txt"]);
    expect(inLast("--format=%s")).toBe(`feat: ${steps[0]}`);
    expect(inLast("--format=%(trailers:key=N-DX-Item,valueonly)")).toBe(steps[0]);
    expect(unsaved()).toEqual(["M  other.txt", "?? notes.txt"]);
    expect(await p.request(id)).toMatchObject({ stage: "trying" });
    expect((await p.request(id)).trouble).toBeUndefined();
  });

  it("is saved without git deleting what the person has only staged, however long ago", async () => {
    const { id } = await cutOff(["Only"], () => {
      p.repo.put("other.txt", "staged by me\n");
      p.repo.git("add", "other.txt");
      p.repo.put("other.txt", "and edited since\n");
    });
    const object = p.repo.git("rev-parse", ":other.txt").trim(), weeksAgo = new Date(Date.now() - 30 * 86_400_000);
    utimesSync(p.repo.at(`.git/objects/${object.slice(0, 2)}/${object.slice(2)}`), weeksAgo, weeksAgo);
    // Git cleans up when it finds enough loose objects, and it counts those whose id starts with 17.
    for (let i = 0, found = 0; found < 3; i++) {
      const text = `loose ${i}\n`, its = createHash("sha1").update(`blob ${text.length}\0${text}`).digest("hex");
      if (!its.startsWith("17")) continue;
      p.repo.put(".git/loose", text);
      p.repo.git("hash-object", "-w", ".git/loose");
      found++;
    }
    const atOnce = { "maintenance.auto": "true", "maintenance.strategy": "gc", "gc.auto": "1", "gc.autoDetach": "false", "maintenance.autoDetach": "false" };
    for (const [name, value] of Object.entries(atOnce)) p.repo.git("config", name, value);
    await andTheServerToo(id);
    await is(id, undefined);
    expect(filesOfLast()).toEqual(["gift.txt"]);
    expect(p.repo.git("show", ":other.txt")).toBe("staged by me\n");
  });

  it("is saved before the next step starts when only its run ended", async () => {
    const { id, steps } = await cutOff(["First", "Second"]);
    p.says({ steps: { [steps[1]!]: { then: "waits" } } });
    p.goOn("go-on");
    expect(await p.haveStarted(2)).toEqual(steps);
    expect(p.repo.git("log", "-1", "--format=%s", "--", "gift.txt").trim()).toBe(`feat: ${steps[0]}`);
    await is(id, "running");
    expect(buildOf(p.ctx, id)!.before!.files).not.toContain("gift.txt");
    expect(await p.act("stop-build", { id })).toEqual({ ok: true, id });
    expect(p.repo.read("gift.txt")).toBe("all\n");
  });

  it("is never set aside while it can't be saved, and is said, until it is", async () => {
    const other = await p.ask("Vouchers", ["Only"]), { id } = await cutOff();
    nothingCanBeSaved();
    await andTheServerToo(id);
    await is(id, "stopped");
    expect(await p.request(id)).toMatchObject({ stage: "trying", ...NOT_SAVED });

    const refused: ActReply = {
      ok: false, needs: "unsaved-work", said: "What the build of \"Gift cards\" made isn't saved in the project yet, and saving it did not work.",
      ways: [
        { label: "Try again", act: "build-now", args: { id: other.id } },
        { label: "Build anyway", act: "build-now", args: { id: other.id, without: ["unsaved-work"] }, note: expect.stringContaining("stays in the folder") as string },
      ],
    };
    expect(await p.act("build-now", { id: other.id })).toEqual(refused);
    expect(await p.act("carry-on", { id })).toEqual({
      ok: false, needs: "unsaved-work", said: "What the last build of this made isn't saved in the project yet, and saving it did not work.",
      ways: [{ label: "Try again", act: "carry-on", args: { id } }],
    });
    // Whatever asks to set it aside leaves it where it is.
    expect(await p.act("stop-build", { id })).toEqual({ ok: true, id });
    expect(unsaved()).toEqual(["A  gift.txt"]);
    expect(await p.request(id)).toMatchObject({ stage: "trying", ...NOT_SAVED });

    rmSync(p.repo.at(HOOK));
    expect(await p.act("carry-on", { id })).toEqual({ ok: true, id });
    expect(unsaved()).toEqual([]);
    expect(buildOf(p.ctx, id)).toBeUndefined();
    expect((await p.request(id)).trouble).toBeUndefined();
    expect(await p.act("carry-on", { id })).toMatchObject({ ok: false, said: "This is built already." });
  });

  it("is saved by the press of the next one, and what the person did to the file since stays theirs", async () => {
    const other = await p.ask("Vouchers", ["Only"]), { id } = await cutOff();
    nothingCanBeSaved();
    await andTheServerToo(id);
    await is(id, "stopped");
    p.repo.put("gift.txt", "all\nand mine\n");
    rmSync(p.repo.at(HOOK));
    await p.act("build-now", { id: other.id });
    await is(other.id, undefined);
    expect(p.repo.git("show", "HEAD~1:gift.txt")).toBe("all\n");
    expect(unsaved()).toEqual([" M gift.txt"]);
  });

  it("is not said anymore once the person saved it themself", async () => {
    const { id } = await cutOff();
    nothingCanBeSaved();
    await andTheServerToo(id);
    await is(id, "stopped");
    p.repo.git("commit", "-qnm", "by hand");
    const head = p.repo.head();
    expect(await p.act("carry-on", { id })).toEqual({ ok: true, id });
    expect(p.repo.head()).toBe(head);
    expect(buildOf(p.ctx, id)).toBeUndefined();
    expect((await p.request(id)).trouble).toBeUndefined();
  });

  it("is not saved into the middle of a merge, and can be left to the person", async () => {
    const other = await p.ask("Vouchers", ["Only"]), { id } = await cutOff();
    nothingCanBeSaved();
    await andTheServerToo(id);
    await is(id, "stopped");
    rmSync(p.repo.at(HOOK));
    p.repo.put(".git/MERGE_HEAD", p.repo.git("rev-parse", "HEAD"));
    expect(await p.act("carry-on", { id })).toMatchObject({ ok: false, needs: "unsaved-work" });
    rmSync(p.repo.at(".git/MERGE_HEAD"));
    nothingCanBeSaved();
    p.says({ steps: { [other.steps[0]!]: { then: "waits" } } });
    expect(await p.act("build-now", { id: other.id, without: ["unsaved-work"] })).toEqual({ ok: true, id: other.id });
    await is(other.id, "running");
    expect(buildOf(p.ctx, other.id)!.before!.files).toContain("gift.txt");
    expect(await p.act("stop-build", { id: other.id })).toEqual({ ok: true, id: other.id });
    expect(p.repo.read("gift.txt")).toBe("all\n");
  });
});
