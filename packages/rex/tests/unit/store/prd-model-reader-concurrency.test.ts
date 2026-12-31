/**
 * The v2 reader reads a folder's entries concurrently. These tests hold it to
 * what the one-at-a-time reader gave: the same tree, warnings and caller
 * collections in the same order however the reads finish, a fixed cap on files
 * open at once, each `index.md` read once, and real read errors still thrown.
 *
 * `node:fs/promises` is wrapped so every `readdir` lists in descending name
 * order (sequential order is listing order, so the expectations below are
 * written in it) and, per load, each call yields a seeded random number of
 * turns before it runs, so reads finish in a different order every run.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { PRD_READ_CONCURRENCY, assertV2TreeWritable, loadPrdModel, prdLayout, type FolderStateKeys, type PrdModel } from "../../../src/store/prd-model-reader.js";
import type { ItemState } from "../../../src/schema/v2.js";
import { copyV2Fixture, editText } from "../../helpers/v2-fixture.js";

const fsControl = vi.hoisted(() => ({
  /** Set during a load: yields before each call, from a seeded generator. */
  random: undefined as (() => number) | undefined,
  inFlight: 0,
  maxInFlight: 0,
  reads: new Map<string, number>(),
  /** A path whose readFile fails with EACCES. */
  deny: undefined as string | undefined,
}));

vi.mock("node:fs/promises", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:fs/promises")>();
  const name = (entry: unknown): string => (typeof entry === "string" ? entry : (entry as { name: string }).name);

  async function tracked<T>(op: () => Promise<T>): Promise<T> {
    const random = fsControl.random;
    if (!random) return op();
    fsControl.inFlight++;
    fsControl.maxInFlight = Math.max(fsControl.maxInFlight, fsControl.inFlight);
    try {
      for (let turns = Math.floor(random() * 4); turns > 0; turns--) await new Promise((r) => setImmediate(r));
      return await op();
    } finally {
      fsControl.inFlight--;
    }
  }

  const readFile = ((path: string, ...rest: unknown[]) =>
    tracked(async () => {
      fsControl.reads.set(String(path), (fsControl.reads.get(String(path)) ?? 0) + 1);
      if (fsControl.deny === String(path)) throw Object.assign(new Error(`EACCES: permission denied, open '${path}'`), { code: "EACCES" });
      return (real.readFile as (...args: unknown[]) => Promise<unknown>)(path, ...rest);
    })) as typeof real.readFile;

  const readdir = ((path: string, ...rest: unknown[]) =>
    tracked(async () => {
      const entries = (await (real.readdir as (...args: unknown[]) => Promise<unknown[]>)(path, ...rest)) as unknown[];
      return entries.sort((a, b) => (name(a) < name(b) ? 1 : name(a) > name(b) ? -1 : 0));
    })) as typeof real.readdir;

  return { ...real, default: { ...real, readFile, readdir }, readFile, readdir };
});

const quiet = { env: {}, warn: () => {} };
const AREA = "a0000000-0000-4000-8000-000000000001";
const CAPABILITY = "a0000000-0000-4000-8000-000000000002";
const CHANGE = "c0000000-0000-4000-8000-000000000001";
const TASK = "c0000000-0000-4000-8000-000000000002";

/** More leaves than files may be open at once, every tenth (ending in 3) invalid. */
const LEAVES = Array.from({ length: PRD_READ_CONCURRENCY * 3 }, (_, i) => ({
  name: `leaf-${String(i).padStart(3, "0")}`,
  valid: i % 10 !== 3,
}));
const LEAF_ID = (name: string): string => `big-${name}`;

let tmp: string;
let rexDir: string;
beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), "rex-model-reader-concurrency-"));
  rexDir = await buildTree(join(tmp, ".rex"));
  Object.assign(fsControl, { random: undefined, inFlight: 0, maxInFlight: 0, deny: undefined });
  fsControl.reads.clear();
});
afterEach(async () => {
  fsControl.random = undefined;
  await rm(tmp, { recursive: true, force: true });
});

async function node(path: string, fields: Record<string, string | undefined>): Promise<void> {
  await mkdir(join(path, ".."), { recursive: true });
  const lines = Object.entries(fields)
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => `${key}: ${JSON.stringify(value)}`);
  await writeFile(path, ["---", ...lines, `title: "Node"`, "---", ""].join("\n"));
}

function stateYaml(rows: Array<[string, string]>, extra = ""): string {
  return ['schema: "rex/v2"', extra, "items:", ...rows.flatMap(([id, row]) => [`  ${JSON.stringify(id)}:`, `    ${row}`]), ""]
    .filter((line) => line !== "")
    .join("\n") + "\n";
}

/**
 * The v2 fixture plus, under `changes/`: a folder with no index.md, an invalid
 * change with a valid and an invalid child, an Inbox change, a change with more
 * leaves than the open-file cap, a nested task folder, extra state keys and
 * orphan rows at every level.
 */
async function buildTree(dir: string): Promise<string> {
  await copyV2Fixture(dir, "lf");
  const changes = join(dir, "changes");
  await writeFile(join(changes, "state.yaml"), stateYaml([["root-gone", 'status: "completed"']], 'owner: "changes"'));

  await node(join(changes, "zz-no-index/hidden.md"), { id: "hidden", type: "task", slug: "hidden" });

  await node(join(changes, "mm-bad/index.md"), { id: "mm-bad", slug: "mm-bad" });
  await node(join(changes, "mm-bad/child-ok.md"), { id: "mm-ok", type: "task", slug: "child-ok" });
  await node(join(changes, "mm-bad/child-bad.md"), { id: "mm-bad-child", slug: "child-bad" });
  await writeFile(join(changes, "mm-bad/state.yaml"), stateYaml([["mm-ok", 'status: "completed"']]));

  await node(join(changes, "inbox/in-a/index.md"), { id: "in-a", type: "change", slug: "in-a" });
  await writeFile(join(changes, "inbox/in-a/state.yaml"), stateYaml([["in-a", "needsPlacement: true"]]));
  await writeFile(join(changes, "inbox/state.yaml"), stateYaml([["inbox-gone", 'status: "completed"']]));

  await node(join(changes, "big/index.md"), { id: "big", type: "change", slug: "big" });
  for (const leaf of LEAVES) {
    await node(join(changes, "big", `${leaf.name}.md`), { id: LEAF_ID(leaf.name), type: leaf.valid ? "task" : undefined, slug: leaf.name });
  }
  const leafRows = LEAVES.filter((l) => l.valid).map((l): [string, string] => [LEAF_ID(l.name), 'status: "completed"']);
  await writeFile(
    join(changes, "big/state.yaml"),
    stateYaml([...leafRows, ["big", 'status: "in_progress"'], ["big-gone", 'status: "completed"']], 'owner: "big"'),
  );

  await editText(join(changes, "add-apple-pay/state.yaml"), (text) => `${text.trimEnd()}\n  "aap-gone":\n    status: "completed"\n`);
  await node(join(changes, "add-apple-pay/sub/index.md"), { id: "sub", type: "task", slug: "sub" });
  await node(join(changes, "add-apple-pay/sub/deep.md"), { id: "deep", type: "subtask", slug: "deep" });
  await writeFile(
    join(changes, "add-apple-pay/sub/state.yaml"),
    stateYaml([["deep", 'status: "completed"'], ["sub", 'status: "in_progress"']], 'owner: "sub"'),
  );
  return dir;
}

interface Load {
  model: PrdModel;
  stateRows: Map<string, ItemState>;
  folders: Map<string, string>;
  folderState: FolderStateKeys;
}

/** Run `op` with reads tracked and finishing in an order drawn from `seed`. */
async function withSeed<T>(seed: number, op: () => Promise<T>): Promise<T> {
  let s = seed >>> 0;
  fsControl.random = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  try {
    return await op();
  } finally {
    fsControl.random = undefined;
  }
}

async function loadAll(): Promise<Load> {
  const stateRows = new Map<string, ItemState>();
  const folders = new Map<string, string>();
  const folderState: FolderStateKeys = { layers: {}, nodes: new Map() };
  const model = await loadPrdModel(rexDir, { ...quiet, stateRows, folders, folderState });
  return { model, stateRows, folders, folderState };
}

/** Load with reads finishing in an order drawn from `seed`. */
const load = (seed: number): Promise<Load> => withSeed(seed, loadAll);

/** Start `op` twice as many times as reads may be in flight, all at once. */
const overlap = <T>(op: () => Promise<T>): Promise<PromiseSettledResult<T>[]> =>
  withSeed(11, () => Promise.allSettled(Array.from({ length: PRD_READ_CONCURRENCY * 2 }, op)));

const SEEDS = [1, 2, 3, 42, 1234];
const invalid = (path: string) => ({ path, message: expect.stringContaining("Invalid node intent"), skipped: true });
const orphan = (path: string, id: string) => ({ path, message: `State row "${id}" matches no node in this folder` });

describe("concurrent v2 reads", () => {
  it.each(SEEDS)("give the sequential reader's tree, warnings and collections, in its order (seed %i)", async (seed) => {
    const { model, stateRows, folders, folderState } = await load(seed);
    const changes = join(rexDir, "changes");
    const big = join(changes, "big");
    const bigInvalid = LEAVES.filter((l) => !l.valid).reverse();
    const bigValid = LEAVES.filter((l) => l.valid);

    expect(model.warnings).toEqual([
      { path: join(changes, "zz-no-index"), message: "Folder has no index.md; skipped with its contents", skipped: true },
      invalid(join(changes, "mm-bad/child-bad.md")),
      invalid(join(changes, "mm-bad/index.md")),
      orphan(join(changes, "inbox/state.yaml"), "inbox-gone"),
      ...bigInvalid.map((l) => invalid(join(big, `${l.name}.md`))),
      orphan(join(big, "state.yaml"), "big-gone"),
      orphan(join(changes, "add-apple-pay/state.yaml"), "aap-gone"),
      orphan(join(changes, "state.yaml"), "root-gone"),
    ]);

    expect([...stateRows.keys()]).toEqual([
      CAPABILITY,
      AREA,
      "mm-ok",
      "in-a",
      ...[...bigValid].reverse().map((l) => LEAF_ID(l.name)),
      "big",
      "deep",
      "sub",
      CHANGE,
    ]);
    expect([...folders]).toEqual([
      [AREA, join(rexDir, "product/checkout")],
      ["in-a", join(changes, "inbox/in-a")],
      ["big", big],
      ["sub", join(changes, "add-apple-pay/sub")],
      [CHANGE, join(changes, "add-apple-pay")],
    ]);
    expect(folderState.layers).toEqual({ changes: { owner: "changes" } });
    expect([...folderState.nodes]).toEqual([
      ["big", { owner: "big" }],
      ["sub", { owner: "sub" }],
    ]);

    expect(model.tree.product.map((n) => n.id)).toEqual([AREA]);
    expect(model.tree.product[0].children?.map((n) => n.id)).toEqual([CAPABILITY]);
    expect(model.tree.changes.map((n) => n.id)).toEqual([CHANGE, "big", "in-a"]);
    const [change, bigNode, inA] = model.tree.changes;
    expect(change.children?.map((n) => n.id)).toEqual(["sub", TASK]);
    expect(change.children?.[0]).toMatchObject({ status: "in_progress", children: [expect.objectContaining({ id: "deep", status: "completed" })] });
    expect(bigNode).toMatchObject({ status: "in_progress" });
    expect(bigNode.children?.map((n) => n.id)).toEqual(bigValid.map((l) => LEAF_ID(l.name)));
    expect(inA).toMatchObject({ needsPlacement: true });
  });

  it("load the same model on every run", async () => {
    const runs = [];
    for (const seed of SEEDS) runs.push(await load(seed));
    for (const run of runs.slice(1)) {
      expect(run.model).toEqual(runs[0].model);
      expect([...run.stateRows]).toEqual([...runs[0].stateRows]);
      expect([...run.folders]).toEqual([...runs[0].folders]);
      expect([...run.folderState.nodes]).toEqual([...runs[0].folderState.nodes]);
    }
  });

  it("hold no more than the fixed number of files open at once, in a folder with more entries than that", async () => {
    await load(7);
    expect(LEAVES.length).toBeGreaterThan(PRD_READ_CONCURRENCY);
    expect(fsControl.maxInFlight).toBeLessThanOrEqual(PRD_READ_CONCURRENCY);
    expect(fsControl.maxInFlight).toBeGreaterThan(1);
  });

  it("read each index.md once, and nothing under a folder without one", async () => {
    await load(3);
    const indexReads = [...fsControl.reads].filter(([path]) => path.endsWith("index.md"));
    expect(indexReads.length).toBeGreaterThan(0);
    expect(indexReads.filter(([, count]) => count !== 1)).toEqual([]);
    expect(fsControl.reads.has(join(rexDir, "changes/zz-no-index/hidden.md"))).toBe(false);
  });

  it.each([
    ["a leaf", "changes/big/leaf-050.md"],
    ["an index.md", "changes/add-apple-pay/sub/index.md"],
    ["a state.yaml", "changes/inbox/in-a/state.yaml"],
  ])("reject the load when %s cannot be read for a reason other than its absence", async (_, file) => {
    fsControl.deny = join(rexDir, file);
    await expect(load(5)).rejects.toMatchObject({ code: "EACCES" });
  });
});

describe("overlapping calls share one read limit", () => {
  it("across loads, which all finish with a single load's model and collections", async () => {
    const single = await load(1);
    fsControl.maxInFlight = 0;
    const loads = await overlap(loadAll);
    expect(fsControl.maxInFlight).toBe(PRD_READ_CONCURRENCY);
    for (const result of loads) expect(result).toEqual({ status: "fulfilled", value: single });
  });

  it("across prdLayout calls", async () => {
    const layouts = await overlap(() => prdLayout(rexDir));
    expect(fsControl.maxInFlight).toBe(PRD_READ_CONCURRENCY);
    for (const result of layouts) expect(result).toEqual({ status: "fulfilled", value: "v2" });
  });

  it("across assertV2TreeWritable calls, and a failed read gives its slot back", async () => {
    fsControl.deny = join(rexDir, "product/index.md");
    const refused = await overlap(() => assertV2TreeWritable(rexDir));
    expect(fsControl.maxInFlight).toBe(PRD_READ_CONCURRENCY);
    for (const result of refused) expect(result).toMatchObject({ status: "rejected", reason: { code: "EACCES" } });

    fsControl.deny = undefined;
    fsControl.maxInFlight = 0;
    const passed = await overlap(() => assertV2TreeWritable(rexDir));
    expect(fsControl.maxInFlight).toBe(PRD_READ_CONCURRENCY);
    for (const result of passed) expect(result).toEqual({ status: "fulfilled", value: undefined });
  });
});
