import { describe, it, expect } from "vitest";
import {
  deriveNeedsWork,
  zoneConcerns,
  zoneNeedsAttention,
  RECOMMENDED_STEP_LIMIT,
} from "../../../src/analyzers/needs-work.js";
import { deriveNextSteps } from "../../../src/analyzers/next-steps.js";
import type { Finding, Zone, Zones } from "../../../src/schema/v1.js";

const zone = (id: string, cohesion: number, coupling: number, files = [`${id}/a.ts`]): Zone =>
  ({ id, name: id, description: "", files, entryPoints: [], cohesion, coupling }) as Zone;

const finding = (f: Partial<Finding> & Pick<Finding, "type" | "text">): Finding =>
  ({ pass: 1, scope: "global", severity: "info", ...f }) as Finding;

function zones(list: Zone[], findings: Finding[]): Zones {
  return { zones: list, crossings: [], unzoned: [], findings } as Zones;
}

describe("zoneConcerns", () => {
  it("flags cohesion under 0.4 and coupling over 0.5, and nothing at the boundaries", () => {
    expect(zoneConcerns({ cohesion: 0.39, coupling: 0.51 })).toEqual(["cohesion", "coupling"]);
    expect(zoneConcerns({ cohesion: 0.4, coupling: 0.5 })).toEqual([]);
    expect(zoneNeedsAttention({ cohesion: 0.2, coupling: 0.1 })).toBe(true);
    expect(zoneNeedsAttention({ cohesion: 0.9, coupling: 0.1 })).toBe(false);
  });
});

describe("deriveNeedsWork", () => {
  // Five broken zones fill the recommended steps, so every later finding is listed as itself.
  const BROKEN = Array.from({ length: RECOMMENDED_STEP_LIMIT }, (_, i) => zone(`h${i}`, 0.9, 0.1));
  const ZONES = zones(
    [...BROKEN, zone("core", 0.3, 0.2), zone("admin", 0.9, 0.1), zone("web-viewer", 0.8, 0.7), zone("quiet", 0.9, 0.1)],
    [
      ...BROKEN.map((b) => finding({ type: "anti-pattern", scope: b.id, text: `${b.id} is broken`, severity: "critical" })),
      finding({ type: "anti-pattern", scope: "core", text: "God page", severity: "warning" }),
      finding({ type: "suggestion", scope: "admin", text: "Rename the admin helpers", severity: "warning" }),
      finding({ type: "observation", text: "Low cohesion somewhere" }),
      finding({ type: "pattern", text: "Gateway modules everywhere" }),
      finding({ type: "relationship", text: "web-viewer imports admin/a.ts across a boundary", severity: "warning" }),
      finding({ type: "move-file", scope: "admin", text: "Move admin/a.ts into web-viewer" }),
    ],
  );
  const at = (text: string) => ZONES.findings!.findIndex((f) => f.text === text);

  it("lists the recommended steps, then the findings no step covers, architecture findings together, observations never", () => {
    const { steps, items } = deriveNeedsWork(ZONES);
    expect(steps).toEqual(deriveNextSteps(ZONES).slice(0, RECOMMENDED_STEP_LIMIT));
    expect(steps.map((s) => s.scope)).toEqual(BROKEN.map((b) => b.id));
    expect(items.map((i) => [i.kind, i.title])).toEqual([
      ...steps.map((s) => ["step", s.title]),
      ["problem", "God page"],
      ["suggestion", "Rename the admin helpers"],
      ["relationship", "web-viewer imports admin/a.ts across a boundary"],
      ["pattern", "Gateway modules everywhere"],
      ["move", "Move admin/a.ts into web-viewer"],
    ]);
    expect(new Set(items.map((i) => i.key)).size).toBe(items.length);
    expect(items.find((i) => i.kind === "pattern")!.key).toBe(`pattern-${at("Gateway modules everywhere")}`);
  });

  it("names the zones an item touches: its scope, the hyphenated zones its text names, and its files' zones", () => {
    const { items, findingZones } = deriveNeedsWork(ZONES);
    const relationship = items.find((i) => i.kind === "relationship")!;
    expect([...relationship.zones].sort()).toEqual(["admin", "web-viewer"]);
    expect(relationship.findings).toEqual([at("web-viewer imports admin/a.ts across a boundary")]);
    expect(findingZones[at("God page")]).toEqual(["core"]);
    expect(findingZones[at("Low cohesion somewhere")]).toEqual([]);
  });

  it("marks the zones metrics flag and every zone an item at warning or above touches, critical winning", () => {
    const { zones: marked } = deriveNeedsWork(ZONES);
    expect(Object.keys(marked).sort()).toEqual(["admin", "core", ...BROKEN.map((b) => b.id), "web-viewer"].sort());
    expect(marked.h0).toMatchObject({ mark: "crit", needsWork: true, concerns: [] });
    expect(marked.core).toMatchObject({ mark: "warn", needsWork: true, concerns: ["cohesion"], recommendation: "God page" });
    expect(marked.admin).toMatchObject({ mark: "warn", needsWork: true, concerns: [], recommendation: "Rename the admin helpers" });
    expect(marked["web-viewer"]).toMatchObject({ mark: "warn", needsWork: true, concerns: ["coupling"] });
    expect(marked.quiet).toBeUndefined();
  });

  it("highlights a zone its metrics alone flag without saying it needs work", () => {
    const { zones: marked } = deriveNeedsWork(zones([zone("loose", 0.2, 0.1)], []));
    expect(marked.loose).toEqual({ mark: "warn", needsWork: false, concerns: ["cohesion"] });
  });

  it("recommends only the first five steps; a finding past them is listed as itself and still marks its zone", () => {
    const list = Array.from({ length: 7 }, (_, i) => zone(`z${i}`, 0.8, 0.2));
    const z = zones(list, list.map((l) => finding({ type: "anti-pattern", scope: l.id, text: `${l.id} is broken`, severity: "critical" })));
    const { steps, items, zones: marked } = deriveNeedsWork(z);
    expect(steps).toHaveLength(RECOMMENDED_STEP_LIMIT);
    expect(items.filter((i) => i.kind === "problem")).toHaveLength(7 - RECOMMENDED_STEP_LIMIT);
    expect(Object.values(marked).every((m) => m.needsWork && m.mark === "crit")).toBe(true);
    expect(Object.keys(marked)).toHaveLength(7);
  });

  it("never marks a sub-zone, nor a zone a global or low-level item alone names", () => {
    const parent = { ...zone("parent", 0.9, 0.1), subZones: [zone("child", 0.1, 0.9)] } as Zone;
    const { zones: marked } = deriveNeedsWork(zones([parent], [
      finding({ type: "anti-pattern", text: "Tangled", severity: "critical" }),
      finding({ type: "suggestion", scope: "parent", text: "Tidy up", severity: "info" }),
    ]));
    expect(marked).toEqual({});
  });

  it("marks nothing and recommends nothing for an analysis without findings or zones", () => {
    expect(deriveNeedsWork({ zones: [], crossings: [], unzoned: [] } as unknown as Zones))
      .toEqual({ steps: [], items: [], findingZones: [], zones: {} });
  });
});
