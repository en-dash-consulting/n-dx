/**
 * `sourcevision needs-work` prints the needs-work set the dashboard serves at
 * `/api/sv/needs-work`: `ndx export` spawns `needs-work --json` to pre-render
 * the static dashboard's copy, so `--json` must answer exactly what
 * `deriveNeedsWork` does for the same zones.json.
 *
 * @see src/cli/commands/needs-work.ts
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtemp, rm, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { cmdNeedsWork, loadNeedsWork } from "../../../src/cli/commands/needs-work.js";
import { deriveNeedsWork } from "../../../src/analyzers/needs-work.js";
import { DATA_FILES } from "../../../src/schema/data-files.js";
import { CLIError } from "../../../src/cli/errors.js";
import type { Zones } from "../../../src/schema/v1.js";

const zone = (id: string, cohesion: number, coupling: number) =>
  ({ id, name: id, description: "", files: [`src/${id}/a.ts`], entryPoints: [], cohesion, coupling });

const ZONES = {
  zones: [zone("loose", 0.2, 0.1), zone("admin", 0.9, 0.1), zone("healthy", 0.9, 0.1)],
  crossings: [],
  unzoned: [],
  findings: [
    { type: "anti-pattern", pass: 1, scope: "admin", severity: "critical", text: "admin is broken" },
    { type: "suggestion", pass: 4, scope: "healthy", severity: "info", text: "Consider a README" },
  ],
} as unknown as Zones;

describe("sourcevision needs-work", () => {
  let dir: string;
  let log: ReturnType<typeof vi.spyOn>;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "sv-needs-work-"));
    log = vi.spyOn(console, "log").mockImplementation(() => {});
  });

  afterEach(async () => {
    log.mockRestore();
    await rm(dir, { recursive: true, force: true });
  });

  async function writeZones(text: string): Promise<void> {
    await mkdir(join(dir, ".sourcevision"), { recursive: true });
    await writeFile(join(dir, ".sourcevision", DATA_FILES.zones), text);
  }

  it("--json prints deriveNeedsWork's answer for the analysis", async () => {
    await writeZones(JSON.stringify(ZONES));
    cmdNeedsWork(dir, { json: true });
    expect(log).toHaveBeenCalledTimes(1);
    const printed = JSON.parse(String(log.mock.calls[0]![0]));
    expect(printed).toEqual(JSON.parse(JSON.stringify(deriveNeedsWork(ZONES))));
    expect(Object.keys(printed.zones).sort()).toEqual(["admin", "loose"]);
  });

  it("reads the manifest's run mode for a zones.json older than enrichmentMode", async () => {
    const old = { ...ZONES, enrichmentPass: 1 } as Zones;
    await writeZones(JSON.stringify(old));
    expect(loadNeedsWork(dir).gated.map((g) => g.gate)).toEqual(["problems", "suggestions", "architecture"]);
    await writeFile(join(dir, ".sourcevision", DATA_FILES.manifest), JSON.stringify({ lastAnalysis: { mode: "cascade" } }));
    expect(loadNeedsWork(dir)).toEqual(deriveNeedsWork(old, { manifest: { lastAnalysis: { mode: "cascade" } } }));
    expect(loadNeedsWork(dir).gated).toEqual([]);
  });

  it("refuses, naming analyze, when there is no zones.json", () => {
    expect(() => loadNeedsWork(dir)).toThrow(CLIError);
    expect(() => loadNeedsWork(dir)).toThrow(/No zones found/);
  });

  it("refuses a zones.json that is not JSON rather than printing an empty set", async () => {
    await writeZones("{ half-written");
    expect(() => loadNeedsWork(dir)).toThrow(/Could not read/);
  });
});
