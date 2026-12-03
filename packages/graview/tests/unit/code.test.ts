import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { deriveNeedsWork } from "../../src/sourcevision-gateway.js";
import { readCode } from "../../src/sources/code.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function zone(id: string, cohesion: number, coupling: number) {
  return { id, name: id, description: "", files: [`src/${id}/a.ts`], entryPoints: [], cohesion, coupling };
}

/**
 * Seven zones with a critical finding each (more than the Analysis page
 * recommends), a global one, and two without findings, from a fully enriched
 * analysis, so every kind of finding is listed.
 */
const ZONES = {
  enrichmentPass: 4,
  enrichmentMode: "generative",
  zones: [
    ...Array.from({ length: 7 }, (_, i) => zone(`z${i}`, 0.8, 0.2)),
    zone("loose", 0.2, 0.1),
    zone("healthy", 0.9, 0.1),
  ],
  crossings: [],
  unzoned: [],
  findings: [
    { type: "anti-pattern", pass: 1, scope: "global", severity: "critical", text: "The whole thing is tangled" },
    ...Array.from({ length: 7 }, (_, i) => ({ type: "anti-pattern", pass: 1, scope: `z${i}`, severity: "critical", text: `Zone z${i} is broken` })),
  ],
};

function read(zones: unknown, manifest?: unknown) {
  const dir = mkdtempSync(join(tmpdir(), "graview-code-"));
  dirs.push(dir);
  writeFileSync(join(dir, "zones.json"), JSON.stringify(zones));
  if (manifest) writeFileSync(join(dir, "manifest.json"), JSON.stringify(manifest));
  return readCode(dir, {}, () => {});
}

describe("readCode: the Analysis page's treatments", () => {
  it("marks needs-work, highlighted and the recommendation exactly as sourcevision's needs-work rule does", () => {
    const zones = read(ZONES).nodes.filter((n) => n.kind === "zone");
    const marked = deriveNeedsWork(ZONES as Parameters<typeof deriveNeedsWork>[0]).zones;

    // Every zone says both, true or false.
    for (const z of zones) {
      expect(typeof z.needsWork, z.id).toBe("boolean");
      expect(typeof z.highlighted, z.id).toBe("boolean");
      expect(z.needsWork, z.id).toBe(marked[z.id]?.needsWork ?? false);
      expect(z.highlighted, z.id).toBe(marked[z.id] ? !marked[z.id]!.needsWork : false);
      expect(z.recommendation, z.id).toBe(marked[z.id]?.recommendation);
    }
    // A broken zone past the five recommended steps is still listed as a problem, so all seven need work.
    expect(zones.filter((z) => z.needsWork).map((z) => z.id)).toEqual(["z0", "z1", "z2", "z3", "z4", "z5", "z6"]);
    expect(zones.find((z) => z.id === "z6")!.recommendation).toBe("Zone z6 is broken");
  });

  it("highlights a zone needing attention that is not recommended, and leaves a healthy one plain", () => {
    const byId = new Map(read(ZONES).nodes.map((n) => [n.id, n]));
    expect(byId.get("loose")).toMatchObject({ needsWork: false, highlighted: true });
    expect(byId.get("loose")!.recommendation).toBeUndefined();
    expect(byId.get("healthy")).toMatchObject({ needsWork: false, highlighted: false });
  });

  it("never highlights a zone that needs work, even when it also needs attention", () => {
    const zones = { ...ZONES, zones: [zone("both", 0.1, 0.9)], findings: [{ type: "anti-pattern", pass: 1, scope: "both", severity: "critical", text: "Broken" }] };
    expect(read(zones).nodes.find((n) => n.id === "both")).toMatchObject({ needsWork: true, highlighted: false, recommendation: "Broken" });
  });

  it("highlights a top-level zone needing attention but never a sub-zone, as the Analysis page counts top-level zones only", () => {
    const zones = {
      ...ZONES,
      zones: [{ ...zone("parent", 0.1, 0.1), subZones: [zone("child", 0.1, 0.1)] }],
      findings: [],
    };
    const byId = new Map(read(zones).nodes.map((n) => [n.id, n]));
    expect(byId.get("parent")).toMatchObject({ needsWork: false, highlighted: true });
    expect(byId.get("child")).toMatchObject({ needsWork: false, highlighted: false });
  });

  it("lets a step scoped global mark no zone", () => {
    const zones = { ...ZONES, findings: [ZONES.findings[0]] };
    expect(read(zones).nodes.filter((n) => n.needsWork)).toEqual([]);
  });

  it("below pass 3 marks no zone whose only item is a problem the page does not list yet", () => {
    const early = { ...ZONES, enrichmentPass: 1 };
    const zones = read(early).nodes.filter((n) => n.kind === "zone");
    // z0-z4 are the recommended steps; z5 and z6 have only a problem, gated until pass 3.
    expect(zones.filter((z) => z.needsWork).map((z) => z.id)).toEqual(["z0", "z1", "z2", "z3", "z4"]);
    expect(zones.find((z) => z.id === "z6")).toMatchObject({ needsWork: false, highlighted: false });
  });

  it("reads an older analysis's run mode from manifest.json: a cascade pass lists every kind", () => {
    const old = { ...ZONES, enrichmentPass: 1, enrichmentMode: undefined };
    const zones = read(old, { lastAnalysis: { mode: "cascade" } }).nodes.filter((n) => n.kind === "zone");
    expect(zones.filter((z) => z.needsWork)).toHaveLength(7);
  });

  it("marks nothing as needing work when the analysis has no findings", () => {
    const zones = read({ ...ZONES, findings: undefined }).nodes.filter((n) => n.kind === "zone");
    expect(zones.some((z) => z.needsWork)).toBe(false);
  });
});
