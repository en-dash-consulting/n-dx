import { describe, it, expect } from "vitest";
import { isTestSupportFile, zoneType } from "../helpers/zone-type.js";

describe("zoneType", () => {
  it("treats a zone of only test files as a test zone whatever its id", () => {
    const zone = {
      id: "tests-2",
      files: [
        "tests/e2e/cli-dev.test.js",
        "tests/fixtures/no-network/loopback.mjs",
        "tests/hermetic-harness.mjs",
        "packages/web/src/viewer/foo.spec.ts",
      ],
    };
    expect(zoneType(zone, {})).toBe("test");
    expect(zoneType({ ...zone, id: "core" }, {})).toBe("test");
  });

  it("never exempts a zone holding a production source file, even with a test-like id", () => {
    const zone = {
      id: "tests-helpers",
      files: ["tests/helpers/posix-shell.js", "packages/core/cli.js"],
    };
    expect(zoneType(zone, {})).toBeUndefined();
  });

  it("lets an explicit .n-dx.json type win over the pattern", () => {
    const testOnly = { id: "e2e", files: ["tests/e2e/a.test.js"] };
    expect(zoneType(testOnly, { e2e: "infrastructure" })).toBe("infrastructure");
    const production = { id: "scripts", files: ["scripts/build.mjs"] };
    expect(zoneType(production, { scripts: "infrastructure" })).toBe("infrastructure");
  });

  it("does not classify an empty or unknown zone", () => {
    expect(zoneType({ id: "pinned-only" }, {})).toBeUndefined();
    expect(zoneType({ id: "empty", files: [] }, {})).toBeUndefined();
  });
});

describe("isTestSupportFile", () => {
  it.each([
    "tests/unit-tier-guard.mjs",
    "packages/rex/tests/unit/store.test.ts",
    "packages/web/src/__tests__/x.ts",
    "packages/web/src/viewer/a.spec.tsx",
  ])("accepts %s", (p) => expect(isTestSupportFile(p)).toBe(true));

  it.each([
    "packages/core/cli.js",
    "packages/rex/src/store/latest.ts",
    "packages/web/vitest.config.ts",
    "scripts/run-all-tests.mjs",
    "packages/sourcevision/src/analyzers/test-detection.ts",
  ])("rejects %s", (p) => expect(isTestSupportFile(p)).toBe(false));
});
