/**
 * An analysis, said for somebody who does not know its words.
 *
 * @see src/server/app/code.ts
 */
import { describe, it, expect } from "vitest";
import { codeGap, composeCode, type Analysis } from "../../../../src/server/app/code.js";

const zone = (id: string, files: string[], more: Record<string, unknown> = {}) =>
  ({ id, name: id, description: "", files, entryPoints: [], cohesion: 1, coupling: 0, ...more });
const crossing = (from: string, fromZone: string, toZone: string) => ({ from, to: "x.ts", fromZone, toZone });
const finding = (text: string, more: Record<string, unknown> = {}) =>
  ({ type: "anti-pattern", pass: 0, scope: "global", severity: "warning", text, ...more });
const compose = (zones: unknown[], more: { crossings?: unknown[]; findings?: unknown[]; readiness?: unknown } = {}) => {
  const { nodes, edges, gaps, more: rest } = composeCode({
    zones: { zones, crossings: more.crossings ?? [], unzoned: [], findings: more.findings ?? [] },
    manifest: null, readiness: more.readiness ?? null,
  } as unknown as Analysis);
  return { of: (kind: string) => nodes.filter((n) => n.kind === kind), edges, gaps, more: rest };
};

const SHOP = [
  zone("pages", ["src/pages/cart.tsx", "src/pages/home.tsx"], { name: "Storefront", description: "The pages customers browse. Entry points cart.tsx." }),
  zone("pay", ["src/pay/a.ts", "src/pay/b.ts", "src/pay/c.ts"], { name: "Payments zone", description: "3 files, mostly utilities; entry points a.ts; imported by Tests." }),
  zone("data", ["src/data/db.ts"], { name: "Database access" }),
  zone("tests", ["tests/a.test.ts", "tests/helpers/b.ts"]),
];

describe("composeCode", () => {
  it("names each group and says what it is, leaving out those that are only tests", () => {
    const code = compose(SHOP).of("code");
    expect(code.map(({ id, label, one, files, tier, order }) => ({ id, label, one, files, tier, order }))).toEqual([
      { id: "code:pages", label: "Storefront", one: "The pages customers browse.", files: 2, tier: "seen", order: 0 },
      { id: "code:pay", label: "Files in pay", one: "3 files, mostly in the pay folder.", files: 3, tier: "underneath", order: 1 },
      { id: "code:data", label: "Database access", one: "1 file in the data folder.", files: 1, tier: "underneath", order: 2 },
    ]);
  });

  it("says once what relies on what, and never because of a test", () => {
    const { edges } = compose(SHOP, { crossings: [
      crossing("src/pages/cart.tsx", "pages", "pay"), crossing("src/pages/home.tsx", "pages", "pay"),
      crossing("src/pay/a.test.ts", "pay", "data"), crossing("tests/a.test.ts", "tests", "pay"),
    ] });
    expect(edges).toEqual([{ kind: "relies-on", from: "code:pages", to: "code:pay" }]);
  });

  it("sends at most 40 groups, the largest, and counts the rest", () => {
    const many = Array.from({ length: 45 }, (_, i) => zone(`z${i}`, Array.from({ length: i + 1 }, (_, n) => `src/z${i}/${n}.ts`)));
    const { of, more } = compose(many);
    expect(of("code")).toHaveLength(40);
    expect(Math.min(...of("code").map((c) => c.files as number))).toBe(6);
    expect(more).toEqual({ code: 5 });
  });

  it("says what is worth fixing, worst first, where it is, and what to do", () => {
    const { of, edges, more } = compose(SHOP, { findings: [
      finding("3 files import each other in a cycle: src/pay/a.ts → src/pay/b.ts → src/data/db.ts → src/pay/a.ts"),
      finding("God function: charge in src/pay/a.ts calls 95 unique functions — consider decomposing", { severity: "critical", related: ["src/pay/a.ts"] }),
      finding("\"Payments zone\" imports \"Database access\" on 1 edge(s) while the 4 edge(s) between them run the other way — x", { scope: "pay", related: ["data"] }),
      finding("Something new the analysis learned to say about zone pins"),
      finding("\"tests/helpers/b.ts\" exports 1 declaration(s) (b) that no file in the project imports", { scope: "tests" }),
      finding("God function: tiny in src/pay/a.ts calls 31 unique functions", { severity: "info" }),
    ] });
    expect(of("finding").map((f) => [f.label, f.weight, f.state])).toEqual([
      ["One function in a.ts does too much", "serious", "open"],
      ["a.ts, b.ts and db.ts rely on each other in a loop", "worth a look", "open"],
      ["“Files in pay” relies on “Database access” the wrong way around", "worth a look", "open"],
    ]);
    for (const f of of("finding")) {
      expect(`${f.why} ${f.fix}`).not.toMatch(/zone|—|src\//);
      expect(f.fix).toMatch(/\.$/);
    }
    const [, loop] = of("finding");
    expect(edges.filter((e) => e.kind === "found-in" && e.from === loop!.id).map((e) => e.to)).toEqual(["code:pay", "code:data"]);
    expect(more).toEqual({ finding: 2 });
  });

  it("keeps a finding's id while only its numbers change", () => {
    const id = (calls: number) => compose(SHOP, { findings: [finding(`God function: charge in src/pay/a.ts calls ${calls} unique functions`)] }).of("finding")[0]!.id;
    expect(id(95)).toBe(id(96));
  });

  it("tells two functions of one file apart", () => {
    const texts = ["God function: charge in src/pay/a.ts calls 40 unique functions", "God function: refund in src/pay/a.ts calls 35 unique functions",
      "Hub function: money in src/pay/b.ts is called from 30 files", "Hub function: cents in src/pay/b.ts is called from 25 files"];
    const { of, more } = compose(SHOP, { findings: texts.map((text) => finding(text)) });
    expect(new Set(of("finding").map((f) => f.id)).size).toBe(4);
    expect(of("finding").map((f) => /“(\w+)”/.exec(f.why as string)![1])).toEqual(["charge", "refund", "money", "cents"]);
    expect(more).toEqual({});
  });

  it("says what is in place for a release only when what the words claim was found", () => {
    const dimension = (score: number, gaps: string[] = []) => ({ score, evidence: [], gaps: gaps.map((summary) => ({ summary })) });
    const { of, gaps } = compose(SHOP, { readiness: { dimensions: {
      testing: dimension(90), ci: dimension(80), observability: dimension(70, ["Nothing reports errors or traces requests, so a failure has to be found by reading logs."]),
    } } });
    expect(of("check").map((c) => [c.label, c.inPlace])).toEqual([["Automatic tests", true], ["Checks run on every change", false], ["Error monitoring", false]]);
    expect(gaps).toEqual([]);
  });

  it("says so when the release checklist was never made", () => {
    expect(compose(SHOP)).toMatchObject({ gaps: [{ about: "code", said: "What this project has in place for a release is not known." }] });
    expect(compose([]).of("code")).toEqual([]);
  });

  it("tells code that was not analyzed from code that was not read yet and code that could not be read", () => {
    expect([codeGap(null), codeGap("not yet"), codeGap("failed")].map((g) => g.said)).toEqual([
      "This project's code has not been analyzed yet.", "The code has not been read yet.", "What is known about the code could not be read.",
    ]);
  });
});
