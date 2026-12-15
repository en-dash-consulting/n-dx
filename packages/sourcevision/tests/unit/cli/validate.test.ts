import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { cmdValidate } from "../../../src/cli/commands/validate.js";
import { DATA_FILES } from "../../../src/schema/data-files.js";
import { TESTS_MAP_SCHEMA_VERSION } from "../../../src/schema/index.js";
import type { TestsMap } from "../../../src/schema/index.js";

const testsMap = (): TestsMap => ({
  schemaVersion: TESTS_MAP_SCHEMA_VERSION,
  summary: { testFiles: 0, sourceFiles: 1, sourceFilesReached: 0, byTier: { unit: 0, integration: 0, e2e: 0, unknown: 0 }, pairsByDepth: {} },
  tests: [],
  sources: [{
    path: "src/a.ts",
    testedBy: [],
    reach: { byDepth: {}, byTier: { unit: 0, integration: 0, e2e: 0, unknown: 0 }, total: 0 },
    exportedFunctions: 0,
    untestedExports: [],
  }],
});

let projectDir: string;
let output: string[];

beforeEach(() => {
  projectDir = mkdtempSync(join(tmpdir(), "sv-validate-"));
  mkdirSync(join(projectDir, ".sourcevision"));
  output = [];
  vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => { output.push(args.join(" ")); });
  vi.spyOn(process, "exit").mockImplementation(((code?: number) => {
    throw new Error(`exit ${code}`);
  }) as typeof process.exit);
});

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(projectDir, { recursive: true, force: true });
});

function writeTestsMap(data: unknown): void {
  writeFileSync(join(projectDir, ".sourcevision", DATA_FILES.tests), JSON.stringify(data));
}

describe("sourcevision validate on tests.json", () => {
  it("passes a valid tests.json", () => {
    writeTestsMap(testsMap());

    cmdValidate(projectDir);

    expect(output.some((line) => line.includes("[pass]") && line.includes("tests.json"))).toBe(true);
  });

  it("fails a tests.json whose testedBy depth is a string", () => {
    const map = testsMap();
    map.sources[0].testedBy = [{ test: "tests/unit/a.test.ts", tier: "unit", depth: "1" as unknown as number }];
    writeTestsMap(map);

    expect(() => cmdValidate(projectDir)).toThrow("exit 1");
    expect(output.some((line) => line.includes("[fail]") && line.includes("tests.json"))).toBe(true);
  });

  it("skips tests.json when the analysis has not written it", () => {
    cmdValidate(projectDir);

    expect(output.some((line) => line.includes("[skip]") && line.includes("tests.json"))).toBe(true);
  });
});
