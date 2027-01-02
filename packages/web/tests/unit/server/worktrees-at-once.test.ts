/**
 * Looking at many worktrees leaves the server's thread room for everything else.
 *
 * @see src/server/routes-worktrees.ts
 */
import { describe, it, expect, vi } from "vitest";
import { collectWorktrees } from "../../../src/server/routes-worktrees.js";

const seen = vi.hoisted(() => ({ now: 0, most: 0, asked: [] as string[] }));

vi.mock("@n-dx/llm-client", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getWorktreeRoot: () => "/w/0",
  listWorktrees: async () => Array.from({ length: 30 }, (_, i) => ({ path: `/w/${i}`, branch: `b${i}`, head: "a", detached: false, bare: false, isMain: i === 0 })),
  exec: async (_git: string, _args: string[], { cwd }: { cwd: string }) => {
    seen.asked.push(cwd);
    seen.most = Math.max(seen.most, ++seen.now);
    // The later ones answer first.
    for (let turns = 30 - seen.asked.length; turns >= 0; turns--) await Promise.resolve();
    seen.now--;
    return { launched: true, exitCode: 0, error: null, stdout: cwd === "/w/7" ? " M a.ts\n" : "", stderr: "" };
  },
}));

describe("collectWorktrees", () => {
  it("asks git about each worktree once, a few at a time, and answers in git's order", async () => {
    const entries = await collectWorktrees("/w/0");
    expect(entries.map((e) => e.branch)).toEqual(Array.from({ length: 30 }, (_, i) => `b${i}`));
    expect(entries.filter((e) => e.dirty).map((e) => e.path)).toEqual(["/w/7"]);
    expect([...new Set(seen.asked)]).toHaveLength(30);
    expect(seen.asked).toHaveLength(30);
    expect(seen.most).toBeLessThanOrEqual(4);
  });
});
