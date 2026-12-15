/**
 * Dynamic includes over `tests/fixtures/php-dynamic-includes`: paths built
 * from variables, `$_SERVER['HTTP_HOST']` and interpolated strings give no
 * edge, are counted in notices with their lines (host-based ones, inline or
 * through a variable in the include's scope, under their own code), and carry the files their literal prefix and suffix match as
 * `candidates`. Runs the pack entry; skips when the grammar is not built.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { FileFacts } from "@n-dx/lang-kit";
import { createTreeSitterRunner, listFixtureFiles, skipUnlessGrammar, type PackSourceFile } from "@n-dx/lang-runtime";
import { matchesRepositoryWide, MAX_INCLUDE_CANDIDATES, pack, PhpIncludes, phpGrammarPath, phpPack, preparePhpImports, readPhpProjectFacts } from "../../src/index.js";
import { readAssignments } from "../../src/php-assignments.js";
import { hostReader } from "../../src/php-include-notices.js";

const dir = join(import.meta.dirname, "..", "fixtures", "php-dynamic-includes");

async function analyze(): Promise<{
  index: FileFacts | undefined;
  boot: FileFacts | undefined;
  run: FileFacts | undefined;
  notices: readonly string[] | undefined;
}> {
  const files = listFixtureFiles(dir, [...phpPack.config.extensions]);
  const result = await pack.analyzeProject({ projectDir: dir, files, kinds: ["imports"] });
  expect(result.degraded).toBeUndefined();
  const facts = (path: string) => result.facts.find((f) => f.path === path);
  return { index: facts("htdocs/index.php"), boot: facts("htdocs/boot.php"), run: facts("run.php"), notices: result.notices };
}

/** Parses the fixture and answers, for a file, each include's line and whether it reads the host. */
async function hostFlags(): Promise<(path: string) => Array<[number, boolean]>> {
  const paths = listFixtureFiles(dir, [...phpPack.config.extensions]);
  const runner = createTreeSitterRunner();
  const parsed: PackSourceFile[] = [];
  try {
    for (const path of paths) {
      const result = await runner.parseFile({ pack: phpPack, grammarPath: phpGrammarPath() }, join(dir, path));
      if (result.status === "parsed") parsed.push({ path, captures: result.captures });
    }
  } finally {
    runner.dispose();
  }
  const facts = await readPhpProjectFacts(dir, paths);
  const imports = preparePhpImports(facts.projects, parsed, [], facts);
  return (path) => imports.includes(path).map(({ include, host }) => [include.position.line, host ?? false]);
}

describe("php dynamic includes", () => {
  it("fills candidates from the literal prefix and suffix, and never makes them edges", async (ctx) => {
    skipUnlessGrammar(ctx, phpGrammarPath());
    const { index } = await analyze();
    expect(index?.imports?.written?.map((w) => [w.specifier, w.candidates ?? null])).toEqual([
      ["ROOT . '/config/' . $_SERVER['HTTP_HOST'] . '.php'", ["config/a.example.com.php", "config/b.example.com.php"]],
      // Relative: under the include path's `.`, the including directory.
      ['"lang/$lang.php"', ["htdocs/lang/en.php", "htdocs/lang/fr.php"]],
      ["ROOT . '/modules/' . $name . '/index.php'", ["modules/blog/index.php", "modules/shop/index.php"]],
      ["$page", null],
      // No prefix: a suffix with a `/` is searched for in the whole repository.
      ["$dir . '/index.php'", ["htdocs/index.php", "modules/blog/index.php", "modules/shop/index.php"]],
      // A bare extension constrains nothing.
      ["$name . '.php'", null],
      ["\"tenants/{$_SERVER['SERVER_NAME']}/settings.php\"", null],
      ["ROOT . '/modules/blog/index.php'", null],
    ]);
    // Only the literal include is an edge.
    expect(index?.imports?.files).toEqual([{ to: "modules/blog/index.php", symbols: ["*"] }]);
  });

  it("matches a repository-root file for a suffix starting with `/` after an unknown prefix", async (ctx) => {
    skipUnlessGrammar(ctx, phpGrammarPath());
    const { boot } = await analyze();
    // SOME_RUNTIME_ROOT is getcwd(): not computable, so the whole repository is searched.
    expect(boot?.imports?.written?.map((w) => [w.specifier, w.candidates ?? null])).toEqual([
      ["SOME_RUNTIME_ROOT . '/includes/bootstrap.inc'", ["includes/bootstrap.inc"]],
    ]);
    expect(boot?.imports?.files ?? []).toEqual([]);
  });

  it("lists every file ending with the suffix for a prefix at the repository root, never as edges", async (ctx) => {
    skipUnlessGrammar(ctx, phpGrammarPath());
    const { run } = await analyze();
    expect(run?.imports?.written?.map((w) => [w.specifier, w.candidates ?? null])).toEqual([
      [
        "__DIR__ . '/' . $job . '.php'",
        [
          "config/a.example.com.php",
          "config/b.example.com.php",
          "htdocs/boot.php",
          "htdocs/fallback.php",
          "htdocs/index.php",
          "htdocs/lang/en.php",
          "htdocs/lang/fr.php",
          "htdocs/scoped.php",
          "htdocs/tenant.php",
          "modules/blog/index.php",
          "modules/shop/cart.php",
          "modules/shop/index.php",
          "run.php",
        ],
      ],
    ]);
    expect(run?.imports?.files ?? []).toEqual([]);
  });

  it("counts dynamic includes with their lines, host-based ones under their own code", async (ctx) => {
    skipUnlessGrammar(ctx, phpGrammarPath());
    const { notices } = await analyze();
    expect(notices).toEqual([
      "PHP: [php-dynamic-include] 14 includes build their path at run time and give no edge: htdocs/boot.php:3, htdocs/fallback.php:15, htdocs/index.php:4, htdocs/index.php:5, htdocs/index.php:6, and 9 more; 11 with candidate files, never edges.",
      "PHP: [php-host-include] 11 includes choose their file by the request's host name and give no edge: htdocs/fallback.php:7, htdocs/fallback.php:13, htdocs/index.php:3, htdocs/index.php:9, htdocs/scoped.php:4, and 6 more; 9 with candidate files, never edges.",
    ]);
  });

  it("counts an include as host-based through a variable last assigned the host name in its scope", async (ctx) => {
    skipUnlessGrammar(ctx, phpGrammarPath());
    const flagged = (await hostFlags())("htdocs/tenant.php");
    expect(flagged).toEqual([
      [3, true], // $host = $_SERVER['HTTP_HOST']
      // Inside a function: the file's $host, which holds the host here, is another variable.
      [5, false],
      [9, true], // $dir = $tenant = strtolower($_SERVER['SERVER_NAME'])
      [11, false], // $host reassigned from getenv()
      [15, true], // assigned the host in the function, then `.=`
      [18, false], // $_GET, not the host
    ]);
  });

  it("counts an include as host-based when one branch assigns the host and another a fallback, in either order", async (ctx) => {
    skipUnlessGrammar(ctx, phpGrammarPath());
    const flagged = (await hostFlags())("htdocs/fallback.php");
    expect(flagged).toEqual([
      [7, true], // the host in the if branch, 'localhost' in the else branch
      [13, true], // 'localhost' in the if branch, the host in the else branch
      [15, false], // then reassigned from getenv() outside any branch
    ]);
  });

  it("counts an include as host-based through `global`, a closure's `use` and an arrow function", async (ctx) => {
    skipUnlessGrammar(ctx, phpGrammarPath());
    const flagged = (await hostFlags())("htdocs/scoped.php");
    expect(flagged).toEqual([
      [4, true], // `global $host`: bound when the function runs, after the file assigned it
      [9, true], // `global $host`
      [12, false], // neither global nor assigned: the function's own $host
      [15, true], // `use ($host)`
      [18, false], // a closure without `use`
      [20, true], // an arrow function takes the enclosing $host
      [21, false], // ... unless a parameter shadows it
    ]);
  });

  it("counts a host name passed through a call the evaluator does not compute, and copies no other such call", async (ctx) => {
    skipUnlessGrammar(ctx, phpGrammarPath());
    const source = [
      "<?php",
      "$host = preg_replace('/^www\\./', '', $_SERVER['HTTP_HOST']);",
      'include "../config/$host.php";',
      "$site = array_merge($defaults, array('cache' => true));",
      'include "../config/$site.php";',
    ].join("\n");
    const runner = createTreeSitterRunner();
    try {
      const result = await runner.parseSource({ pack: phpPack, grammarPath: phpGrammarPath() }, "x.php", source);
      if (result.status !== "parsed") throw new Error(result.status);
      const file: PackSourceFile = { path: "x.php", captures: result.captures };
      const reads = hostReader(file);
      expect(reads('"../config/$host.php"', { line: 3, column: 0 })).toBe(true);
      expect(reads('"../config/$site.php"', { line: 5, column: 0 })).toBe(false);
      expect(readAssignments(file).map((a) => [a.name, a.value ?? null])).toEqual([
        ["host", "preg_replace('/^www\\./', '', $_SERVER['HTTP_HOST'])"],
        ["site", null],
      ]);
    } finally {
      runner.dispose();
    }
  });

  it("counts a host variable passed to a call the evaluator does not compute, and no other variable passed to one", async (ctx) => {
    skipUnlessGrammar(ctx, phpGrammarPath());
    const source = [
      "<?php",
      "$host = $_SERVER['HTTP_HOST'];",
      "$conf = sprintf('sites/%s.php', $host);",
      "include $conf;", // 4: a call taking the host variable
      "$tenant = normalize_tenant($host);",
      "$site = sprintf('sites/%s.php', $tenant);",
      "include $site;", // 7: a host variable passed through another helper call
      "$nested = sprintf('sites/%s.php', normalize_tenant($host));",
      "include $nested;", // 9: ... or passed to a call passed as an argument
      "$path = 'sites/';",
      "$path .= sprintf('%s.php', $host);",
      "include $path;", // 12: `.=` from a call taking it
      "$name = 'default';",
      "$other = sprintf('sites/%s.php', $name);",
      "include $other;", // 15: a call taking a variable that holds no host name
      "$merged = array_merge($defaults, array('cache' => true));",
      "include $merged;", // 17: an unrelated call
      "$f = function () use ($host) { $c = sprintf('sites/%s.php', $host); include $c; };", // 18: through `use`
    ].join("\n");
    const runner = createTreeSitterRunner();
    try {
      const result = await runner.parseSource({ pack: phpPack, grammarPath: phpGrammarPath() }, "x.php", source);
      if (result.status !== "parsed") throw new Error(result.status);
      const file: PackSourceFile = { path: "x.php", captures: result.captures };
      const reads = hostReader(file);
      const flagged = ([[4, "$conf"], [7, "$site"], [9, "$nested"], [12, "$path"], [15, "$other"], [17, "$merged"]] as const).map(
        ([line, specifier]) => [line, reads(specifier, { line, column: 0 })],
      );
      expect(flagged).toEqual([
        [4, true],
        [7, true],
        [9, true],
        [12, true],
        [15, false],
        [17, false],
      ]);
      expect(reads("$c", { line: 18, column: 70 })).toBe(true);
      // No call's text is kept: each value stays unknown (a `.=` appends the stand-in), with only the variable names passed.
      expect(
        readAssignments(file)
          .filter((a) => a.takes !== undefined)
          .map((a) => [a.name, a.value ?? null, a.takes]),
      ).toEqual([
        ["conf", null, ["host"]],
        ["tenant", null, ["host"]],
        ["site", null, ["tenant"]],
        ["nested", null, ["host"]],
        ["path", "f()", ["host"]],
        ["other", null, ["name"]],
        ["merged", null, ["defaults"]],
        ["c", null, ["host"]],
      ]);
    } finally {
      runner.dispose();
    }
  });

  it("gives each dynamic-include site the candidates of its written include, by position", async (ctx) => {
    skipUnlessGrammar(ctx, phpGrammarPath());
    const files = listFixtureFiles(dir, [...phpPack.config.extensions]);
    const result = await pack.analyzeProject({ projectDir: dir, files, kinds: ["imports", "dynamicCode"] });
    const index = result.facts.find((f) => f.path === "htdocs/index.php")!;
    const written = new Map(index.imports!.written!.map((w) => [`${w.position.line}:${w.position.column}`, w.candidates]));
    const sites = index.dynamicCode!.filter((f) => f.kind === "include");
    expect(sites.some((f) => f.candidates !== undefined)).toBe(true);
    for (const site of sites) {
      const listed = written.get(`${site.position.line}:${site.position.column}`);
      expect(site.candidates).toEqual(listed === undefined ? undefined : { files: listed, total: listed.length });
    }
  });

  it(`gives a site past ${MAX_INCLUDE_CANDIDATES} candidates the first ${MAX_INCLUDE_CANDIDATES} and the total`, async (ctx) => {
    skipUnlessGrammar(ctx, phpGrammarPath());
    const project = mkdtempSync(join(tmpdir(), "php-many-candidates-"));
    try {
      mkdirSync(join(project, "gen"));
      const pages = Array.from({ length: 60 }, (_, i) => `gen/page${String(i).padStart(2, "0")}.php`);
      for (const page of pages) writeFileSync(join(project, page), "<?php\n");
      writeFileSync(join(project, "index.php"), "<?php\ninclude __DIR__ . '/gen/page' . $n . '.php';\n");
      const result = await pack.analyzeProject({ projectDir: project, files: ["index.php", ...pages], kinds: ["imports", "dynamicCode"] });
      const index = result.facts.find((f) => f.path === "index.php")!;
      expect(index.dynamicCode!.map((f) => f.candidates)).toEqual([{ files: pages.slice(0, MAX_INCLUDE_CANDIDATES), total: 60 }]);
      expect(index.imports!.written!.map((w) => [w.candidates?.length, w.candidatesTotal])).toEqual([[MAX_INCLUDE_CANDIDATES, 60]]);
    } finally {
      rmSync(project, { recursive: true, force: true });
    }
  });

  it(`lists at most ${MAX_INCLUDE_CANDIDATES} candidates and counts the rest`, () => {
    const files = new Set(Array.from({ length: 60 }, (_, i) => `gen/page${String(i).padStart(2, "0")}.php`));
    const includes = new PhpIncludes([], files, []);
    const found = includes.candidates("index.php", "__DIR__ . '/gen/page' . $n . '.php'");
    expect(found?.total).toBe(60);
    expect(found?.files).toHaveLength(MAX_INCLUDE_CANDIDATES);
    expect(found?.files[0]).toBe("gen/page00.php");
    expect(found?.files.at(-1)).toBe("gen/page49.php");
  });

  it("lists files ending with a bare extension for a prefix that locates to the repository root", () => {
    const includes = new PhpIncludes([], new Set(["index.php", "home.php", "about.php", "pages/x.php", "lib/a.inc"]), []);
    const all = { files: ["about.php", "home.php", "index.php", "pages/x.php"], total: 4 };
    expect(includes.candidates("index.php", "__DIR__ . '/' . $page . '.php'")).toEqual(all);
    expect(includes.candidates("index.php", "'./' . $page . '.php'")).toEqual(all);
    // No prefix at all: a bare extension still constrains nothing.
    expect(includes.candidates("index.php", "$name . '.php'")).toBeUndefined();
  });

  it("tells an include that matches the whole repository from one its prefix or suffix narrows", () => {
    const none = () => undefined;
    for (const [file, specifier] of [
      ["index.php", "__DIR__ . '/' . $host . '.php'"],
      ["index.php", "'./' . $host . '.php'"],
      ["lib/boot.php", "__DIR__ . '/../' . $host . '.php'"],
    ] as const) {
      expect(matchesRepositoryWide(specifier, file, none), `${file}: ${specifier}`).toBe(true);
    }
    for (const [file, specifier] of [
      ["index.php", "__DIR__ . '/config/' . $host . '.php'"],
      ["index.php", "__DIR__ . '/tenant-' . $host . '.php'"],
      ["index.php", "__DIR__ . '/' . $host . '/settings.php'"],
      ["lib/view.php", "'./' . $host . '.php'"],
      ["index.php", "$host . '.php'"],
      ["index.php", "__DIR__ . '/config.php'"],
    ] as const) {
      expect(matchesRepositoryWide(specifier, file, none), `${file}: ${specifier}`).toBe(false);
    }
  });

  it("matches the root as no prefix when it is only a fallback working directory", () => {
    // The root holds the entry script and is the docroot, so `./` in lib/view.php is
    // also looked up there; the whole repository would fill the cap before lib/'s own files.
    const files = new Set(["index.php", "lib/view.php", "lib/home.php", "lib/about.php", "lib/index.inc"]);
    for (let i = 0; i < MAX_INCLUDE_CANDIDATES + 10; i += 1) files.add(`aaa/gen${String(i).padStart(2, "0")}.php`);
    const includes = new PhpIncludes([], files, []);
    expect(includes.candidates("lib/view.php", "'./' . $view . '.php'")).toEqual({
      files: ["lib/about.php", "lib/home.php", "lib/view.php"],
      total: 3,
    });
    // A suffix holding a `/` still matches across the repository there, as with no prefix.
    expect(includes.candidates("lib/view.php", "'./' . $dir . '/index.php'")?.files).toEqual(["index.php"]);
    // `__DIR__ . '/'` in lib/view.php is lib/, never the root.
    expect(includes.candidates("lib/view.php", "__DIR__ . '/' . $view . '.php'")?.total).toBe(3);
  });

  it("finds no candidates for a prefix outside the repository or a path that is computable", () => {
    const includes = new PhpIncludes([], new Set(["a/b.php"]), []);
    expect(includes.candidates("index.php", "'/usr/share/' . $x . '.php'")).toBeUndefined();
    expect(includes.candidates("index.php", "'a/b.php'")).toBeUndefined();
    expect(includes.candidates("index.php", "'a/' . $x")).toEqual({ files: ["a/b.php"], total: 1 });
  });

  it("takes no ends from a path whose top level has an operator binding more loosely than `.`", () => {
    const includes = new PhpIncludes([], new Set(["a/b.php", "c.php"]), []);
    // `('a/' . $x) ? 'c.php' : 'd.php'`: the path is 'c.php' or 'd.php', not under a/.
    expect(includes.candidates("index.php", "'a/' . $x ? 'c.php' : 'd.php'")).toBeUndefined();
    expect(includes.candidates("index.php", "'a/' . $x or die()")).toBeUndefined();
    // Inside parentheses, and in `->`, `?->` and `::`, they are part of one operand.
    expect(includes.candidates("index.php", "'a/' . ($x ?: 'b') . '.php'")).toEqual({ files: ["a/b.php"], total: 1 });
    expect(includes.candidates("index.php", "'a/' . $this?->name . '.php'")).toEqual({ files: ["a/b.php"], total: 1 });
    expect(includes.candidates("index.php", "'a/' . Config::$name . '.php'")).toEqual({ files: ["a/b.php"], total: 1 });
  });
});
