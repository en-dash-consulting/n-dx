import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { bringBackStep, savePoint, setStepAside } from "../../src/server/app/save-points.js";
import { asSeen, copyRequestRepo, doStep, leaveUnsavedWork, REQUEST, type RequestRepo } from "../../../hench/tests/helpers/request-repo.js";

/** The app's way to hench's save points, with the real CLI and a real repository. The numbers are the task's. */

let r: RequestRepo;
let cleanup: string[];

beforeEach(() => {
  r = copyRequestRepo();
  cleanup = [r.root];
});
afterEach(() => { for (const dir of cleanup) rmSync(dir, { recursive: true, force: true }); });

describe("30. with hench", () => {
  it("saves, sets aside and brings back", async () => {
    leaveUnsavedWork(r);
    const before = r.snapshot();
    const saved = await savePoint(r.dir, REQUEST);
    expect(saved).toEqual({
      ok: true, id: expect.any(String), request: REQUEST, head: r.head(), files: ["keep.txt", "notes.txt", "other.txt"], notHeld: [],
    });
    if (!saved.ok) return;
    doStep(r);
    const stopped = r.snapshot();

    const aside = await setStepAside(r.dir, saved.id);

    const files = ["app.txt", "made/new.txt", "run.sh"];
    expect(aside).toEqual({ ok: true, aside: expect.any(String), files, unnamed: files });
    expect(asSeen(r.snapshot())).toEqual(asSeen(before));
    if (!aside.ok) return;
    expect(await bringBackStep(r.dir, aside.aside!)).toEqual({ ok: true, id: aside.aside, files, kept: [] });
    expect(asSeen(r.snapshot())).toEqual(asSeen(stopped));
    expect(await setStepAside(r.dir, saved.id)).toMatchObject({ ok: true, files });
  });

  it("hands on why it was not done, as hench says it", async () => {
    r.put("app.txt", "the person's\n");
    const saved = await savePoint(r.dir, REQUEST);
    if (!saved.ok) throw new Error(saved.said);
    r.put("app.txt", "the step's\n");
    expect(await setStepAside(r.dir, saved.id)).toEqual({
      ok: false, code: "files-differ", files: ["app.txt"], said: expect.stringMatching(/^These files were yours .* nothing was changed\.$/),
    });
    expect(await setStepAside(r.dir, saved.id, "no-such-run")).toMatchObject({ ok: false, code: "not-found" });
    expect(await bringBackStep(r.dir, saved.id)).toMatchObject({ ok: false, code: "not-found", files: [] });
    r.put(`.hench/locks/${process.pid}.lock`, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }));
    expect(await savePoint(r.dir, REQUEST)).toMatchObject({ ok: false, code: "build-running", said: expect.stringContaining("A build is running") });
    expect(r.read("app.txt")).toBe("the step's\n");
  });
});

describe("31. without an answer of hench's", () => {
  /** A stand-in for hench that runs `script`. */
  const hench = (script: string) => {
    const dir = mkdtempSync(join(tmpdir(), "not-hench-"));
    cleanup.push(dir);
    const file = join(dir, "hench.mjs");
    writeFileSync(file, script);
    chmodSync(file, 0o755);
    return { bin: process.execPath, args: [file] };
  };
  const whole = JSON.stringify({ ok: true, id: "a", request: "R", head: null, files: [], notHeld: [] });

  it.each([
    ["can't be started", { bin: join(tmpdir(), "no-such-hench"), args: [] }],
    ["ends with an error", () => hench("console.error('It broke'); process.exit(3)")],
    ["says it is done and ends with an error", () => hench(`console.log(${JSON.stringify(whole)}); process.exit(1)`)],
    ["prints nothing", () => hench("")],
    ["prints something else", () => hench("console.log('Save point made!')")],
    ["prints half an answer", () => hench(`console.log(${JSON.stringify(whole.slice(0, -4))})`)],
    ["prints another answer", () => hench("console.log(JSON.stringify({ ok: true, savePoints: [] }))")],
    ["refuses without a reason", () => hench("console.log(JSON.stringify({ ok: false })); process.exit(1)")],
  ])("is a refusal when it %s", async (_, cli) => {
    const answer = await savePoint(r.dir, REQUEST, typeof cli === "function" ? cli() : cli);
    expect(answer).toEqual({ ok: false, code: "no-answer", said: expect.stringMatching(/^n-dx .*\.$/s), files: [] });
  });

  it("does not take one act's answer for another's", async () => {
    const cli = hench(`console.log(${JSON.stringify(whole)})`);
    expect(await setStepAside(r.dir, "a", undefined, cli)).toMatchObject({ ok: false, code: "no-answer" });
    expect(await bringBackStep(r.dir, "b", cli)).toMatchObject({ ok: false, code: "no-answer" });
  });
});
