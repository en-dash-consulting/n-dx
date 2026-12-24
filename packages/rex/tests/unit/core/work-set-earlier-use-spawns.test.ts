/**
 * The earlier-use read asks git only when some row names the branch: a
 * selection on a branch no row names spawns nothing for it.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { tmpdir } from "node:os";
import type { V2Tree } from "../../../src/schema/v2-rules.js";

const spawned = vi.hoisted(() => [] as string[][]);
vi.mock("node:child_process", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:child_process")>();
  return {
    ...actual,
    execFileSync: (file: string, args: string[] = [], options?: object) => {
      spawned.push([file, ...args]);
      return actual.execFileSync(file, args, options);
    },
  };
});

const { branchWorkState } = await import("../../../src/core/work-set.js");

const tree = {
  product: [],
  changes: [
    {
      id: "pay",
      title: "pay",
      slug: "pay",
      type: "change",
      status: "pending",
      children: [{ id: "t1", title: "t1", slug: "t1", type: "task", status: "pending", delivery: { branch: "feat/other" } }],
    },
  ],
} as unknown as V2Tree;

beforeEach(() => {
  spawned.length = 0;
});

describe("branchWorkState's earlier-use read", () => {
  it("spawns no git process on a branch that no row names", () => {
    expect(branchWorkState(tree, tmpdir(), "feat/none")).toMatchObject({ branch: "feat/none", ids: [], hasAssignments: false, earlier: [] });
    expect(spawned).toEqual([]);
  });

  it("asks git when a row names the branch", () => {
    branchWorkState(tree, tmpdir(), "feat/other");
    expect(spawned.some(([file]) => file === "git")).toBe(true);
  });
});
