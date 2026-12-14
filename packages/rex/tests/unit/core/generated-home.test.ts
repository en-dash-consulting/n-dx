/**
 * A generated home: apply gives a change with nowhere to go an area and a
 * capability derived from the change, instead of refusing it with
 * change-has-target. Covers the empty product layer, a layer with nothing
 * relevant, a relevant candidate (refused, named), nesting, area reuse, and a
 * round trip through applyChange to disk.
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { applyAmendments, ApplyAmendmentsError } from "../../../src/core/apply-amendments.js";
import { applyAmendmentsWithHome, generateHome, GENERATED_HOME_SUMMARY } from "../../../src/core/generated-home.js";
import { applyChange } from "../../../src/core/apply-change.js";
import { checkV2Rules, indexTree, type RuleNode, type V2Tree } from "../../../src/schema/v2-rules.js";
import { loadPrdModel } from "../../../src/store/prd-model-reader.js";
import { writePrdModel } from "../../../src/store/prd-model-writer.js";
import { withLock } from "../../../src/store/file-lock.js";
import { prdLockPath } from "../../../src/store/paths.js";
import { copyV2Fixture } from "../../helpers/v2-fixture.js";

const NOW = new Date("2026-12-08T12:00:00.000Z");
const OPTS = { appliedAt: NOW.toISOString(), now: NOW };
const CHANGE = "c0000000-0000-4000-8000-0000000000c1";

function task(id: string, title: string, criteria: string[], status = "completed"): RuleNode {
  return { id, type: "task", title, slug: id, status, acceptanceCriteria: criteria } as RuleNode;
}

function change(overrides: Partial<RuleNode> = {}): RuleNode {
  return {
    id: CHANGE,
    type: "change",
    title: "Topic resource search and mapping app",
    slug: "topic-resource-search-and-mapping-app",
    summary: "Search a topic across sources and map the results.",
    status: "completed",
    needsPlacement: true,
    acceptanceCriteria: ["Search returns results from every source"],
    children: [
      task("t1", "Aggregate results", ["Duplicates across sources are merged", "search returns results from every source"]),
      task("t2", "Export maps", ["A map exports as JSON"]),
      task("t3", "Dropped idea", ["Never built"], "deleted"),
    ],
    ...overrides,
  } as RuleNode;
}

function emptyProduct(c: RuleNode = change()): V2Tree {
  return { product: [], changes: [c] };
}

/** A product layer with one area and one capability about something else entirely. */
function unrelatedProduct(c: RuleNode = change()): V2Tree {
  return {
    product: [
      {
        id: "area-billing",
        type: "area",
        title: "Billing",
        slug: "billing",
        status: "pending",
        children: [
          { id: "cap-invoice", type: "capability", title: "Send invoices", slug: "send-invoices", statement: "Customers receive a monthly invoice.", status: "pending" },
        ],
      } as RuleNode,
    ],
    changes: [c],
  };
}

describe("generateHome", () => {
  it("is refused by plain apply: the bug this module fixes", () => {
    expect(() => applyAmendments(emptyProduct(), CHANGE, OPTS)).toThrow(/the result breaks change-has-target/);
  });

  it("gives a change on an empty product layer an area named after the project and a capability from the change", () => {
    const result = generateHome(emptyProduct(), CHANGE, { productTitle: "test-1" });
    if (result.kind !== "generated") throw new Error(`expected generated, got ${result.kind}`);
    const [area, capability] = result.home.amendments;
    expect(area).toMatchObject({ delta: "added", type: "area", title: "test-1", summary: GENERATED_HOME_SUMMARY });
    expect(area.under).toBeUndefined();
    expect(capability).toMatchObject({
      delta: "added",
      under: area.target,
      title: "Topic resource search and mapping app",
      proposed: "Search a topic across sources and map the results.",
    });
    // The change's own criterion, then live tasks', de-duplicated case-insensitively; the deleted task's are left out.
    expect(capability.criteria?.add).toEqual([
      { id: "c1", text: "Search returns results from every source" },
      { id: "c2", text: "Duplicates across sources are merged" },
      { id: "c3", text: "A map exports as JSON" },
    ]);
    expect(result.home.area).toMatchObject({ title: "test-1", created: true });
  });

  it("derives the same ids every time, so a preview and its apply name the same nodes", () => {
    const a = generateHome(emptyProduct(), CHANGE, { productTitle: "test-1" });
    const b = generateHome(emptyProduct(), CHANGE, { productTitle: "test-1" });
    if (a.kind !== "generated" || b.kind !== "generated") throw new Error("expected generated");
    expect(a.home.amendments.map((x) => x.target)).toEqual(b.home.amendments.map((x) => x.target));
    expect(a.home.area.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it("names the area after the change when the PRD has the default title", () => {
    const result = generateHome(emptyProduct(), CHANGE, { productTitle: "PRD" });
    if (result.kind !== "generated") throw new Error("expected generated");
    expect(result.home.area.title).toBe("Topic resource search and mapping app");
  });

  it("names the area after the containing change for a nested change", () => {
    const nested = change({ id: "nested", slug: "nested", title: "Export maps", needsPlacement: true, children: [] });
    const parent = { id: "parent", type: "change", title: "Mapping", slug: "mapping", status: "pending", children: [nested] } as RuleNode;
    const result = generateHome({ product: [], changes: [parent] }, "nested", { productTitle: "test-1" });
    if (result.kind !== "generated") throw new Error("expected generated");
    expect(result.home.area.title).toBe("Mapping");
  });

  it("reuses a live area with the same title instead of adding another", () => {
    const tree = unrelatedProduct();
    const result = generateHome(tree, CHANGE, { productTitle: "billing" });
    if (result.kind !== "generated") throw new Error("expected generated");
    expect(result.home.area).toEqual({ id: "area-billing", title: "Billing", created: false });
    expect(result.home.amendments).toHaveLength(1);
    expect(result.home.amendments[0]).toMatchObject({ under: "area-billing" });
  });

  it("leaves the input tree untouched", () => {
    const tree = emptyProduct();
    const before = structuredClone(tree);
    generateHome(tree, CHANGE, { productTitle: "test-1" });
    expect(tree).toEqual(before);
  });

  it("does nothing for a change that already has a target, is a spike, or is not open", () => {
    const placed = unrelatedProduct(change({ touches: ["cap-invoice"], needsPlacement: undefined }));
    expect(generateHome(placed, CHANGE).kind).toBe("none");
    expect(generateHome(emptyProduct(change({ spike: true })), CHANGE).kind).toBe("none");
    expect(generateHome(emptyProduct(change({ status: "cancelled" })), CHANGE).kind).toBe("none");
    expect(generateHome(emptyProduct(change({ appliedAt: "2026-12-01T00:00:00.000Z" })), CHANGE).kind).toBe("none");
  });

  it("names a relevant capability instead of generating a duplicate of it", () => {
    const tree = unrelatedProduct(change({
      title: "Email monthly invoices to customers",
      intent: "Customers receive each monthly invoice by email with a payment link.",
    }));
    tree.product[0].children![0].statement = "Customers receive a monthly invoice by email with a payment link.";
    const result = generateHome(tree, CHANGE);
    expect(result.kind).toBe("relevant");
    if (result.kind !== "relevant") return;
    expect(result.candidate).toMatchObject({ target: "cap-invoice", title: "Send invoices", type: "capability" });
    expect(() => applyAmendmentsWithHome(tree, CHANGE, OPTS)).toThrow(ApplyAmendmentsError);
    expect(() => applyAmendmentsWithHome(tree, CHANGE, OPTS)).toThrow(/--target=cap-invoice --relation=touches/);
  });
});

describe("applyAmendmentsWithHome", () => {
  it("applies a change on an empty product layer, leaving a tree with no rule errors", () => {
    const { tree, applied, home } = applyAmendmentsWithHome(emptyProduct(), CHANGE, OPTS, { productTitle: "test-1" });
    expect(applied.map((a) => a.delta)).toEqual(["added", "added"]);
    expect(home?.area.created).toBe(true);
    const index = indexTree(tree);
    const area = index.resolve(home!.area.id)!;
    expect(area).toMatchObject({ type: "area", title: "test-1", slug: "test-1" });
    const capability = area.children?.[0];
    expect(capability).toMatchObject({ type: "capability", title: "Topic resource search and mapping app" });
    expect(capability?.metAt).toMatch(/^[0-9a-f]{64}$/);
    const appliedChange = index.resolve(CHANGE)!;
    expect(appliedChange.appliedAt).toBe(OPTS.appliedAt);
    expect(appliedChange.needsPlacement).toBeUndefined();
    expect(appliedChange.amends?.map((a) => a.target)).toEqual([home!.area.id, home!.capability.id]);
    expect(checkV2Rules(tree, { now: NOW }).filter((f) => f.severity === "error")).toEqual([]);
  });

  it("adds a new area beside unrelated ones when nothing on the layer is relevant", () => {
    const { tree, home } = applyAmendmentsWithHome(unrelatedProduct(), CHANGE, OPTS, { productTitle: "test-1" });
    expect(tree.product.map((n) => n.title)).toEqual(["Billing", "test-1"]);
    expect(home?.area.created).toBe(true);
  });

  it("is plain apply for a change that already has a target", () => {
    const placed = unrelatedProduct(change({ touches: ["cap-invoice"], needsPlacement: undefined }));
    const out = applyAmendmentsWithHome(placed, CHANGE, OPTS);
    expect(out.home).toBeUndefined();
    expect(out.tree.product).toHaveLength(1);
  });
});

describe("applyChange on a product layer with nothing to place on", () => {
  let tmp: string;
  let rexDir: string;

  beforeEach(async () => {
    tmp = await mkdtemp(join(tmpdir(), "rex-generated-home-"));
    rexDir = await copyV2Fixture(join(tmp, ".rex"), "lf");
    const model = await loadPrdModel(rexDir);
    if (model.layout !== "v2") throw new Error("expected v2");
    const removed = new Set(indexTree(model.tree, { includeTombstones: true }).entries.map((e) => e.node.id));
    await withLock(prdLockPath(rexDir), () => writePrdModel(rexDir, { ...model, title: "test-1", tree: emptyProduct() }, { removed }));
  });

  afterEach(async () => {
    await rm(tmp, { recursive: true, force: true });
  });

  it("previews the generated home, then writes it: an area folder and a capability file", async () => {
    const preview = await applyChange(rexDir, CHANGE, { preview: true, clock: () => NOW });
    if (!preview.ok) throw new Error(preview.message);
    expect(preview.applied.map((a) => `${a.delta} ${a.node.type} ${a.node.title}`)).toEqual([
      "added area test-1",
      "added capability Topic resource search and mapping app",
    ]);

    const outcome = await applyChange(rexDir, CHANGE, { expectHash: preview.hash, clock: () => NOW });
    if (!outcome.ok) throw new Error(outcome.message);
    expect(outcome.written).toBe(true);
    expect(outcome.applied.map((a) => a.nodeId)).toEqual(preview.applied.map((a) => a.nodeId));

    const areaIndex = await readFile(join(rexDir, "product", "test-1", "index.md"), "utf-8");
    expect(areaIndex).toMatch(/type: "area"/);
    expect(areaIndex).toMatch(/title: "test-1"/);
    const capability = await readFile(join(rexDir, "product", "test-1", "topic-resource-search-and-mapping-app.md"), "utf-8");
    expect(capability).toMatch(/type: "capability"/);
    expect(capability).toContain("Duplicates across sources are merged");

    const reread = await loadPrdModel(rexDir);
    if (reread.layout !== "v2") throw new Error("expected v2");
    expect(indexTree(reread.tree).resolve(CHANGE)?.appliedAt).toBe(NOW.toISOString());
    expect(reread.warnings ?? []).toEqual([]);
  });
});
