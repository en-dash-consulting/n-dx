/**
 * Areas proposed from the code, and added to the product layer.
 */

import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MAX_SCANNED_AREAS, addAreas, areasFromZones, dedupeProposedAreas, scanForAreas, type ScannedArea } from "../../../src/core/product-areas.js";
import { canPlaceChanges, checkV2Rules, indexTree, type RuleNode, type V2Tree } from "../../../src/schema/v2-rules.js";

const files = (dir: string, n: number): string[] => Array.from({ length: n }, (_, i) => `${dir}/f${i}.ts`);

const ZONES = {
  zones: [
    { id: "web-server", name: "Web Server", description: "Routes and gateways", files: files("packages/web/src/server", 6) },
    { id: "web-viewer", name: "Web Viewer", description: "Preact UI", files: files("packages/web/src/viewer", 9) },
    { id: "rex-cli", name: "Rex", description: "PRD commands", files: files("packages/rex/src", 12) },
    { id: "tests-rex-unit", name: "Tests Rex Unit", description: "Non-source files", files: ["packages/rex/tests/unit/a.test.ts", "packages/rex/tests/unit/b.test.ts", "packages/rex/tests/unit/c.test.ts"] },
    { id: "tiny", name: "Tiny", description: "Two files", files: files("scripts", 2) },
  ],
};

const AREAS = [
  { id: "web", name: "Web", zones: ["web-server", "web-viewer"], files: 15, nameSource: "package" },
  { id: "rex", name: "Rex", zones: ["rex-cli", "tests-rex-unit"], files: 15, nameSource: "package" },
  { id: "tests", name: "Tests", zones: ["tests-rex-unit"], files: 3, nameSource: "tests" },
];

const area = (title: string, summary?: string): RuleNode => ({ id: `id-${title}`, type: "area", title, slug: title.toLowerCase(), ...(summary ? { summary } : {}) }) as RuleNode;

describe("areasFromZones", () => {
  it("uses the analysis's own area grouping and leaves test groups out", () => {
    const proposed = areasFromZones({ ...ZONES, areas: AREAS });
    expect(proposed.map((a) => a.title)).toEqual(["Web", "Rex"]);
    expect(proposed[0]).toMatchObject({ source: "sourcevision-area", evidence: "web", files: 15 });
    expect(proposed[0].summary).toContain("Web Server and Web Viewer zones");
    // Test files are not counted, and a test-only zone is not named.
    expect(proposed[1]).toMatchObject({ files: 12 });
    expect(proposed[1].summary).not.toContain("Tests Rex Unit");
  });

  it("falls back to zones, largest first, without test-only or tiny zones", () => {
    const proposed = areasFromZones(ZONES);
    expect(proposed.map((a) => a.title)).toEqual(["Rex", "Web Viewer", "Web Server"]);
    expect(proposed[0]).toMatchObject({ source: "sourcevision-zone", evidence: "rex-cli", summary: "PRD commands." });
  });

  it("reads the legacy flat array and survives malformed entries", () => {
    expect(areasFromZones([null, ...ZONES.zones]).length).toBe(3);
    expect(areasFromZones({ zones: [null, 3], areas: "nope" })).toEqual([]);
    expect(areasFromZones(undefined)).toEqual([]);
  });

  it("reads a zones file whose fields are the wrong type as having nothing there", () => {
    const parsed = { zones: [{ id: "z", name: 7, files: { a: 1 } }], areas: [{ name: "G", zones: "z" }, { name: 3, zones: [4] }] };
    expect(areasFromZones(parsed)).toEqual([]);
  });
});

describe("dedupeProposedAreas", () => {
  const proposal = (title: string): ScannedArea => ({ title, summary: `The ${title} part.`, source: "folder", evidence: title, files: 0 });

  it("skips a proposal a live area already covers, naming the area", () => {
    const { areas, skipped } = dedupeProposedAreas([proposal("Web"), proposal("Rex")], [{ title: "web" }]);
    expect(areas.map((a) => a.title)).toEqual(["Rex"]);
    expect(skipped).toEqual([{ title: "Web", duplicateOf: "web" }]);
  });

  it("names the closest live area as the duplicate", () => {
    const { skipped } = dedupeProposedAreas([proposal("Sourcevision")], [{ title: "Language packs for sourcevision" }, { title: "SourceVision" }]);
    expect(skipped).toEqual([{ title: "Sourcevision", duplicateOf: "SourceVision" }]);
  });

  it("skips a repeated proposal, caps the rest and counts what the cap left out", () => {
    const many = Array.from({ length: MAX_SCANNED_AREAS + 3 }, (_, i) => proposal(`Part number ${String.fromCharCode(65 + i)}${i}`));
    const { areas, skipped, more } = dedupeProposedAreas([proposal("Web"), proposal("WEB"), ...many], []);
    expect(skipped).toEqual([{ title: "WEB", duplicateOf: "Web" }]);
    expect(areas.length).toBe(MAX_SCANNED_AREAS);
    expect(more).toBe(4);
  });

  it("reports a proposal that only resembles a live area as a look-alike, not as skipped", () => {
    const existing = [{ title: "Webhooks" }, { title: "Core banking ledger" }, { title: "Public API docs" }];
    const { areas, skipped, lookalikes } = dedupeProposedAreas([proposal("Web"), proposal("Core"), proposal("Api"), proposal("Search")], existing);
    expect(skipped).toEqual([]);
    expect(areas.map((a) => a.title)).toEqual(["Search"]);
    expect(lookalikes.map((a) => [a.title, a.resembles])).toEqual([["Web", "Webhooks"], ["Core", "Core banking ledger"], ["Api", "Public API docs"]]);
    expect(lookalikes[0]).toMatchObject({ summary: "The Web part.", source: "folder" });
  });
});

describe("scanForAreas", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "rex-area-scan-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  async function analysis(zones: unknown): Promise<void> {
    await mkdir(join(dir, ".sourcevision"), { recursive: true });
    await writeFile(join(dir, ".sourcevision", "zones.json"), JSON.stringify(zones));
    await writeFile(join(dir, ".sourcevision", "manifest.json"), JSON.stringify({ analyzedAt: "2026-12-01T00:00:00.000Z" }));
  }

  it("proposes from the sourcevision analysis when one exists", async () => {
    await analysis({ ...ZONES, areas: AREAS });
    const result = await scanForAreas(dir);
    expect(result.analysisPresent).toBe(true);
    expect(result.basis).toBe("analysis");
    expect(result.analyzedAt).toBe("2026-12-01T00:00:00.000Z");
    expect(result.areas.map((a) => a.title)).toEqual(["Web", "Rex"]);
  });

  it("does not propose an area the map already has", async () => {
    await analysis({ ...ZONES, areas: AREAS });
    const result = await scanForAreas(dir, [area("Rex")]);
    expect(result.areas.map((a) => a.title)).toEqual(["Web"]);
    expect(result.skipped).toEqual([{ title: "Rex", duplicateOf: "Rex" }]);
  });

  async function file(path: string): Promise<void> {
    await mkdir(join(dir, path, ".."), { recursive: true });
    await writeFile(join(dir, path), "");
  }

  it("reads workspace folders when there is no analysis, largest first", async () => {
    await file("packages/llm-client/src/index.ts");
    await file("packages/web/src/index.ts");
    await file("packages/web/src/server.ts");
    await file("packages/web/tests/server.test.ts");
    await file("node_modules/x/index.js");
    const result = await scanForAreas(dir);
    expect(result.analysisPresent).toBe(false);
    expect(result.basis).toBe("folders");
    expect(result.areas).toMatchObject([
      { title: "Web", source: "folder", evidence: "packages/web", files: 2 },
      { title: "Llm Client", source: "folder", evidence: "packages/llm-client", files: 1 },
    ]);
    expect(result.areas[0]!.summary).toBe("The code under packages/web (2 source files).");
  });

  it("reads the folders under src when there are no workspace folders", async () => {
    await file("src/billing/invoice.py");
    await file("src/accounts/user.py");
    expect((await scanForAreas(dir)).areas.map((a) => a.evidence)).toEqual(["src/accounts", "src/billing"]);
  });

  it("combines source subfolders with top-level parts when there are no workspace packages", async () => {
    await file("src/billing/invoice.ts");
    await file("worker/queue.ts");
    expect((await scanForAreas(dir)).areas.map((a) => a.evidence)).toEqual(["src/billing", "worker"]);
  });

  it("keeps a source root with direct files alongside a separate top-level part", async () => {
    await file("src/invoice.ts");
    await file("worker/queue.ts");
    expect((await scanForAreas(dir)).areas.map((a) => a.evidence)).toEqual(["src", "worker"]);
  });

  it("reads top-level parts alongside workspace packages", async () => {
    await file("packages/ui/index.ts");
    await file("worker/index.ts");
    const result = await scanForAreas(dir);
    expect(result.areas.map((a) => a.evidence)).toEqual(["packages/ui", "worker"]);
    // The expanded container is not proposed whole as well.
    expect(result.areas.map((a) => a.title)).toEqual(["Ui", "Worker"]);
  });

  it("still finds the top-level part once the workspace package is on the map", async () => {
    await file("packages/ui/index.ts");
    await file("worker/index.ts");
    expect((await scanForAreas(dir, [area("Ui")])).areas.map((a) => a.evidence)).toEqual(["worker"]);
  });

  it("reads source subfolders alongside workspace packages", async () => {
    await file("apps/site/page.tsx");
    await file("src/billing/invoice.ts");
    await file("src/main.ts");
    expect((await scanForAreas(dir)).areas.map((a) => a.evidence)).toEqual(["src/billing", "apps/site"]);
  });

  it("proposes a workspace folder whole when none of its children hold source", async () => {
    await file("packages/index.ts");
    await file("worker/index.ts");
    expect((await scanForAreas(dir)).areas.map((a) => a.evidence)).toEqual(["packages", "worker"]);
  });

  it("does not propose a folder that holds no source files", async () => {
    await file("assets/logo.png");
    await file("scripts/notes.md");
    await file("packages/empty/README.md");
    await file("server/main.go");
    await file("client/app.tsx");
    expect((await scanForAreas(dir)).areas.map((a) => a.evidence)).toEqual(["client", "server"]);
  });

  it("says an analysis is there when its zones are all too small to be areas, and reads the folders", async () => {
    await analysis({ zones: [{ id: "tiny", name: "Tiny", files: ["src/a.js", "src/b.js"] }] });
    await file("src/a.js");
    const result = await scanForAreas(dir);
    expect(result.analysisPresent).toBe(true);
    expect(result.basis).toBe("folders");
    expect(result.areas).toMatchObject([{ source: "project" }]);
  });

  it("falls back to the folders on a zones file with fields of the wrong type", async () => {
    await analysis({ zones: [{ id: "z", name: 7, files: { a: 1 } }], areas: [{ name: "G", zones: "z" }] });
    await file("server/main.go");
    await file("client/app.tsx");
    expect((await scanForAreas(dir)).areas.map((a) => a.evidence)).toEqual(["client", "server"]);
  });

  it("always proposes one area on an empty map, named for the project", async () => {
    await writeFile(join(dir, "package.json"), JSON.stringify({ name: "@acme/shop-front" }));
    await writeFile(join(dir, "index.js"), "");
    const result = await scanForAreas(dir);
    expect(result.areas).toMatchObject([{ title: "Shop Front", source: "project" }]);
  });

  it("proposes nothing when every part is already on the map", async () => {
    await analysis({ ...ZONES, areas: AREAS });
    const result = await scanForAreas(dir, [area("Web"), area("Rex")]);
    expect(result.areas).toEqual([]);
    expect(result.skipped.length).toBe(2);
  });
});

describe("addAreas", () => {
  const ids = (): (() => string) => {
    let n = 0;
    return () => `new-${++n}`;
  };
  const empty: V2Tree = { product: [], changes: [] };

  it("adds each area with a seed capability a change can be placed on", () => {
    const { tree, added, skipped } = addAreas(empty, [{ title: "  Checkout  ", summary: "Paying.", source: "area-scan" }, { title: "Catalog" }], { newId: ids() });
    expect(skipped).toEqual([]);
    expect(added).toEqual([
      { id: "new-2", title: "Checkout", slug: "checkout", capabilityId: "new-1" },
      { id: "new-4", title: "Catalog", slug: "catalog", capabilityId: "new-3" },
    ]);
    expect(tree.product[0]).toMatchObject({ type: "area", title: "Checkout", summary: "Paying.", source: "area-scan" });
    const seed = tree.product[0].children?.[0];
    expect(seed).toMatchObject({ type: "capability", title: "Checkout as built", status: "pending" });
    expect(seed?.statement).toBeTruthy();
    expect(seed?.metAt).toBeTruthy();
    expect(canPlaceChanges(indexTree(tree))).toBe(true);
    expect(checkV2Rules(tree, { now: new Date("2026-12-09T00:00:00.000Z") }).filter((f) => f.severity === "error")).toEqual([]);
  });

  it("does not mutate the tree it was given", () => {
    addAreas(empty, [{ title: "Checkout" }]);
    expect(empty.product).toEqual([]);
  });

  it("skips an empty title and a title a live area already has", () => {
    const start: V2Tree = { product: [area("Checkout")], changes: [] };
    const { tree, added, skipped } = addAreas(start, [{ title: " " }, { title: "checkout" }, { title: "Search" }, { title: "SEARCH" }], { newId: ids() });
    expect(added.map((a) => a.title)).toEqual(["Search"]);
    expect(skipped).toEqual([
      { title: " ", reason: "empty-title" },
      { title: "checkout", reason: "duplicate" },
      { title: "SEARCH", reason: "duplicate" },
    ]);
    expect(tree.product.length).toBe(2);
  });

  it("skips a title that differs from a live area's only in spacing", () => {
    const start: V2Tree = { product: [area("Payment  Tools")], changes: [] };
    const { tree, added, skipped } = addAreas(start, [{ title: "Payment Tools" }, { title: "payment \t tools" }], { newId: ids() });
    expect(added).toEqual([]);
    expect(skipped).toEqual([
      { title: "Payment Tools", reason: "duplicate" },
      { title: "payment tools", reason: "duplicate" },
    ]);
    expect(tree.product.length).toBe(1);
  });

  it("gives a new area a free slug when a retired one holds its title's slug", () => {
    const start: V2Tree = { product: [{ ...area("Checkout"), status: "deleted" } as RuleNode], changes: [] };
    const { added } = addAreas(start, [{ title: "Checkout" }], { newId: ids() });
    expect(added[0].slug).toBe("checkout-new2");
  });
});
