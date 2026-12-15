/**
 * A Python test's behaviours reach tests.json from the Python pack's
 * `testBehaviors` facts: the imports phase's one pack call collects them,
 * `collectTestBehaviors` takes them as it takes any pack's, and
 * `buildTestsMap` records them with `source: "pack"`, beside the JS/TS
 * builtin facts. sourcevision holds no Python pattern. Skips when the Python
 * grammar is not built.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { pythonConfig } from "@n-dx/lang-kit";
import { analyzeImports } from "../../src/analyzers/imports.js";
import { analyzeInventory } from "../../src/analyzers/inventory.js";
import type { PackFrameworkFact } from "../../src/analyzers/pack-framework-facts.js";
import { packFrameworkFactsOf } from "../../src/analyzers/pack-imports.js";
import { buildTestsMap, collectTestBehaviors } from "../../src/analyzers/tests-map.js";
import { KNOWN_PACKS } from "../../src/language/pack-loader.js";
import type { CallGraph, Inventory } from "../../src/schema/v1.js";
import { skipUnlessPackRuns } from "../helpers/workspace-pack.js";

const PYTHON = KNOWN_PACKS.find((p) => p.id === "python")!;

const FILES: Record<string, string> = {
  "pyproject.toml": '[project]\nname = "shop"\n',
  "shop/__init__.py": "",
  "shop/cart.py": "def total(items):\n    return sum(items)\n",
  "tests/unit/test_cart.py":
    "import subprocess\nimport time\n\nfrom shop.cart import total\n\n\n" +
    'def test_total():\n    subprocess.run(["ls"])\n    time.sleep(1)\n    assert total([1, 2]) == 3\n',
};

const NO_CALLS: CallGraph = { functions: [], edges: [], summary: {} as CallGraph["summary"] };

describe("Python test behaviours in tests.json", () => {
  let dir: string;
  let inventory: Inventory;

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "sv-python-test-behaviors-"));
    for (const [path, text] of Object.entries(FILES)) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), text);
    }
    inventory = await analyzeInventory(dir, { languageConfig: pythonConfig });
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("records a unit test's spawn and sleep with source pack", async (ctx) => {
    await skipUnlessPackRuns(ctx, "python");
    const packFacts: PackFrameworkFact[] = [];
    const imports = await analyzeImports(dir, inventory, {
      language: "python",
      // As the analyze command collects them (analyze-phases.ts).
      packs: { packs: [PYTHON], warn: () => {}, framework: (facts, asked) => packFacts.push(...packFrameworkFactsOf(facts, asked)) },
    });
    expect(packFacts.find((f) => f.path === "tests/unit/test_cart.py")?.asked).toContain("testBehaviors");

    const behaviors = await collectTestBehaviors(dir, inventory.files, packFacts);
    expect(behaviors.get("tests/unit/test_cart.py")?.source).toBe("pack");

    const map = buildTestsMap({ files: inventory.files, imports, callGraph: NO_CALLS, behaviors });
    const test = map.tests.find((t) => t.path === "tests/unit/test_cart.py");
    expect(test?.tier).toBe("unit");
    expect(test?.reaches.files).toEqual([{ path: "shop/cart.py", depth: 1 }]);
    expect(test?.behaviors).toEqual([
      { kind: "spawn", file: "tests/unit/test_cart.py", line: 8, callee: "subprocess.run", source: "pack" },
      { kind: "sleep", file: "tests/unit/test_cart.py", line: 9, callee: "time.sleep", source: "pack" },
    ]);
  });
});
