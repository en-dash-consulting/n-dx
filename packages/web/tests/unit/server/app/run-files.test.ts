/**
 * A read that failed is never kept as the answer: it is tried again at the
 * next poll, and said to be missing until it works.
 *
 * @see src/server/app/run-files.ts
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { appendFileSync, chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RunFiles } from "../../../../src/server/app/run-files.js";
import { readEventsAfter } from "../../../../src/server/run-tail.js";

// Failing once is what a busy disk does, and works for every user, root included.
vi.mock("node:fs/promises", async (original) => {
  const real = await original<typeof import("node:fs/promises")>();
  return { ...real, readFile: vi.fn(real.readFile) };
});
vi.mock("../../../../src/server/run-tail.js", async (original) => {
  const real = await original<typeof import("../../../../src/server/run-tail.js")>();
  return { ...real, readEventsAfter: vi.fn(real.readEventsAfter) };
});
const failed = (code: string) => Object.assign(new Error(`${code}: could not read`), { code });

let dir: string;
let runsDir: string;
let files: RunFiles;

beforeEach(() => {
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), "run-files-")));
  runsDir = join(dir, ".hench", "runs");
  mkdirSync(runsDir, { recursive: true });
  files = new RunFiles();
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const write = (id: string, record: Record<string, unknown> = {}): void => writeFileSync(join(runsDir, `${id}.json`),
  JSON.stringify({ id, taskId: `task-${id}`, status: "completed", startedAt: "2026-12-30T09:00:00.000Z", ...record }));
const writeEvent = (id: string, kind: string): void =>
  appendFileSync(join(runsDir, `${id}.events.jsonl`), `${JSON.stringify({ kind, summary: "", at: "2026-12-30T09:00:01.000Z" })}\n`);
const read = async () => {
  const { runs, ...rest } = await files.read(runsDir, dir);
  return { ...rest, runs: Object.fromEntries(runs.map((r) => [r.id, r.status])), lines: runs.map((r) => r.log.lines.length) };
};

describe("a run record that could not be read", () => {
  it("is read again at the next poll, though the file did not change", async () => {
    write("a");
    write("b");
    vi.mocked(readFile).mockRejectedValueOnce(failed("EMFILE"));
    const first = await read();
    expect([first.broken, Object.keys(first.runs)]).toEqual([1, ["b"]]);
    const next = await read();
    expect([next.broken, Object.keys(next.runs).sort()]).toEqual([0, ["a", "b"]]);
  });

  it("is said to be missing while an older reading of it is shown, and then ends as it was recorded", async () => {
    write("a", { status: "running" });
    await read();
    write("a", { status: "completed", finishedAt: "2026-12-30T09:05:00.000Z" });
    vi.mocked(readFile).mockRejectedValueOnce(failed("EIO"));
    expect(await read()).toMatchObject({ broken: 1, runs: { a: "running" } });
    expect(await read()).toMatchObject({ broken: 0, runs: { a: "completed" } });
  });

  it("changes nothing at a poll that fails again", async () => {
    write("a");
    vi.mocked(readFile).mockRejectedValueOnce(failed("EACCES")).mockRejectedValueOnce(failed("EACCES"));
    const { id } = await read();
    expect(await read()).toMatchObject({ broken: 1, id });
  });
});

describe("a run record that was damaged after it was read", () => {
  it.each([["cut off", '{"id":"a"'], ["no record of a run", '{"id":"a"}']])("keeps what was read and says so until it is whole again: %s", async (_, text) => {
    write("a");
    await read();
    writeFileSync(join(runsDir, "a.json"), text);
    const damaged = await read();
    expect(damaged).toMatchObject({ broken: 1, runs: { a: "completed" } });
    expect(await read()).toEqual(damaged);
    write("a", { status: "failed" });
    expect(await read()).toMatchObject({ broken: 0, runs: { a: "failed" } });
  });

  it.each([200_000, 6, 2.5, -1, "3", null])("counts as unread when it says %j reviewers, and shows the rest", async (reviews) => {
    write("a", { quickReview: { reviews, findings: [] } });
    expect(await read()).toMatchObject({ broken: 1, runs: { a: "completed" } });
    expect((await files.read(runsDir, dir)).runs[0]).not.toHaveProperty("quick");
  });

  it.each([0, 5])("is whole with %j reviewers", async (reviews) => {
    write("a", { quickReview: { reviews, findings: [] } });
    expect(await read()).toMatchObject({ broken: 0 });
    expect((await files.read(runsDir, dir)).runs[0]!.quick!.reviewers).toBe(reviews);
  });
});

describe("a build whose log could not be opened", () => {
  it("is sent without its log, beside every other build, and has it at the next poll", async () => {
    for (const id of ["a", "b"]) {
      write(id);
      writeEvent(id, "brief_loaded");
    }
    vi.mocked(readEventsAfter).mockImplementationOnce(() => { throw failed("EACCES"); });
    const first = await read();
    expect(first).toMatchObject({ broken: 0, silent: 1, runs: { a: "completed", b: "completed" } });
    expect(first.lines.sort()).toEqual([0, 1]);
    expect(await read()).toMatchObject({ silent: 0, lines: [1, 1] });
  });

  it("keeps the log that was read before while it cannot be read again", async () => {
    write("a", { status: "running" });
    writeEvent("a", "brief_loaded");
    await read();
    writeEvent("a", "tests_run");
    vi.mocked(readEventsAfter).mockImplementationOnce(() => { throw failed("EIO"); });
    expect(await read()).toMatchObject({ silent: 1, lines: [1] });
    expect(await read()).toMatchObject({ silent: 0, lines: [2] });
  });

  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)("does not stop the others when its folder is closed", async () => {
    const closed = join(dir, "closed");
    mkdirSync(closed);
    write("a", { eventsPath: join(closed, "in", "a.events.jsonl") });
    write("b");
    chmodSync(closed, 0);
    try {
      expect(await read()).toMatchObject({ silent: 1, runs: { a: "completed", b: "completed" } });
    } finally {
      chmodSync(closed, 0o755);
    }
  });
});
