/**
 * What is said to run on this computer, and which copies can go.
 *
 * @see src/server/app/computer.ts
 */
import { describe, it, expect } from "vitest";
import { composeComputer, copyName, MemoryInUse, type ComputerFacts, type CopyFacts } from "../../../../src/server/app/computer.js";
import { groupOf, versionOf } from "../../../../src/server/app/group.js";

const T = "2026-12-31T08:00:00.000Z";
const facts = (more: Partial<ComputerFacts> = {}): ComputerFacts => ({
  self: { name: "shop", port: 54082, startedAt: T, memory: 0.21, registered: true },
  hub: null, servers: [], builds: [], unclear: 0, copies: [], missing: { programs: null, copies: null }, ...more,
});
const compose = (more: Partial<ComputerFacts> = {}) => {
  const { nodes, edges, gaps } = composeComputer(facts(more));
  return { running: nodes.filter((n) => n.kind === "running"), leftover: nodes.filter((n) => n.kind === "leftover"), edges, gaps };
};
const copy = (name: string, more: Partial<CopyFacts> = {}): CopyFacts => ({ name, inUse: false, unsaved: false, ...more });

describe("composeComputer", () => {
  it("sends what runs, what started it, and only the memory that is known", () => {
    const { running, edges, gaps } = compose({
      hub: { port: 3117, startedAt: T },
      servers: [{ pid: 7, port: 5001, name: "blog", of: "project" }, { pid: 8, port: null, name: "feat/x", of: "copy" }],
      builds: [{ id: "r1", title: "Add a page", startedAt: T, quiet: false, mine: true }, { id: "r2", title: null, startedAt: null, quiet: true, mine: false }],
    });
    expect(running).toEqual([
      { id: "running:n-dx", kind: "running", label: "n-dx", note: "Keeps your projects open", state: "fine", count: 1, port: "3117", ports: 1, since: T, order: 0 },
      { id: "running:server", kind: "running", label: "shop", note: "Keeps this project open", state: "fine", count: 1, memory: 0.21, port: "54082", ports: 1, since: T, order: 1 },
      { id: "running:server-7", kind: "running", label: "blog", note: "Keeps this project open", state: "fine", count: 1, port: "5001", ports: 1, order: 2 },
      { id: "running:server-8", kind: "running", label: "feat/x", note: "Keeps another copy of this project open", state: "fine", count: 1, order: 3 },
      { id: "running:build-r1", kind: "running", label: "Build", note: "Building “Add a page”", state: "fine", count: 1, since: T, order: 4 },
      { id: "running:build-r2", kind: "running", label: "Build", note: "Building. It has not reported anything for a while.", state: "worth a look", count: 1, order: 5 },
    ]);
    expect(edges).toEqual([
      { kind: "started-by", from: "running:server", to: "running:n-dx" },
      { kind: "started-by", from: "running:server-7", to: "running:n-dx" },
      { kind: "started-by", from: "running:build-r1", to: "running:server" },
    ]);
    expect(gaps).toEqual([]);
  });

  it("sends only itself when nothing else is recorded", () => {
    const { running, leftover, edges, gaps } = compose({ self: { name: "shop", memory: 0.2, registered: false } });
    expect(running.map((r) => r.id)).toEqual(["running:server"]);
    expect([leftover, edges, gaps]).toEqual([[], [], []]);
  });

  it("sorts the copies by whether they can go, and calls none safe", () => {
    const { leftover } = compose({ copies: [
      copy("a"), copy("b"), copy("c", { unsaved: true }), copy("d", { inUse: true, unsaved: true }), copy("e", { unsaved: null }),
      ...["f", "g", "h", "i", "j"].map((name) => copy(name)),
    ] });
    expect(leftover.map(({ id, label, tier, state, copies, examples }) => ({ id, label, tier, state, copies, examples }))).toEqual([
      { id: "leftover:saved", label: "7 copies of this project with every change saved", tier: "your call", state: "there", copies: 7, examples: ["a", "b", "f", "g", "h", "and 2 more"] },
      { id: "leftover:unsaved", label: "1 copy of this project with changes that are not saved", tier: "left alone", state: "there", copies: 1, examples: ["c"] },
      { id: "leftover:in-use", label: "1 copy of this project in use", tier: "left alone", state: "there", copies: 1, examples: ["d"] },
      { id: "leftover:unknown", label: "1 copy of this project that could not be checked", tier: "left alone", state: "there", copies: 1, examples: ["e"] },
    ]);
    // Nothing here can be acted on.
    for (const row of leftover) expect(row).not.toHaveProperty("does");
  });

  it("says what could not be seen", () => {
    const said = (more: Partial<ComputerFacts>) => compose(more).gaps!.map((g) => [g.about, g.said]);
    expect(said({ missing: { programs: "not yet", copies: "not yet" } })).toEqual([
      ["computer", "What n-dx is running on this computer has not all been read yet."],
      ["computer", "The copies of this project on this computer have not been looked for yet."],
    ]);
    expect(said({ missing: { programs: "failed", copies: "failed" }, unclear: 1 })).toEqual([
      ["computer", "What n-dx is running on this computer could not all be read."],
      ["computer", "The copies of this project on this computer could not be looked for."],
      ["computer", "n-dx could not tell whether one build is still running."],
    ]);
  });

  it("names a copy by its branch, or its folder without the path to it", () => {
    expect([copyName("feat/x", "/Users/ann/shop"), copyName(null, "/Users/ann/shop"), copyName(null, "C:\\work\\shop")]).toEqual(["feat/x", "shop", "shop"]);
  });
});

describe("MemoryInUse", () => {
  it("gives the same version for two readings that differ by less than a step, wherever they are", () => {
    // Around the middle between two steps, where rounding alone would tell them apart.
    let bytes = 104_900_000;
    const memory = new MemoryInUse(() => bytes);
    const version = (now: number) => versionOf([groupOf(composeComputer(facts({ self: { name: "shop", registered: false, memory: memory.gigabytes(now) } })))]);
    const first = version(0);
    bytes = 105_100_000;
    expect(version(30_000)).toBe(first);
    bytes = 114_899_999;
    expect(version(60_000)).toBe(first);
    bytes = 114_900_000;
    expect(version(90_000)).not.toBe(first);
  });

  it("looks at most every 30 seconds", () => {
    let looks = 0;
    const memory = new MemoryInUse(() => ++looks * 100_000_000);
    expect([0, 2_000, 29_999, 30_000].map((now) => memory.gigabytes(now))).toEqual([0.1, 0.1, 0.1, 0.2]);
  });
});
