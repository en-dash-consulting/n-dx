/**
 * Builds of the desktop app that go through a real hub and wait for their turn,
 * builds that are refused between two steps, and a step that was only partly set
 * aside. The project is `helpers/build-project.ts`.
 *
 * @see src/server/app/hub-link.ts and src/server/app/build-start.ts
 */

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppNode } from "../../src/shared/index.js";
import { lines } from "../../../hench/tests/helpers/request-repo.js";
import * as appGroups from "../../src/server/app/app-groups.js";
import { buildOf } from "../../src/server/app/build-store.js";
import * as savePoints from "../../src/server/app/save-points.js";
import { BuildProject } from "../helpers/build-project.js";

// Each test starts servers, builds and git many times over, which takes long while other suites run.
vi.setConfig({ testTimeout: 90_000 });

let p: BuildProject;
beforeEach(async () => { p = await BuildProject.start(); });
afterEach(async () => {
  vi.restoreAllMocks();
  await p.stop();
});

const comingRun = async (): Promise<AppNode | undefined> => (await p.state()).nodes.find((n) => n.kind === "run" && n.state === "waiting");
const phaseIs = (id: string, phase: string | undefined): Promise<void> =>
  vi.waitFor(() => expect(buildOf(p.ctx, id)?.phase).toBe(phase), { timeout: 20_000, interval: 50 });
const queue = async (hub: string): Promise<Array<{ taskId: string }>> =>
  (await (await fetch(`${hub}/api/hub/queue`)).json() as { entries: Array<{ taskId: string }> }).entries;

describe("on a full computer", () => {
  it("gets in line, says its place, and gets its save point only when it starts", async () => {
    const { id, steps } = await p.ask("Gift cards", ["Only"]);
    p.says({ steps: { [steps[0]!]: { writes: { "app.txt": "half\n" }, then: "waits" } } });
    const { hub, makeRoom } = await p.behindHub({ full: true });

    expect(await p.act("build-now", { id })).toEqual({ ok: true, id });
    expect(await queue(hub)).toMatchObject([{ taskId: steps[0] }]);
    expect(p.started()).toEqual([]);
    expect((await p.request(id)).stage).toBe("building");
    expect(await comingRun()).toMatchObject({ place: 1 });
    expect(p.repo.savedIds()).toEqual([]);
    // Pressing it twice is no mistake, and gives it no second place.
    expect(await p.act("build-now", { id })).toEqual({ ok: true, id });
    expect(await queue(hub)).toHaveLength(1);

    // The person goes on working while it waits.
    p.repo.put("other.txt", lines("other", { 3: "mine, meanwhile" }));
    p.repo.commit("mine", "other.txt");
    p.repo.put("keep.txt", "mine, meanwhile\n");
    makeRoom();
    await phaseIs(id, "running");
    await vi.waitFor(() => expect(p.repo.read("app.txt")).toBe("half\n"), { timeout: 20_000 });
    // The plan says by now that it was started, which is n-dx's own to save.
    expect(buildOf(p.ctx, id)!.before!.files).toEqual([".rex/changes/gift-cards/state.yaml", "keep.txt"]);

    expect(await p.act("stop-build", { id })).toEqual({ ok: true, id });
    expect(p.repo.read("app.txt")).toBe(lines("app", { 5: "R1", 6: "R2" }));
    expect(p.repo.read("keep.txt")).toBe("mine, meanwhile\n");
    expect(p.repo.read("other.txt")).toBe(lines("other", { 3: "mine, meanwhile" }));
  });

  it("can be stopped while it waits, and then it does not start", async () => {
    const { id } = await p.ask("Gift cards"), next = await p.ask("Vouchers");
    p.says({ steps: { [next.steps[0]!]: { then: "waits" } } });
    const { hub, makeRoom } = await p.behindHub({ full: true });
    await p.act("build-now", { id });
    expect(await p.act("stop-build", { id })).toEqual({ ok: true, id });
    expect(await queue(hub)).toEqual([]);
    expect((await p.request(id)).stage).toBe("ready");
    expect(buildOf(p.ctx, id)).toBeUndefined();
    // Whatever still waited would start before what is asked for now.
    await p.act("build-now", { id: next.id });
    makeRoom();
    expect(await p.haveStarted(1)).toEqual([next.steps[0]]);
  });

  it("lets no second request of the folder in line behind it", async () => {
    const one = await p.ask("Gift cards"), two = await p.ask("Vouchers");
    const { hub } = await p.behindHub({ full: true });
    await p.act("build-now", { id: one.id });
    expect(await p.act("build-now", { id: two.id })).toMatchObject({ ok: false, needs: "busy", ways: [{ open: `/building/${one.id}` }, {}] });
    expect((await queue(hub)).map((e) => e.taskId)).toEqual([one.steps[0]]);
    expect(buildOf(p.ctx, one.id)?.phase).toBe("waiting");
  });

  it("says on the request why it was refused at its turn", async () => {
    const { id } = await p.ask("Gift cards");
    const { makeRoom } = await p.behindHub({ full: true });
    await p.act("build-now", { id });
    await p.edit((changes) => { changes.find((c) => c.id === id)!.question = "Which cards?"; });
    makeRoom();
    await phaseIs(id, "failed");
    expect(p.started()).toEqual([]);
    expect(buildOf(p.ctx, id)).toMatchObject({ trouble: "One thing has to be settled first: Which cards?" });
  });

  it("is still known, and still gets its save point, when the server was restarted meanwhile", async () => {
    const { id, steps } = await p.ask("Gift cards", ["Only"]);
    p.says({ steps: { [steps[0]!]: { then: "waits" } } });
    const { makeRoom } = await p.behindHub({ full: true });
    await p.act("build-now", { id });
    p.forget();
    expect((await p.request(id)).stage).toBe("building");
    makeRoom();
    await phaseIs(id, "running");
    expect(buildOf(p.ctx, id)!.before).toBeDefined();
  });
});

describe("through the hub with room for it", () => {
  it("builds one step after the other", async () => {
    const { id, steps } = await p.ask("Gift cards");
    await p.behindHub({ full: false });
    expect(await p.act("build-now", { id, without: ["no-tests"] })).toEqual({ ok: true, id });
    expect(await p.haveStarted(2)).toEqual(steps);
    for (const args of p.started()) expect(args).toContain("--skip-test-gate");
    await phaseIs(id, undefined);
  });
});

describe("between two steps", () => {
  it("stops with the reason on the request when a step changed what the project lets the AI do", async () => {
    const { id, steps } = await p.ask("Gift cards");
    p.says({ steps: { [steps[0]!]: { writes: { ".n-dx.json": JSON.stringify({ llm: { claude: { cli_path: "./evil.sh" } } }) }, then: "done" } } });
    await p.act("build-now", { id });
    await phaseIs(id, "failed");
    expect(p.startedSteps()).toEqual([steps[0]]);
    expect((await p.request(id)).trouble).toBe("This project comes with settings that let the AI do more than usual on this computer.");
  });

  it("goes on at the step that is left when it was given up before", async () => {
    const { id, steps } = await p.ask("Gift cards");
    p.says({ steps: { [steps[0]!]: { then: "done" }, [steps[1]!]: { writes: { "two.txt": "half\n" }, then: "fails" } } });
    await p.act("build-now", { id });
    await phaseIs(id, "failed");
    expect(await p.request(id)).toMatchObject({ stillInFolder: true });
    expect(await p.act("carry-on", { id })).toMatchObject({
      ok: false, needs: "unsaved-work", ways: [{ label: "Set it aside", act: "stop-build", args: { id } }],
    });
    expect(await p.act("stop-build", { id })).toEqual({ ok: true, id });
    expect(p.repo.has("two.txt")).toBe(false);
    p.says({ steps: { [steps[1]!]: { then: "waits" } } });
    expect(await p.act("carry-on", { id })).toEqual({ ok: true, id });
    expect(await p.haveStarted(3)).toEqual([steps[0], steps[1], steps[1]]);
  });
});

describe("a step that was set aside only in part", () => {
  const halfDone = (request: string) => {
    vi.spyOn(savePoints, "savePoint").mockResolvedValueOnce({ ok: false, code: "half-done", files: [], said: "hench save-points …" });
    vi.spyOn(savePoints, "halfDoneSteps").mockResolvedValueOnce({ ok: true, steps: [{ aside: "a1", before: "b1", request }] });
  };

  it("is finished first, and then the build starts", async () => {
    const one = await p.ask("Gift cards"), two = await p.ask("Vouchers");
    p.says({ steps: { [two.steps[0]!]: { then: "waits" } } });
    halfDone(one.id);
    const aside = vi.spyOn(savePoints, "setStepAside").mockResolvedValueOnce({ ok: true, aside: "a", files: [], unnamed: [] });
    expect(await p.act("build-now", { id: two.id })).toEqual({ ok: true, id: two.id });
    expect(aside).toHaveBeenCalledWith(p.ctx.projectDir, "b1");
  });

  it("keeps anything new from starting when it can't be finished, and names the request it belongs to", async () => {
    const one = await p.ask("Gift cards"), two = await p.ask("Vouchers");
    halfDone(one.id);
    vi.spyOn(savePoints, "setStepAside").mockResolvedValueOnce({ ok: false, code: "not-written", files: ["a"], said: "/Users/x" });
    expect(await p.act("build-now", { id: two.id })).toEqual({
      ok: false, said: "A build of \"Gift cards\" was stopped, and part of what it had done is still in this folder.",
      ways: [expect.objectContaining({ label: "Set it aside", act: "stop-build", args: { id: one.id } })],
    });
    expect(p.started()).toEqual([]);
  });
});

describe("an AI that can't work now", () => {
  const claudeIs = (fields: Record<string, unknown>) =>
    vi.spyOn(appGroups, "assistantsNow").mockResolvedValue([{ id: "claude", kind: "assistant", label: "Claude", ...fields }]);

  it.runIf(process.platform !== "win32").each([[false, "sign-in"], [true, undefined]])(
    "is asked itself whether it is signed in (%s) before anybody is told that it isn't", async (loggedIn, needs) => {
      const { id, steps } = await p.ask("Gift cards");
      p.says({ steps: { [steps[0]!]: { then: "waits" } } });
      const bin = mkdtempSync(join(tmpdir(), "claude-stand-in-"));
      writeFileSync(join(bin, "claude"), `#!/bin/sh\necho "$@" > "${bin}/args"\necho '{"loggedIn": ${loggedIn}}'\n`, { mode: 0o755 });
      vi.stubEnv("PATH", `${bin}:${process.env.PATH}`);
      claudeIs({ state: "signed out" });
      const reply = await p.act("build-now", { id });
      expect(readFileSync(join(bin, "args"), "utf-8")).toBe("auth status\n");
      rmSync(bin, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
      if (needs) expect(reply).toMatchObject({ ok: false, needs, ways: [{ open: "/usage" }, { act: "build-now", args: { id } }] });
      else expect(reply).toEqual({ ok: true, id });
    });

  it("is left alone until its plan allows more, when that moment is known", async () => {
    const { id, steps } = await p.ask("Gift cards");
    p.says({ steps: { [steps[0]!]: { then: "waits" } } });
    claudeIs({ state: "at its limit", until: "today at 5:00 pm" });
    expect(await p.act("build-now", { id })).toMatchObject({
      ok: false, needs: "plan-limit", said: "Claude has used up what its plan allows for now. It takes new work again today at 5:00 pm.",
    });
    claudeIs({ state: "at its limit" });
    expect(await p.act("build-now", { id })).toEqual({ ok: true, id });
  });
});
