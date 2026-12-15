import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { readCodeHealthMetrics, selfHealRecommendFilters } from "../../packages/core/self-heal-findings.js";

const CLI = join(import.meta.dirname, "../../packages/core/cli.js");

describe("selfHealRecommendFilters", () => {
  it("always excludes tests findings, and structural ones unless --include-structural", () => {
    expect(selfHealRecommendFilters({ includeStructural: false })).toEqual(["--exclude-structural", "--exclude-tests"]);
    expect(selfHealRecommendFilters({ includeStructural: true })).toEqual(["--exclude-tests"]);
  });

  it("is passed to every recommend listing self-heal makes: step 2, the preview, --accept and the remaining count", () => {
    const source = readFileSync(CLI, "utf-8");
    const body = source.slice(source.indexOf("async function handleSelfHeal("));
    const handler = body.slice(0, body.indexOf("\nasync function ", 1));
    const listings = [...handler.matchAll(/\["recommend", "--actionable-only"[^\]]*\]/g)].map((m) => m[0]);
    expect(listings).toHaveLength(4);
    for (const call of listings) expect(call).toContain("...findingFilters");
    expect(handler).toContain("const findingFilters = selfHealRecommendFilters({ includeStructural });");
    // --acknowledge-completed lists nothing: it marks findings of completed tasks, so it takes no filter.
    expect(handler).toMatch(/\["recommend", "--acknowledge-completed", \.\.\.verboseFlag, dir\]/);
  });
});

describe("readCodeHealthMetrics", () => {
  let dir;
  const svDir = () => join(dir, ".sourcevision");
  const writeFindings = (findings) => writeFileSync(join(svDir(), "zones.json"), JSON.stringify({ zones: [], findings }));
  const code = { type: "anti-pattern", pass: 0, scope: "core", text: "God function: x", severity: "warning", category: "code" };
  const untested = { type: "anti-pattern", pass: 0, scope: "core", text: "Untested: src/new.ts exports 1 function no test reaches (fn)", severity: "warning", category: "tests" };

  const tierMismatch = { type: "anti-pattern", pass: 0, scope: "core", text: "Tier mismatch: tests/unit/a.test.ts is a unit test but spawns a process (spawnSync, tests/unit/a.test.ts:4)", severity: "warning", category: "tests" };

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "ndx-self-heal-findings-"));
    mkdirSync(svDir(), { recursive: true });
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("does not count a new untested source file's tests finding", () => {
    writeFindings([code]);
    const before = readCodeHealthMetrics(dir);
    writeFindings([code, untested]);
    expect(readCodeHealthMetrics(dir)).toEqual(before);
    expect(before.codeFindingCount).toBe(1);
  });

  it("does not count a tier-mismatch warning or the timing info findings", () => {
    writeFindings([code]);
    const before = readCodeHealthMetrics(dir);
    writeFindings([
      code,
      tierMismatch,
      { ...tierMismatch, severity: "info", type: "observation", text: "Real sleep before assertion: 1 real sleep is awaited before an assertion in the same test (tests/unit/a.test.ts:3)" },
    ]);
    expect(readCodeHealthMetrics(dir)).toEqual(before);
  });

  it("counts warning-or-worse code findings and reads the other signals", () => {
    writeFindings([code, { ...code, text: "y", severity: "critical" }, { ...code, text: "z", severity: "info" }]);
    writeFileSync(join(svDir(), "imports.json"), JSON.stringify({ summary: { circularCount: 2 } }));
    writeFileSync(join(svDir(), "callgraph.json"), JSON.stringify({ summary: { unusedExportCount: 5 } }));
    expect(readCodeHealthMetrics(dir)).toEqual({ circularDeps: 2, codeFindingCount: 2, unusedExports: 5 });
  });

  it("counts zero for files not written yet", () => {
    expect(readCodeHealthMetrics(dir)).toEqual({ circularDeps: 0, codeFindingCount: 0, unusedExports: 0 });
  });
});
