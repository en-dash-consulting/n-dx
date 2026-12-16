import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { cmdValidate } from "../../../src/cli/commands/validate.js";
import { DATA_FILES } from "../../../src/schema/data-files.js";
import { SCHEMA_VERSION } from "../../../src/schema/index.js";
import type { TestsMap } from "../../../src/schema/index.js";

const testsMap = (): TestsMap => ({
  schemaVersion: SCHEMA_VERSION,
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

  it("passes a tests.json with importOnly, loopback, fixture and fixtureTestFiles, under the same schema version", () => {
    const map = testsMap();
    map.summary.fixtureTestFiles = 1;
    map.tests = [{
      path: "tests/fixtures/app/tests/unit/s.test.ts",
      tier: "unit",
      tierSource: "path",
      reaches: { files: [], byDepth: {}, functions: [] },
      behaviors: [
        { kind: "spawn", file: "tests/helpers/h.ts", line: 3, callee: "spawn", source: "builtin", importOnly: true },
        { kind: "network", file: "tests/helpers/h.ts", line: 4, callee: "fetch", source: "builtin", mocked: false, loopback: true },
      ],
      fixture: true,
    }];
    writeTestsMap(map);

    cmdValidate(projectDir);

    expect(SCHEMA_VERSION).toBe("1.0.0");
    expect(output.some((line) => line.includes("[pass]") && line.includes("tests.json"))).toBe(true);
  });

  it("fails a tests.json whose importOnly is false", () => {
    const map = testsMap();
    map.tests = [{
      path: "tests/unit/a.test.ts",
      tier: "unit",
      tierSource: "path",
      reaches: { files: [], byDepth: {}, functions: [] },
      behaviors: [{ kind: "spawn", file: "tests/unit/a.test.ts", line: 1, callee: "spawn", source: "builtin", importOnly: false as unknown as true }],
    }];
    writeTestsMap(map);

    expect(() => cmdValidate(projectDir)).toThrow("exit 1");
  });

  type Behavior = TestsMap["tests"][number]["behaviors"][number];
  const unitTest = (behaviors: Behavior[], extra: Partial<TestsMap["tests"][number]> = {}): TestsMap["tests"][number] => ({
    path: "tests/unit/a.test.ts",
    tier: "unit",
    tierSource: "path",
    reaches: { files: [], byDepth: {}, functions: [] },
    behaviors,
    ...extra,
  });

  it.each<[string, Behavior]>([
    ["loopback is false", { kind: "network", file: "tests/unit/a.test.ts", line: 1, callee: "fetch", source: "builtin", mocked: false, loopback: false as unknown as true }],
    ["importOnly is true with mocked false", { kind: "spawn", file: "tests/unit/a.test.ts", line: 1, callee: "spawn", source: "builtin", mocked: false, importOnly: true }],
    ["loopback is true on a spawn", { kind: "spawn", file: "tests/unit/a.test.ts", line: 1, callee: "spawn", source: "builtin", mocked: false, loopback: true }],
  ])("fails a tests.json whose behavior's %s", (_name, behavior) => {
    const map = testsMap();
    map.tests = [unitTest([behavior])];
    writeTestsMap(map);

    expect(() => cmdValidate(projectDir)).toThrow("exit 1");
  });

  it("fails a tests.json whose fixture is false", () => {
    const map = testsMap();
    map.tests = [unitTest([], { fixture: false as unknown as true })];
    writeTestsMap(map);

    expect(() => cmdValidate(projectDir)).toThrow("exit 1");
  });

  it("fails a tests.json whose summary.fixtureTestFiles is 0", () => {
    const map = testsMap();
    map.summary.fixtureTestFiles = 0;
    writeTestsMap(map);

    expect(() => cmdValidate(projectDir)).toThrow("exit 1");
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
