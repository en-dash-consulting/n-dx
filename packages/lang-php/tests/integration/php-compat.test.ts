/**
 * The version floor (`src/php-compat.ts`) through the pack entry, over
 * `php-compat`: one file per rule (`<version>/<rule>.php`, that construct
 * alone), a PHP 4/5.2-style file that uses nothing a rule dates, and a file
 * where two rules share the highest version, and under `exceptions/` what
 * dates nothing: parse-recovered nodes and attributes alone on their line.
 * Skips when the grammar is not built.
 */

import { readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { listFixtureFiles, skipUnlessGrammar } from "@n-dx/lang-runtime";
import type { FactKind } from "@n-dx/lang-kit";
import { SYNTAX_RULES, pack, phpGrammarPath, phpPack } from "../../src/index.js";

const dir = join(import.meta.dirname, "..", "fixtures", "php-compat");
/** The same type hints in a repository declaring `class String` and `interface Int` (`declared/`) and in one declaring neither (`undeclared/`). */
const reserved = join(import.meta.dirname, "..", "fixtures", "php-compat-reserved-names");

async function analyze(kinds: readonly FactKind[] = ["versionFloor"], projectDir = dir) {
  const result = await pack.analyzeProject({ projectDir, files: listFixtureFiles(projectDir, [...phpPack.config.extensions]), kinds });
  expect(result.degraded).toBeUndefined();
  expect(result.unparsed).toEqual([]);
  return result;
}

describe("php version floor", () => {
  it("gives each per-rule fixture that rule's version, construct and php.net page", async (ctx) => {
    skipUnlessGrammar(ctx, phpGrammarPath());
    const byPath = new Map((await analyze()).facts.map((f) => [f.path, f.versionFloor]));
    for (const [id, rule] of Object.entries(SYNTAX_RULES)) {
      const floor = byPath.get(`${rule.version}/${id}.php`);
      expect(floor, id).toMatchObject({ version: rule.version, rule: id, construct: rule.construct, source: rule.source });
    }
  });

  it("has a fixture for every rule and no fixture without a rule", () => {
    const fixtures = readdirSync(dir)
      .filter((d) => /^\d+\.\d+$/.test(d))
      .flatMap((version) => readdirSync(join(dir, version)).map((file) => `${version}/${file.replace(/\.php$/, "")}`));
    const rules = Object.entries(SYNTAX_RULES).map(([id, r]) => `${r.version}/${id}`);
    expect(fixtures.sort()).toEqual(rules.sort());
  });

  it("dates no type hint naming a class, interface or trait the repository declares under a type keyword", async (ctx) => {
    skipUnlessGrammar(ctx, phpGrammarPath());
    const declared = new Map((await analyze(["versionFloor"], join(reserved, "declared"))).facts.map((f) => [f.path, f.versionFloor]));
    // `String $s`, `string $s` and `int $n` name the repository's String and Int, as in PHP 5.
    expect(declared.has("uses.php")).toBe(true);
    expect(declared.get("uses.php")).toBeUndefined();
    // `final class Mixed extends Base`, which the grammar recovers around the name, declares Mixed too.
    expect(declared.has("pick.php")).toBe(true);
    expect(declared.get("pick.php")).toBeUndefined();
    // A keyword the repository does not declare still dates the file.
    expect(declared.get("object.php")).toMatchObject({ version: "7.2", rule: "object-type", position: { line: 3, column: 12 } });
    const undeclared = (await analyze(["versionFloor"], join(reserved, "undeclared"))).facts.find((f) => f.path === "uses.php");
    expect(undeclared?.versionFloor).toMatchObject({ version: "7.0", rule: "scalar-type-declarations", position: { line: 2, column: 15 } });
  });

  it("exempts the hints of the declaring application only, and names each declaration in a notice", async (ctx) => {
    skipUnlessGrammar(ctx, phpGrammarPath());
    // `legacy/` (no docroot: the root application) declares Object; `modern/public/` makes `modern/` an application of its own.
    const result = await analyze(["versionFloor"], join(reserved, "applications"));
    const byPath = new Map(result.facts.map((f) => [f.path, f.versionFloor]));
    expect(byPath.has("legacy/app/helper.php")).toBe(true);
    expect(byPath.get("legacy/app/helper.php")).toBeUndefined();
    // The sibling application declares no Object, so its `object` hint keeps its 7.2 floor.
    expect(byPath.get("modern/src/handler.php")).toMatchObject({ version: "7.2", rule: "object-type", position: { line: 3, column: 16 } });
    expect(result.notices.filter((n) => n.includes("[php-reserved-class-name]"))).toEqual([
      "PHP: [php-reserved-class-name] legacy/lib/object.php:3 declares Object, a name PHP 7.2 reserves, so the file cannot run on PHP 7.2 or later; a type hint naming Object in the repository's root application means that class and dates nothing.",
    ]);
    const declared = await analyze(["versionFloor"], join(reserved, "declared"));
    expect(declared.notices.filter((n) => n.includes("[php-reserved-class-name]"))).toEqual([
      "PHP: [php-reserved-class-name] Base.php:7 declares Mixed, a name PHP 8.0 reserves, so the file cannot run on PHP 8.0 or later; a type hint naming Mixed in the repository's root application means that class and dates nothing.",
      "PHP: [php-reserved-class-name] Int.php:2 declares Int, a name PHP 7.0 reserves, so the file cannot run on PHP 7.0 or later; a type hint naming Int in the repository's root application means that class and dates nothing.",
      "PHP: [php-reserved-class-name] String.php:3 declares String, a name PHP 7.0 reserves, so the file cannot run on PHP 7.0 or later; a type hint naming String in the repository's root application means that class and dates nothing.",
    ]);
  });

  it("gives no floor to a file that uses nothing a rule dates", async (ctx) => {
    skipUnlessGrammar(ctx, phpGrammarPath());
    const legacy = (await analyze()).facts.find((f) => f.path === "none/legacy.php");
    expect(legacy).toBeDefined();
    expect(legacy!.versionFloor).toBeUndefined();
  });

  it("takes the highest version, and the first use among that version's rules", async (ctx) => {
    skipUnlessGrammar(ctx, phpGrammarPath());
    const mixed = (await analyze()).facts.find((f) => f.path === "mixed/service.php");
    expect(mixed?.versionFloor).toEqual({
      version: "7.4",
      rule: "arrow-functions",
      construct: "arrow function",
      source: "https://www.php.net/manual/en/migration74.new-features.php",
      position: { line: 6, column: 7 },
    });
  });

  it("reads type keywords in any case, as PHP does, and a class type hint as nothing", async (ctx) => {
    skipUnlessGrammar(ctx, phpGrammarPath());
    const byPath = new Map((await analyze()).facts.map((f) => [f.path, f.versionFloor]));
    expect(byPath.get("case/upper-scalar.php")).toMatchObject({ version: "7.0", rule: "scalar-type-declarations", position: { line: 2, column: 17 } });
    expect(byPath.get("case/upper-object.php")).toMatchObject({ version: "7.2", rule: "object-type" });
    // A class name dates nothing; the qualified one is a namespace (5.3).
    expect(byPath.get("case/class-hint.php")).toMatchObject({ version: "5.3", rule: "namespaces" });
  });

  it("dates nothing from nodes parser error recovery produced", async (ctx) => {
    skipUnlessGrammar(ctx, phpGrammarPath());
    const byPath = new Map((await analyze()).facts.map((f) => [f.path, f.versionFloor]));
    // `$var{$c}` offsets break the parse; recovery reads `catch (Exception $e)` as a named argument.
    expect(byPath.get("exceptions/curly-offsets.php")).toBeUndefined();
    expect(byPath.get("exceptions/curly-offsets-clean-hit.php")).toMatchObject({ version: "5.3", rule: "closures", position: { line: 4, column: 8 } });
  });

  it("dates an attribute only where PHP before 8.0 would not read it as a # comment", async (ctx) => {
    skipUnlessGrammar(ctx, phpGrammarPath());
    const byPath = new Map((await analyze()).facts.map((f) => [f.path, f.versionFloor]));
    expect(byPath.get("exceptions/attribute-own-line.php")).toBeUndefined();
    expect(byPath.get("exceptions/attribute-before-code.php")).toMatchObject({ version: "8.0", rule: "attributes", position: { line: 3, column: 0 } });
    expect(byPath.get("exceptions/attribute-multi-line.php")).toMatchObject({ version: "8.0", rule: "attributes", position: { line: 3, column: 0 } });
  });

  it("reads nothing when the version floor is not wanted", async (ctx) => {
    skipUnlessGrammar(ctx, phpGrammarPath());
    const result = await analyze(["imports"]);
    expect(result.facts.some((f) => f.versionFloor !== undefined)).toBe(false);
  });
});
