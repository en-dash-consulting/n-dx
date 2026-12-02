import { describe, it, expect } from "vitest";
import {
  deriveNeedsWork,
  effectiveEnrichmentPass,
  pathsInText,
  zoneConcerns,
  zoneNeedsAttention,
  ENRICHMENT_THRESHOLDS,
  FULL_ENRICHMENT_PASS,
  RECOMMENDED_STEP_LIMIT,
} from "../../../src/analyzers/needs-work.js";
import { deriveNextSteps } from "../../../src/analyzers/next-steps.js";
import type { Finding, Zone, Zones } from "../../../src/schema/v1.js";

const zone = (id: string, cohesion: number, coupling: number, files = [`${id}/a.ts`]): Zone =>
  ({ id, name: id, description: "", files, entryPoints: [], cohesion, coupling }) as Zone;

const finding = (f: Partial<Finding> & Pick<Finding, "type" | "text">): Finding =>
  ({ pass: 1, scope: "global", severity: "info", ...f }) as Finding;

/** A fully enriched generative analysis unless `pass` says otherwise: every kind is listed. */
function zones(list: Zone[], findings: Finding[], pass = FULL_ENRICHMENT_PASS): Zones {
  return { zones: list, crossings: [], unzoned: [], findings, enrichmentPass: pass, enrichmentMode: "generative" } as Zones;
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
    expect(deriveNeedsWork({ zones: [], crossings: [], unzoned: [], enrichmentPass: 4 } as unknown as Zones))
      .toEqual({ steps: [], items: [], enrichmentPass: 4, gated: [], findingZones: [], zones: {} });
  });
});

describe("deriveNeedsWork — enrichment gates", () => {
  // Seven broken zones: five become steps, the last two are problems no step covers.
  const list = Array.from({ length: 7 }, (_, i) => zone(`z${i}`, 0.8, 0.2));
  const findings = [
    ...list.map((l) => finding({ type: "anti-pattern", scope: l.id, text: `${l.id} is broken`, severity: "critical" })),
    finding({ type: "suggestion", scope: "admin", text: "Rename the admin helpers", severity: "warning" }),
    finding({ type: "relationship", text: "web-viewer imports admin/a.ts across a boundary", severity: "warning" }),
    finding({ type: "move-file", scope: "admin", text: "Move admin/a.ts into web-viewer", severity: "warning" }),
  ];
  const all = [...list, zone("admin", 0.9, 0.1), zone("web-viewer", 0.8, 0.3)];
  const at = (pass: number, extra: Partial<Zones> = {}) => ({ ...zones(all, findings, pass), ...extra }) as Zones;

  it("below pass 2 (a --fast analysis) lists and marks only the steps and the files to move", () => {
    const { items, zones: marked, gated, enrichmentPass } = deriveNeedsWork(at(0));
    expect(enrichmentPass).toBe(0);
    expect([...new Set(items.map((i) => i.kind))]).toEqual(["step", "move"]);
    expect(gated).toEqual([
      { gate: "problems", kinds: ["problem"], pass: ENRICHMENT_THRESHOLDS.problems },
      { gate: "suggestions", kinds: ["suggestion"], pass: ENRICHMENT_THRESHOLDS.suggestions },
      { gate: "architecture", kinds: ["relationship", "pattern"], pass: ENRICHMENT_THRESHOLDS.architecture },
    ]);
    // z5 and z6 have only a gated problem: no "!" the list cannot explain.
    expect(marked.z5).toBeUndefined();
    expect(marked.z6).toBeUndefined();
    // The file to move still marks the zones it names.
    expect(Object.keys(marked).sort()).toEqual(["admin", "web-viewer", "z0", "z1", "z2", "z3", "z4"]);
  });

  it("at pass 2 adds the architecture findings, still without problems or suggestions", () => {
    const { items, zones: marked, gated } = deriveNeedsWork(at(2));
    expect([...new Set(items.map((i) => i.kind))]).toEqual(["step", "relationship", "move"]);
    expect(gated.map((g) => g.gate)).toEqual(["problems", "suggestions"]);
    expect(marked.z5).toBeUndefined();
    expect(marked.admin?.recommendation).toBe("web-viewer imports admin/a.ts across a boundary");
  });

  it("marks a zone as needing work only when a listed item touches it, at every pass", () => {
    for (let pass = 0; pass <= FULL_ENRICHMENT_PASS; pass++) {
      const { items, zones: marked } = deriveNeedsWork(at(pass));
      for (const [id, need] of Object.entries(marked)) {
        if (need.needsWork) expect(items.some((i) => i.zones.includes(id)), `pass ${pass}: ${id}`).toBe(true);
      }
    }
  });

  it("at pass 4, or any pass of a cascade analysis, gates nothing", () => {
    expect(deriveNeedsWork(at(4)).gated).toEqual([]);
    expect(deriveNeedsWork(at(1, { enrichmentMode: "cascade" })).gated).toEqual([]);
    expect(deriveNeedsWork(at(4)).zones.z6).toMatchObject({ mark: "crit", needsWork: true });
  });

  it("reads an older zones.json's mode from the manifest", () => {
    const old = at(1, { enrichmentMode: undefined });
    expect(deriveNeedsWork(old).gated).toHaveLength(3);
    expect(deriveNeedsWork(old, { manifest: { lastAnalysis: { mode: "cascade" } } }).gated).toEqual([]);
  });
});

describe("effectiveEnrichmentPass", () => {
  it("reads the pass, counts any cascade pass as full, and pass 0 as 0", () => {
    expect(effectiveEnrichmentPass({ enrichmentPass: 2, enrichmentMode: "generative" })).toBe(2);
    expect(effectiveEnrichmentPass({ enrichmentPass: 1, enrichmentMode: "cascade" })).toBe(FULL_ENRICHMENT_PASS);
    expect(effectiveEnrichmentPass({ enrichmentPass: 1 }, { lastAnalysis: { mode: "cascade" } })).toBe(FULL_ENRICHMENT_PASS);
    expect(effectiveEnrichmentPass({ enrichmentPass: 0, enrichmentMode: "cascade" })).toBe(0);
    expect(effectiveEnrichmentPass(null)).toBe(0);
  });
});

describe("pathsInText", () => {
  // The pattern it replaces, kept here as the oracle. It is quadratic on long
  // runs of `-` or `-/`, which is why the rule no longer runs it on finding text.
  const ORACLE = /[\w@.-]+(?:\/[\w@.-]+)+\.[A-Za-z0-9]+/g;
  const oracle = (text: string) => text.match(ORACLE) ?? [];

  it("finds repository-relative paths in prose", () => {
    expect(pathsInText("web-viewer imports src/admin/a.ts across a boundary")).toEqual(["src/admin/a.ts"]);
    expect(pathsInText("see /packages/x/a.ts, b/c.d.json and @scope/pkg/index.js.")).toEqual(
      ["packages/x/a.ts", "b/c.d.json", "@scope/pkg/index.js"],
    );
    expect(pathsInText("no paths here: a.ts, a/b, ./")).toEqual([]);
  });

  it("matches exactly what the old pattern matched", () => {
    const cases = [
      "x//a/b.ts", "a/b.ts//c/d.ts", "a/b.ts-c/d.ts", "a/b.ts-/c/d.ts", "a/.b", "a/b.", "a/b.-c", "a/b.c.d/e",
      "a/b.ts_x", "./a/b.ts", "../a.b/c", "-/-.a", "a/b/c/d", "a.b/c.d/e.f/", "a@b/c-d/e.f1g.h_i",
    ];
    for (const c of cases) expect(pathsInText(c), c).toEqual(oracle(c));
    // A fixed-seed walk over the characters that decide a match.
    const alphabet = "ab1_.-/@ :";
    let seed = 1101;
    const next = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff);
    for (let n = 0; n < 5000; n++) {
      const len = next() % 24;
      let text = "";
      for (let k = 0; k < len; k++) text += alphabet[next() % alphabet.length];
      expect(pathsInText(text), JSON.stringify(text)).toEqual(oracle(text));
    }
  });
});

describe("pathsInText — long runs stay linear", () => {
  // The pattern it replaces rescanned a run from every position it could start
  // at, so 100 KB of `-` or `-/` in a finding's text took seconds (CodeQL
  // js/polynomial-redos). The budget is 100 ms scaled by
  // NDX_TEST_TIME_MULTIPLIER (2 s at the default), a hang bound that still
  // fails the old pattern; counting is not available, because the regressed
  // cost is backtracking inside the regex engine. Measurements and the
  // decision are in tests/wall-clock-assertion-inventory.md.
  const BUDGET_MS = 100 * Number(process.env["NDX_TEST_TIME_MULTIPLIER"] ?? 20);
  const SIZE = 100_000;
  const SHAPES: Array<[string, string]> = [
    ["dashes", "-".repeat(SIZE)],
    ["a dash then slash-dashes", "-" + "/-".repeat(SIZE / 2)],
    ["dash-slashes", "-/".repeat(SIZE / 2)],
  ];
  for (const [name, text] of SHAPES) {
    it(`scans 100 KB of ${name} within the linear budget`, () => {
      const started = performance.now();
      expect(pathsInText(text)).toEqual([]);
      expect(performance.now() - started).toBeLessThan(BUDGET_MS);
    });
  }
});
