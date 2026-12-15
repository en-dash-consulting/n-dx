/**
 * `sv analyze --fast` is static-only: with a TypeSafe key available, it sends
 * no Jev request and makes no model call in any phase, and it leaves no
 * `claude_commands.log` behind (the `rex` reads behind pr-markdown.md are not
 * vendor-CLI calls). Invented fixture; `fetch` is stubbed, so nothing leaves
 * the machine even if the gate regresses.
 */

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { cmdAnalyze } from "../../src/cli/commands/analyze.js";
import {
  PhaseError,
  PhasePrerequsiteError,
  runTestsPhase,
  type AnalyzeContext,
} from "../../src/cli/commands/analyze-phases.js";
import { readAnalyzeProgress } from "../../src/analyzers/analyze-progress.js";
import { validateModule } from "../../src/schema/validate.js";
import type { Finding, TestsMap } from "../../src/schema/index.js";

/** Set to make the tests-map step throw, as any analyzer failure would. */
const testsMapFails = vi.hoisted(() => ({ value: false }));
vi.mock("../../src/analyzers/tests-map.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/analyzers/tests-map.js")>();
  return {
    ...actual,
    buildTestsMap: (...args: Parameters<typeof actual.buildTestsMap>) => {
      if (testsMapFails.value) throw new Error("tests map exploded");
      return actual.buildTestsMap(...args);
    },
  };
});
/** Set to make the call graph step throw. */
const callGraphFails = vi.hoisted(() => ({ value: false }));
vi.mock("../../src/analyzers/callgraph.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/analyzers/callgraph.js")>();
  return {
    ...actual,
    analyzeCallGraph: (...args: Parameters<typeof actual.analyzeCallGraph>) => {
      if (callGraphFails.value) throw new Error("call graph exploded");
      return actual.analyzeCallGraph(...args);
    },
  };
});
import { getJudgmentRoute, isStaticOnly, setStaticOnly } from "../../src/analyzers/claude-client.js";
import { snapshotRunLedger } from "../../src/analyzers/run-ledger.js";

let dir: string | undefined;
afterEach(() => {
  setStaticOnly(false);
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

function project(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "sv-fast-static-"));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

/** Two clusters of importing files, so zones, crossings and findings exist to judge. */
const FILES: Record<string, string> = {
  "package.json": JSON.stringify({ name: "fast-static-probe", version: "1.0.0" }),
  "src/billing/invoice.ts": 'import { tax } from "./tax.js";\nimport { user } from "../accounts/user.js";\nexport const invoice = () => tax() + user();\n',
  "src/billing/tax.ts": 'import { rate } from "./rate.js";\nexport const tax = () => rate();\n',
  "src/billing/rate.ts": "export const rate = () => 0.2;\n",
  "src/accounts/user.ts": 'import { session } from "./session.js";\nexport const user = () => session();\n',
  "src/accounts/session.ts": 'import { invoice } from "../billing/invoice.js";\nexport const session = () => (invoice ? 1 : 0);\n',
  "src/index.ts": 'import { invoice } from "./billing/invoice.js";\nimport { user } from "./accounts/user.js";\nexport default [invoice, user];\n',
  // One test per tier, a helper holding a behaviour and a mocked module, for tests.json.
  "tests/unit/tax.test.ts": [
    'import { execSync } from "node:child_process";',
    'import { expect, it, vi } from "vitest";',
    'import { tax } from "../../src/billing/tax.js";',
    'vi.mock("node:child_process");',
    'it("taxes", () => { execSync("true"); expect(tax()).toBe(0.2); });',
    "",
  ].join("\n"),
  "tests/integration/invoice.test.ts": [
    'import { setTimeout } from "node:timers/promises";',
    'import { expect, it } from "vitest";',
    'import { invoice } from "../../src/billing/invoice.js";',
    'import { startServer } from "../helpers/server.js";',
    'it("invoices", async () => { await startServer(); await setTimeout(5); expect(invoice()).toBeGreaterThan(0); });',
    "",
  ].join("\n"),
  "tests/helpers/server.ts": [
    'import { createServer } from "node:http";',
    'import { session } from "../../src/accounts/session.js";',
    "export async function startServer() {",
    "  const server = createServer(() => session());",
    "  await new Promise<void>((resolve) => server.listen(0, resolve));",
    "  return server;",
    "}",
    "",
  ].join("\n"),
  "tests/e2e/cli.test.ts": [
    'import { spawnSync } from "node:child_process";',
    'import { expect, it } from "vitest";',
    'it("runs", () => { expect(spawnSync("node", ["-v"]).status).toBe(0); expect(Date.now()).toBeGreaterThan(0); });',
    "",
  ].join("\n"),
};

describe("sv analyze --fast", () => {
  it("makes no Jev request or model call with a judgment route available, and writes no CLI log", async () => {
    dir = project(FILES);
    const logPath = join(dir, "claude_commands.log");
    vi.stubEnv("TYPESAFE_API_KEY", "tsk_test");
    vi.stubEnv("NDX_CLI_LOG", "1");
    vi.stubEnv("NDX_CLI_LOG_PATH", logPath);
    const fetchSpy = vi.fn(async () => new Response("{}", { status: 500 }));
    vi.stubGlobal("fetch", fetchSpy);

    // The key is live: without --fast, judgment routes resolve.
    expect(getJudgmentRoute("finding.judge")).toBe("typesafe");

    await cmdAnalyze(dir, ["--fast"]);

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(snapshotRunLedger().llm.byTaskClass).toEqual({});
    expect(existsSync(logPath)).toBe(false);
    expect(isStaticOnly()).toBe(true);
    expect(existsSync(join(dir, ".sourcevision", "pr-markdown.md"))).toBe(true);
    // The tests map is part of the static run, so the no-call assertions above cover it.
    expect(existsSync(join(dir, ".sourcevision", "tests.json"))).toBe(true);
  }, 60_000);
});

describe("sv analyze --fast: tests.json", () => {
  const testsJson = (root: string) => join(root, ".sourcevision", "tests.json");

  it("maps each test's tier, reach with depth and behaviours, and each source's tests; valid and byte-stable", async () => {
    dir = project(FILES);
    await cmdAnalyze(dir, ["--fast"]);
    const first = readFileSync(testsJson(dir), "utf-8");
    const map = JSON.parse(first) as TestsMap;
    expect(validateModule("tests", map).ok).toBe(true);

    // The helper is not a test of its own.
    expect(map.tests.map((t) => [t.path, t.tier])).toEqual([
      ["tests/e2e/cli.test.ts", "e2e"],
      ["tests/integration/invoice.test.ts", "integration"],
      ["tests/unit/tax.test.ts", "unit"],
    ]);
    const [e2e, integration, unit] = map.tests;

    // Files list depth 1 only; deeper reach is counted.
    expect(unit.reaches.files).toEqual([{ path: "src/billing/tax.ts", depth: 1 }]);
    expect(unit.reaches.byDepth).toEqual({ "1": 1, "2": 1 });
    expect(unit.reaches.functions).toEqual([{ file: "src/billing/tax.ts", name: "tax" }]);
    expect(unit.behaviors).toEqual([
      { kind: "spawn", file: "tests/unit/tax.test.ts", line: 5, callee: "execSync", source: "builtin", mocked: true },
    ]);

    // The helper hop is free: session.ts sits at depth 1 through tests/helpers/server.ts.
    expect(integration.reaches.files).toContainEqual({ path: "src/accounts/session.ts", depth: 1 });
    expect(integration.reaches.files).toContainEqual({ path: "src/billing/invoice.ts", depth: 1 });
    expect(integration.behaviors).toEqual([
      { kind: "bind", file: "tests/helpers/server.ts", line: 4, callee: "createServer", source: "builtin", mocked: false },
      { kind: "bind", file: "tests/helpers/server.ts", line: 5, callee: "server.listen", source: "builtin", mocked: false },
      { kind: "sleep", file: "tests/integration/invoice.test.ts", line: 5, callee: "setTimeout", source: "builtin", mocked: false, beforeAssertion: true },
    ]);

    expect(e2e.reaches.files).toEqual([]);
    expect(e2e.behaviors.map((b) => [b.kind, b.callee, b.mocked, b.asserted])).toEqual([["spawn", "spawnSync", false, undefined], ["wall-clock", "Date.now", false, true]]);

    // One compact line per tests[] and sources[] entry.
    const entryLines = first.split("\n").filter((l) => l.startsWith('    {"path":'));
    expect(entryLines).toHaveLength(map.tests.length + map.sources.length);

    const sources = new Map(map.sources.map((s) => [s.path, s]));
    // No direct test: testedBy holds the minimum-depth tests; reach counts them all.
    expect(sources.get("src/billing/rate.ts")).toMatchObject({
      testedBy: [{ test: "tests/unit/tax.test.ts", tier: "unit", depth: 2 }],
      reach: { byDepth: { "2": 1, "3": 1 }, byTier: { unit: 1, integration: 1, e2e: 0, unknown: 0 }, total: 2 },
    });
    expect(sources.get("src/index.ts")).toMatchObject({ testedBy: [], reach: { byDepth: {}, total: 0 } });
    expect(sources.get("src/billing/tax.ts")!.untestedExports).toEqual([]);
    expect(map.summary).toMatchObject({ testFiles: 3, byTier: { unit: 1, integration: 1, e2e: 1, unknown: 0 } });
    // Pair counts by depth cover the whole closure: they add up to every source's reach.
    const pairs = Object.values(map.summary.pairsByDepth).reduce((a, b) => a + b, 0);
    expect(pairs).toBe(map.sources.reduce((n, s) => n + s.reach.total, 0));
    expect(map.summary.pairsByDepth["1"]).toBeGreaterThan(0);

    await cmdAnalyze(dir, ["--fast"]);
    expect(readFileSync(testsJson(dir), "utf-8")).toBe(first);
  }, 120_000);

  it("reports untested and indirectly reached source in zones.json, replacing them on a re-run", async () => {
    dir = project({ ...FILES, "src/billing/refund.ts": "export function refund() { return 1; }\nexport function void_() { return 0; }\n" });
    const zonesPath = join(dir, ".sourcevision", "zones.json");
    const testsFindings = () =>
      (JSON.parse(readFileSync(zonesPath, "utf-8")).findings as Finding[])
        .filter((f) => f.pass === 0 && /^(Untested|Reached only indirectly|Candidate redundant tests|Tier coverage)/.test(f.text));

    await cmdAnalyze(dir, ["--fast"]);
    const first = testsFindings();
    const untested = first.filter((f) => f.text.startsWith("Untested:"));
    expect(untested).toEqual([expect.objectContaining({
      text: "Untested: src/billing/refund.ts exports 2 functions no test reaches (refund, void_)",
      severity: "warning",
      category: "tests",
      anchors: [{ file: "src/billing/refund.ts", symbol: "refund" }, { file: "src/billing/refund.ts", symbol: "void_" }],
    })]);
    expect(first.every((f) => f.category === "tests")).toBe(true);
    // tests.json states the untested total the findings are drawn from.
    expect((JSON.parse(readFileSync(testsJson(dir), "utf-8")) as TestsMap).summary.untestedSourceFiles).toBe(untested.length);
    // rate.ts is reached only through tax.ts: counted, not reported untested.
    const indirect = first.filter((f) => f.text.startsWith("Reached only indirectly:"));
    expect(indirect.flatMap((f) => f.related)).toContain("src/billing/rate.ts");
    expect(indirect.every((f) => f.severity === "info")).toBe(true);

    await cmdAnalyze(dir, ["--fast"]);
    expect(testsFindings()).toEqual(first);
  }, 120_000);

  it("warns, finishes the run and leaves no stale tests.json when the step fails", async () => {
    dir = project(FILES);
    await cmdAnalyze(dir, ["--fast"]);
    expect(existsSync(testsJson(dir))).toBe(true);

    testsMapFails.value = true;
    try {
      await cmdAnalyze(dir, ["--fast"]);
    } finally {
      testsMapFails.value = false;
    }

    // The run finished every later step, noted the failure and removed the old file.
    expect(existsSync(testsJson(dir))).toBe(false);
    expect(existsSync(join(dir, ".sourcevision", "pr-markdown.md"))).toBe(true);
    const progress = readAnalyzeProgress(join(dir, ".sourcevision"))!;
    expect(progress.error).toBe("Phase 7 failed: tests map exploded");
    expect(progress.phases.find((p) => p.name === "tests")).toMatchObject({ outcome: "failed" });
    const manifest = JSON.parse(readFileSync(join(dir, ".sourcevision", "manifest.json"), "utf-8"));
    expect(manifest.modules.tests).toMatchObject({ status: "error", error: "tests map exploded" });
    expect(manifest.modules.callgraph.status).toBe("complete");
  }, 120_000);

  it("removes tests.json when the call graph step fails, and the next run rebuilds both to match a full run", async () => {
    dir = project(FILES);
    const sv = join(dir, ".sourcevision");
    const read = (name: string) => readFileSync(join(sv, name), "utf-8");
    await cmdAnalyze(dir, ["--fast"]);
    const oldCallGraph = read("callgraph.json");

    // The unit test now also calls rate(): a new import and a new call.
    writeFileSync(join(dir, "tests/unit/tax.test.ts"), FILES["tests/unit/tax.test.ts"].replace(
      'it("taxes"',
      'import { rate } from "../../src/billing/rate.js";\nit("rates", () => expect(rate()).toBe(0.2));\nit("taxes"',
    ));
    callGraphFails.value = true;
    try {
      await cmdAnalyze(dir, ["--fast"]);
    } finally {
      callGraphFails.value = false;
    }
    expect(existsSync(testsJson(dir))).toBe(false);
    expect(existsSync(join(sv, "pr-markdown.md"))).toBe(true);
    // Other tools read callgraph.json: the old one stays until a run replaces it.
    expect(read("callgraph.json")).toBe(oldCallGraph);
    const progress = readAnalyzeProgress(sv)!;
    expect(progress.phases.find((p) => p.name === "callgraph")).toMatchObject({ outcome: "failed" });
    expect(progress.phases.find((p) => p.name === "tests")).toMatchObject({ outcome: "failed" });

    // Nothing changed since: the inventory is current, yet the call graph is rebuilt.
    await cmdAnalyze(dir, ["--fast"]);
    const callGraph = read("callgraph.json");
    const tests = read("tests.json");
    expect((JSON.parse(tests) as TestsMap).tests.find((t) => t.path === "tests/unit/tax.test.ts")!.reaches.functions)
      .toContainEqual({ file: "src/billing/rate.ts", name: "rate" });

    await cmdAnalyze(dir, ["--fast", "--full"]);
    expect(callGraph).toBe(read("callgraph.json"));
    expect(tests).toBe(read("tests.json"));
  }, 180_000);

  it("fails as an ordinary phase error, removing the old tests.json, when callgraph.json is missing", async () => {
    const absDir = (dir = mkdtempSync(join(tmpdir(), "sv-tests-phase-")));
    const svDir = join(absDir, ".sourcevision");
    mkdirSync(svDir);
    writeFileSync(join(svDir, "inventory.json"), JSON.stringify({ files: [], summary: {} }));
    writeFileSync(join(svDir, "imports.json"), JSON.stringify({ edges: [], external: [], summary: {} }));
    writeFileSync(join(svDir, "tests.json"), "{}");
    const ctx = { absDir, svDir, fullMode: false, fastMode: true, narrate: false, wait: false, tokenUsage: {}, inventoryResult: null } as unknown as AnalyzeContext;

    // A PhasePrerequsiteError would stop a full run; a PhaseError only warns for a non-critical phase.
    const err = await runTestsPhase(ctx).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PhaseError);
    expect(err).not.toBeInstanceOf(PhasePrerequsiteError);
    expect(existsSync(join(svDir, "tests.json"))).toBe(false);
  });
});
