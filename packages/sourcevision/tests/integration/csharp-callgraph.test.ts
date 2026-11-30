/**
 * The call graph covers C#: the analyze phase writes .cs functions and call
 * edges to callgraph.json, resolves callees through the C# import edges, and
 * the god-function finding fires on a .NET project's god method while a
 * focused class stays unflagged. Fixture: tests/fixtures/csharp-god-method.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { generateCallGraphFindings } from "../../src/analyzers/callgraph-findings.js";
import { runCallGraphPhase, runImportsPhase, runInventoryPhase, type AnalyzeContext } from "../../src/cli/commands/analyze-phases.js";
import { cmdInit } from "../../src/cli/commands/init.js";
import { emptyAnalyzeTokenUsage } from "../../src/cli/sourcevision-core.js";
import { resolveSourcevisionPaths } from "../../src/paths.js";
import type { CallGraph, Inventory } from "../../src/schema/v1.js";

const FIXTURE = join(import.meta.dirname, "../fixtures/csharp-god-method");
const PROCESSOR = "src/Shop/Orders/OrderProcessor.cs";
const FORMATTER = "src/Shop/Reports/ReportFormatter.cs";

let project: string | undefined;

afterEach(() => {
  vi.restoreAllMocks();
  if (project) rmSync(project, { recursive: true, force: true });
  project = undefined;
});

/** Analyze the fixture, with `extra` files (path → content) written over it. */
async function analyze(extra: Record<string, string> = {}): Promise<{ callGraph: CallGraph; inventory: Inventory }> {
  project = mkdtempSync(join(tmpdir(), "sv-cs-callgraph-"));
  cpSync(FIXTURE, project, { recursive: true });
  for (const [path, content] of Object.entries(extra)) {
    mkdirSync(dirname(join(project, path)), { recursive: true });
    writeFileSync(join(project, path), content);
  }
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  cmdInit(project);
  const ctx: AnalyzeContext = {
    absDir: project,
    svDir: resolveSourcevisionPaths(project).svDir,
    fullMode: true,
    fastMode: true,
    narrate: false,
    wait: false,
    tokenUsage: emptyAnalyzeTokenUsage(),
    inventoryResult: null,
  };
  await runInventoryPhase(ctx);
  await runImportsPhase(ctx);
  await runCallGraphPhase(ctx);
  const read = <T>(file: string) => JSON.parse(readFileSync(join(ctx.svDir, file), "utf-8")) as T;
  return { callGraph: read<CallGraph>("callgraph.json"), inventory: read<Inventory>("inventory.json") };
}

describe("call graph on a C# project", () => {
  it("writes .cs functions and call edges to callgraph.json", async () => {
    const { callGraph } = await analyze();

    const names = callGraph.functions.filter((f) => f.file === PROCESSOR).map((f) => f.qualifiedName);
    expect(names).toContain("OrderProcessor.constructor");
    expect(names).toContain("OrderProcessor.Process");
    expect(names).toContain("OrderProcessor.Cleanup");
    expect(callGraph.functions.some((f) => f.file === "src/Shop/Stock/Inventory.cs" && f.qualifiedName === "IInventory.Reserve")).toBe(true);

    const fromProcess = callGraph.edges.filter((e) => e.callerFile === PROCESSOR && e.caller === "OrderProcessor.Process");
    const target = (callee: string) => fromProcess.find((e) => e.callee === callee)?.calleeFile;
    expect(target("EnsureId")).toBe(PROCESSOR);
    expect(target("Pricing.Tax")).toBe("src/Shop/Billing/Pricing.cs");
    expect(target("_inventory.Reserve")).toBe("src/Shop/Stock/Inventory.cs");
    expect(target("_mailer.Send")).toBe("src/Shop/Notifications/Mailer.cs");
    // `new InvalidOperationException(…)` is a constructor call, not an edge.
    expect(fromProcess.some((e) => e.callee.includes("InvalidOperationException"))).toBe(false);

    expect(callGraph.summary.filesWithCalls).toBeGreaterThanOrEqual(4);
  });

  it("places a call on a partial type in the part that declares the member", async () => {
    // `Pricing.Rates.cs` sorts before `Pricing.cs`, so a one-file-per-name
    // map kept only `Pricing.cs` and sent `Pricing.Rate` there.
    const { callGraph } = await analyze({
      "src/Shop/Billing/Pricing.cs": "namespace Shop.Billing;\npublic static partial class Pricing\n{\n    public static decimal Tax(decimal a) => a;\n}\n",
      "src/Shop/Billing/Pricing.Rates.cs": "namespace Shop.Billing;\npublic static partial class Pricing\n{\n    public static decimal Rate(decimal a) => a;\n}\n",
      "src/Shop/Orders/Invoice.cs": "using Shop.Billing;\nnamespace Shop.Orders;\npublic class Invoice\n{\n    public decimal Total(decimal a) => Pricing.Tax(a) + Pricing.Rate(a);\n}\n",
    });
    const fromTotal = callGraph.edges.filter((e) => e.callerFile === "src/Shop/Orders/Invoice.cs");
    const target = (callee: string) => fromTotal.find((e) => e.callee === callee)?.calleeFile;
    expect(target("Pricing.Tax")).toBe("src/Shop/Billing/Pricing.cs");
    expect(target("Pricing.Rate")).toBe("src/Shop/Billing/Pricing.Rates.cs");
  });

  it("places a bare or this. call in the part of its own partial type that declares the member", async () => {
    const SERVICE = "src/Shop/Orders/OrderService.cs";
    const { callGraph } = await analyze({
      [SERVICE]: "namespace Shop.Orders;\npublic partial class OrderService\n{\n    public void Place() { Validate(); this.Validate(); Audit(); ToString(); }\n}\n",
      "src/Shop/Orders/OrderService.Validation.cs": "namespace Shop.Orders;\npublic partial class OrderService\n{\n    private void Validate() { }\n}\n",
      "src/Shop/Orders/OrderService.Audit.cs": "namespace Shop.Orders;\npublic partial class OrderService\n{\n    private void Audit() { }\n}\n",
    });
    const fromPlace = callGraph.edges.filter((e) => e.callerFile === SERVICE && e.caller === "OrderService.Place");
    expect(fromPlace.map((e) => `${e.callee} ${e.calleeFile}`)).toEqual([
      "Validate src/Shop/Orders/OrderService.Validation.cs",
      "this.Validate src/Shop/Orders/OrderService.Validation.cs",
      "Audit src/Shop/Orders/OrderService.Audit.cs",
      // Inherited: no part declares it, so it is not guessed.
      "ToString null",
    ]);
  });

  it("reports the god method and leaves the focused class alone", async () => {
    const { callGraph, inventory } = await analyze();
    const gods = generateCallGraphFindings(callGraph, { inventory })
      .filter((f) => f.text.startsWith("God function:"));

    expect(gods.map((f) => f.text)).toEqual([
      `God function: OrderProcessor.Process in ${PROCESSOR} calls 33 unique functions — consider decomposing into smaller, focused functions`,
    ]);
    expect(gods.some((f) => f.related?.includes(FORMATTER))).toBe(false);
  });
});
