import { describe, it, expect } from "vitest";
import {
  findCohesionViolations,
  findCouplingViolations,
  findZoneCycles,
  pinsToMissingZones,
  staleCohesionExceptions,
  staleCycleExceptions,
  zoneFolderName,
} from "../helpers/zone-gates.js";

const zone = (id, files) => ({ id, files });
const crossing = (from, to, fromZone, toZone) => ({ from, to, fromZone, toZone });

const REX_CLI = zone("rex-cli", ["packages/rex/src/cli/index.ts"]);
const WEB_SERVER = zone("web-server", ["packages/web/src/server/start.ts"]);
const HENCH = zone("hench-agent", ["packages/hench/src/agent/run.ts"]);
const SV = zone("sv-analyzers", ["packages/sourcevision/src/analyzers/zones.ts"]);
const LLM = zone("llm", ["packages/llm-client/src/index.ts"]);

/** rex-cli → web-server → rex-cli */
const WEB_CYCLE = {
  zones: [REX_CLI, WEB_SERVER],
  crossings: [
    crossing("packages/rex/src/cli/index.ts", "packages/web/src/server/start.ts", "rex-cli", "web-server"),
    crossing("packages/web/src/server/start.ts", "packages/rex/src/cli/index.ts", "web-server", "rex-cli"),
  ],
};

describe("findZoneCycles", () => {
  it("reports a cycle through web-server", () => {
    expect(findZoneCycles(WEB_CYCLE)).toEqual([["rex-cli", "web-server", "rex-cli"]]);
  });

  it("drops a crossing whose import is gone", () => {
    const isLiveCrossing = (c) => c.fromZone !== "web-server";
    expect(findZoneCycles(WEB_CYCLE, { isLiveCrossing })).toEqual([]);
  });

  it("skips intra-package edges", () => {
    const other = zone("web-viewer", ["packages/web/src/viewer/main.ts"]);
    const data = {
      zones: [WEB_SERVER, other],
      crossings: [
        crossing("packages/web/src/server/start.ts", "packages/web/src/viewer/main.ts", "web-server", "web-viewer"),
        crossing("packages/web/src/viewer/main.ts", "packages/web/src/server/start.ts", "web-viewer", "web-server"),
      ],
    };
    expect(findZoneCycles(data)).toEqual([]);
  });

  it("leaves out test zones and excepted zones", () => {
    expect(findZoneCycles(WEB_CYCLE, { types: { "web-server": "test" } })).toEqual([]);
    expect(findZoneCycles(WEB_CYCLE, { exceptions: new Map([["web-server", "why"]]) })).toEqual([]);
  });

  it("uses a pin's zone for the pinned file", () => {
    const pins = { "packages/web/src/server/start.ts": "rex-cli" };
    expect(findZoneCycles(WEB_CYCLE, { pins })).toEqual([]);
  });
});

describe("staleCycleExceptions", () => {
  it("keeps an exception a cycle still needs", () => {
    expect(staleCycleExceptions(WEB_CYCLE, { exceptions: new Map([["web-server", "why"]]) })).toEqual([]);
  });

  it("reports an exception whose zone is gone or that no cycle passes through", () => {
    const exceptions = new Map([["gone", "why"], ["rex-cli", "why"]]);
    const noCycle = { ...WEB_CYCLE, crossings: WEB_CYCLE.crossings.slice(0, 1) };
    expect(staleCycleExceptions(noCycle, { exceptions })).toEqual([
      "gone (zone no longer exists)",
      "rex-cli (no cycle passes through it)",
    ]);
  });
});

describe("findCouplingViolations", () => {
  it("reports a hench to sourcevision crossing", () => {
    const data = {
      zones: [HENCH, SV],
      crossings: [crossing(HENCH.files[0], SV.files[0], HENCH.id, SV.id)],
    };
    expect(findCouplingViolations(data)).toEqual([
      `hench-agent → sv-analyzers (${HENCH.files[0]} → ${SV.files[0]})`,
    ]);
  });

  it("allows imports into a foundation family and from web", () => {
    const data = {
      zones: [HENCH, LLM, WEB_SERVER, REX_CLI],
      crossings: [
        crossing(HENCH.files[0], LLM.files[0], HENCH.id, LLM.id),
        crossing(WEB_SERVER.files[0], REX_CLI.files[0], WEB_SERVER.id, REX_CLI.id),
      ],
    };
    expect(findCouplingViolations(data)).toEqual([]);
  });

  const SUGGESTIONS = "packages/hench/src/store/suggestions.ts";

  it("takes the package from the importing file, not the zone's first file", () => {
    const mixed = zone("graview", ["packages/graview/src/canonical.ts", SUGGESTIONS]);
    const data = {
      zones: [mixed, REX_CLI],
      crossings: [crossing(SUGGESTIONS, REX_CLI.files[0], mixed.id, REX_CLI.id)],
    };
    expect(findCouplingViolations(data)).toEqual([
      `graview → rex-cli (${SUGGESTIONS} → ${REX_CLI.files[0]})`,
    ]);
  });

  it("allows an import from an allowed package in a zone whose first file is hench", () => {
    const mixed = zone("hench-store", [SUGGESTIONS, "packages/graview/src/canonical.ts"]);
    const data = {
      zones: [mixed, REX_CLI],
      crossings: [crossing("packages/graview/src/canonical.ts", REX_CLI.files[0], mixed.id, REX_CLI.id)],
    };
    expect(findCouplingViolations(data)).toEqual([]);
  });

  it("reports a crossing between packages that a pin puts in one zone", () => {
    const data = {
      zones: [HENCH, SV],
      crossings: [crossing(HENCH.files[0], SV.files[0], HENCH.id, SV.id)],
    };
    const pins = { [SV.files[0]]: HENCH.id };
    expect(findCouplingViolations(data, { pins })).toEqual([
      `hench-agent → hench-agent (${HENCH.files[0]} → ${SV.files[0]})`,
    ]);
  });

  it("leaves out test zones and uses pins for the zone exemption", () => {
    const data = {
      zones: [HENCH, SV, zone("tests", ["tests/e2e/a.test.js"])],
      crossings: [crossing(HENCH.files[0], SV.files[0], HENCH.id, SV.id)],
    };
    expect(findCouplingViolations(data, { types: { "sv-analyzers": "test" } })).toEqual([]);
    expect(findCouplingViolations(data, { types: { tests: "test" }, pins: { [SV.files[0]]: "tests" } })).toEqual([]);
  });

  it("falls back to the zone's package for a file outside packages/", () => {
    const data = {
      zones: [HENCH, SV],
      crossings: [crossing("scripts/x.mjs", SV.files[0], HENCH.id, SV.id)],
    };
    expect(findCouplingViolations(data)).toEqual([`hench-agent → sv-analyzers (scripts/x.mjs → ${SV.files[0]})`]);
  });
});

describe("findCohesionViolations", () => {
  const summaries = {
    loose: { riskMetrics: { cohesion: 0.3 }, fileCount: 8 },
    tight: { riskMetrics: { cohesion: 0.8 }, fileCount: 8 },
    tiny: { riskMetrics: { cohesion: 0.1 }, fileCount: 2 },
  };
  const read = (z) => summaries[z.id];
  const zones = ["loose", "tight", "tiny"].map((id) => zone(id, [`packages/rex/src/${id}.ts`]));

  it("reports a production zone below the floor, not a small or healthy one", () => {
    expect(findCohesionViolations(zones, read)).toEqual({
      violations: ["loose: cohesion 0.3 < 0.5"],
      missing: [],
    });
  });

  it("reports a zone with no summary", () => {
    const result = findCohesionViolations([...zones, zone("a:b", ["packages/rex/src/x.ts"])], read);
    expect(result.missing).toEqual(["a:b (no a-b/summary.json)"]);
  });

  it("skips excepted and test zones", () => {
    expect(findCohesionViolations(zones, read, { exceptions: new Map([["loose", "why"]]) }).violations).toEqual([]);
    expect(findCohesionViolations(zones, read, { types: { loose: "test" } }).violations).toEqual([]);
  });

  it("reports stale cohesion exceptions", () => {
    const exceptions = new Map([["loose", ""], ["tight", ""], ["tiny", ""], ["gone", ""]]);
    expect(staleCohesionExceptions(zones, read, exceptions)).toEqual([
      "tight (cohesion 0.8 now meets threshold)",
      "tiny (zone has 2 files; auto-skipped by size threshold)",
      "gone",
    ]);
  });
});

describe("pinsToMissingZones", () => {
  it("reports a pin to a zone that zones.json does not have", () => {
    const pins = { "packages/rex/src/a.ts": "rex-cli", "packages/core/x.js": "core" };
    expect(pinsToMissingZones([REX_CLI], pins)).toEqual(["packages/core/x.js → core"]);
  });
});

describe("zoneFolderName", () => {
  it("takes the last id segment with ':' as '-'", () => {
    expect(zoneFolderName("web/viewer:hooks")).toBe("viewer-hooks");
  });
});
