/**
 * What Codex's own session files say about its plan.
 *
 * @see src/server/app/codex-week.ts
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readCodexWeek } from "../../../../src/server/app/codex-week.js";
import { ReadFiles } from "../../../../src/server/app/kept.js";

const RESETS = Date.parse("2027-01-06T10:00:00.000Z");
const week = (percent: number, more = {}) => ({ used_percent: percent, window_minutes: 10_080, resets_at: RESETS / 1000, ...more });
const fiveHours = (percent: number) => ({ used_percent: percent, window_minutes: 300, resets_at: Date.parse("2026-12-31T12:00:00Z") / 1000 });
const row = (timestamp: string, limits: unknown) =>
  JSON.stringify({ timestamp, type: "event_msg", payload: { type: "token_count", info: null, rate_limits: limits } });

let sessions: string;
beforeEach(() => {
  sessions = mkdtempSync(join(tmpdir(), "codex-week-"));
});
afterEach(() => rmSync(sessions, { recursive: true, force: true }));

function write(day: string, name: string, lines: string[]): void {
  const dir = join(sessions, day);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `rollout-${name}.jsonl`), lines.join("\n"));
}
const read = (files = new ReadFiles()) => readCodexWeek(sessions, files);

describe("readCodexWeek", () => {
  it("tells the week by its length, whichever of the two it is", async () => {
    write("2026/12/31", "a", [row("2026-12-31T09:00:00.000Z", { primary: week(2), secondary: null })]);
    expect(await read()).toEqual({
      used: 0.02, usedAt: "2026-12-31T09:00:00.000Z", began: "2026-12-30T10:00:00.000Z", resets: "2027-01-06T10:00:00.000Z",
    });
    write("2026/12/31", "b", [row("2026-12-31T09:30:00.000Z", { primary: fiveHours(38), secondary: week(41) })]);
    expect(await read()).toMatchObject({ used: 0.41, window: { left: 0.62, resets: "2026-12-31T12:00:00.000Z" } });
  });

  it("takes the newest row of the newest files, not the last one it meets", async () => {
    write("2026/12/30", "a", [row("2026-12-31T09:45:00.000Z", { primary: week(7) })]);
    write("2026/12/31", "b", [row("2026-12-31T08:00:00.000Z", { primary: week(5) }), row("2026-12-31T09:00:00.000Z", { primary: week(6) })]);
    expect((await read())!.used).toBe(0.07);
  });

  it("finds the figure of a session that goes on for days beside newer ones that ended", async () => {
    const stamp = (day: string, name: string, at: string) => utimesSync(join(sessions, day, `rollout-${name}.jsonl`), new Date(at), new Date(at));
    write("2026/11/28", "long", [row("2026-12-31T09:45:00.000Z", { primary: week(70) })]);
    stamp("2026/11/28", "long", "2026-12-31T09:45:00.000Z");
    for (const name of ["a", "b", "c", "d", "e"]) {
      write("2026/12/31", name, [row("2026-12-31T08:00:00.000Z", { primary: week(5) })]);
      stamp("2026/12/31", name, "2026-12-31T08:00:00.000Z");
    }
    expect((await read())!.used).toBe(0.7);
  });

  it.each([
    ["a full week", { primary: week(100) }, "2027-01-06T10:00:00.000Z"],
    ["a full five hours", { primary: fiveHours(100), secondary: week(60) }, "2026-12-31T12:00:00.000Z"],
    ["a limit that was reached", { primary: week(99), rate_limit_reached_type: "primary" }, "2027-01-06T10:00:00.000Z"],
  ])("says until when there is no room for %s", async (_, limits, until) => {
    write("2026/12/31", "a", [row("2026-12-31T09:00:00.000Z", limits)]);
    expect((await read())!.fullUntil).toBe(until);
  });

  it("parses no other row, not even one that quotes a figure, and logs nothing", async () => {
    const secret = "my secret plan";
    const quoting = JSON.stringify({ timestamp: "2026-12-31T09:59:00.000Z", type: "response_item", payload: { text: `${secret} ${row("2026-12-31T09:58:00.000Z", { primary: week(99) })}` } });
    const said = JSON.stringify({ timestamp: "2026-12-31T09:59:30.000Z", type: "event_msg", payload: { type: "user_message", message: secret } });
    write("2026/12/31", "a", [quoting, row("2026-12-31T09:00:00.000Z", { primary: week(3) }), said, row("2026-12-31T09:59:59.000Z", { primary: week(4) }).slice(0, -9)]);
    const parse = vi.spyOn(JSON, "parse");
    const logged = (["log", "warn", "error"] as const).map((name) => vi.spyOn(console, name));
    const figure = await read();
    const parsed = parse.mock.calls.map(([text]) => text);
    const lines = logged.flatMap((spy) => spy.mock.calls);
    vi.restoreAllMocks();
    expect(figure!.used).toBe(0.03);
    expect(parsed.join("\n")).not.toContain(secret);
    expect(parsed).toHaveLength(2);
    expect(lines).toEqual([]);
  });

  it("reads only the end of a long file", async () => {
    const filler = JSON.stringify({ type: "response_item", payload: "x".repeat(300 * 1024) });
    write("2026/12/31", "a", [row("2026-12-31T09:00:00.000Z", { primary: week(3) }), filler]);
    expect(await read()).toBeNull();
    write("2026/12/31", "a", [filler, row("2026-12-31T09:00:00.000Z", { primary: week(3) })]);
    expect((await read())!.used).toBe(0.03);
  });

  it.each<[string, unknown]>([
    ["no figures", null],
    ["no week", { primary: fiveHours(10), secondary: null }],
    ["a week without its end", { primary: { used_percent: 4, window_minutes: 10_080 } }],
    ["a share that is no number", { primary: week(NaN) }],
  ])("finds nothing in a row with %s", async (_, limits) => {
    write("2026/12/31", "a", [row("2026-12-31T09:00:00.000Z", limits)]);
    expect(await read()).toBeNull();
  });

  it("notices a new session, and finds nothing where Codex was never used", async () => {
    write("2026/12/31", "a", [row("2026-12-31T09:00:00.000Z", { primary: week(3) })]);
    const files = new ReadFiles();
    await read(files);
    expect(files.unchanged()).toBe(true);
    write("2027/01/01", "a", [row("2027-01-01T09:00:00.000Z", { primary: week(9) })]);
    expect(files.unchanged()).toBe(false);
    expect(await readCodexWeek(join(sessions, "none"), new ReadFiles())).toBeNull();
  });
});
