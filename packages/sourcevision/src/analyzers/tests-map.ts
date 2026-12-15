/**
 * The tests map (`tests.json`): which tests reach which source, built from
 * the inventory, the import graph, the call graph and test-behaviour facts.
 * No test runs and no model call.
 *
 * - **Test files** are test-side files (role `test`, or {@link isTestPath})
 *   that no other test-side file imports and that the import graph knows (an
 *   import, an external or a behaviour); a test-side file another one imports
 *   is a helper or fixture. Data files under `tests/` are neither.
 * - **Reach** walks imports.json from each test, through helpers without
 *   counting them as a depth, recording only non-test source files with their
 *   shortest depth. Type-only imports run no code and are not followed. Lists
 *   keep depth 1 (a source's nearest tests when it has no direct one); the
 *   rest of the closure is only counted, so the file stays small.
 * - **Functions** are the exported functions the test and its helpers call
 *   directly, per callgraph.json.
 * - **Behaviours** come through one path for every language
 *   ({@link FileTestBehaviors}): JS/TS from lang-kit's table applied to the
 *   TypeScript parse ({@link extractJsTsTestBehaviors}), other languages from
 *   their pack's `testBehaviors` facts. Each sits in the test or a helper it
 *   imports; the test file's mocks mark a behaviour mocked, and its fake-timer
 *   calls make its waits not real sleeps.
 *
 * Files the call graph leaves out (third-party, mirror copies, minified,
 * generated) are left out here too. Every array is sorted, so the file is
 * byte-stable.
 *
 * @module sourcevision/analyzers/tests-map
 */

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import ts from "typescript";
import {
  matchTestBehavior,
  typescriptTestBehaviorPatterns,
  type TestBehaviorCall,
  type TestBehaviorFact,
  type TestBehaviorPatternTable,
} from "@n-dx/lang-kit";
import {
  NEAREST_TESTS_CAP,
  TESTS_MAP_SCHEMA_VERSION,
  type CallGraph,
  type Classifications,
  type FileEntry,
  type Imports,
  type Inventory,
  type SourceTestEntry,
  type SourceTestedBy,
  type TestBehavior,
  type TestEntry,
  type TestTier,
  type TestsMap,
} from "../schema/index.js";
import { cmp } from "../util/sort.js";
import { isCallGraphSource, selectCallGraphFiles } from "./callgraph.js";
import { UNMAPPED_ROLES } from "./minified.js";
import type { PackFrameworkFacts } from "./pack-framework-facts.js";
import { isOutsideStructure } from "./third-party.js";
import { parseJsTsSource } from "./ts-source.js";
import { isTestPath } from "./zone-symbols.js";

// ── Tier ─────────────────────────────────────────────────────────────────────

const TIER_SEGMENTS: ReadonlyMap<string, TestTier> = new Map([
  ["unit", "unit"],
  ["integration", "integration"],
  ["e2e", "e2e"],
]);

/**
 * A test's tier from its path: the directory segment nearest the file that is
 * exactly `unit`, `integration` or `e2e`; `unknown` when none is.
 */
export function tierFromPath(path: string): TestTier {
  const dirs = path.split("/").slice(0, -1);
  for (let i = dirs.length - 1; i >= 0; i--) {
    const tier = TIER_SEGMENTS.get(dirs[i]);
    if (tier !== undefined) return tier;
  }
  return "unknown";
}

// ── Behaviour facts ──────────────────────────────────────────────────────────

/** One file's test-behaviour facts, whatever produced them. */
export interface FileTestBehaviors {
  readonly source: TestBehavior["source"];
  readonly facts: readonly TestBehaviorFact[];
  /** Modules the file replaces with a mock. */
  readonly mockedModules: readonly string[];
  /** The file puts timers on a fake clock, so its waits are not real sleeps. */
  readonly fakeTimers: boolean;
}

/** A module name without the `node:` scheme, so `node:fs` and `fs` compare equal. */
const moduleKey = (module: string): string => (module.startsWith("node:") ? module.slice("node:".length) : module);

interface Binding {
  readonly module: string;
  /** The imported name; undefined for a namespace, default or `require` binding. */
  readonly imported?: string;
}

const stringArg = (node: ts.Expression | undefined): string | undefined =>
  node !== undefined && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) ? node.text : undefined;

/** The module a `require("m")` or `import("m")` (awaited or not) loads. */
function loadedModule(init: ts.Expression | undefined): string | undefined {
  let expr = init;
  while (expr !== undefined && (ts.isAwaitExpression(expr) || ts.isParenthesizedExpression(expr))) expr = expr.expression;
  if (expr === undefined || !ts.isCallExpression(expr)) return undefined;
  const isRequire = ts.isIdentifier(expr.expression) && expr.expression.text === "require";
  const isImport = expr.expression.kind === ts.SyntaxKind.ImportKeyword;
  return isRequire || isImport ? stringArg(expr.arguments[0]) : undefined;
}

/** Local name → the module binding it, from imports and top-level-or-not `require`s. */
function collectBindings(sf: ts.SourceFile): Map<string, Binding> {
  const bindings = new Map<string, Binding>();
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && !node.importClause?.isTypeOnly) {
      const module = stringArg(node.moduleSpecifier as ts.Expression);
      const clause = node.importClause;
      if (module !== undefined && clause !== undefined) {
        if (clause.name) bindings.set(clause.name.text, { module });
        const named = clause.namedBindings;
        if (named && ts.isNamespaceImport(named)) bindings.set(named.name.text, { module });
        if (named && ts.isNamedImports(named)) {
          for (const el of named.elements) {
            if (el.isTypeOnly) continue;
            bindings.set(el.name.text, { module, imported: (el.propertyName ?? el.name).text });
          }
        }
      }
    } else if (ts.isVariableDeclaration(node)) {
      const module = loadedModule(node.initializer);
      if (module !== undefined) {
        if (ts.isIdentifier(node.name)) bindings.set(node.name.text, { module });
        else if (ts.isObjectBindingPattern(node.name)) {
          for (const el of node.name.elements) {
            if (!ts.isIdentifier(el.name)) continue;
            const imported = el.propertyName && ts.isIdentifier(el.propertyName) ? el.propertyName.text : el.name.text;
            bindings.set(el.name.text, { module, imported });
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return bindings;
}

/** The callee as written, without arguments; a receiver that is not a name chain reads `…`. */
function calleeText(expr: ts.Expression): string {
  if (ts.isIdentifier(expr)) return expr.text;
  if (expr.kind === ts.SyntaxKind.ThisKeyword) return "this";
  if (ts.isPropertyAccessExpression(expr)) return `${calleeText(expr.expression)}.${expr.name.text}`;
  if (ts.isCallExpression(expr)) return `${calleeText(expr.expression)}()`;
  if (ts.isParenthesizedExpression(expr) || ts.isAwaitExpression(expr) || ts.isNonNullExpression(expr)) return calleeText(expr.expression);
  return "…";
}

/** The leftmost identifier of a pure `a.b.c` chain; undefined when anything else sits in it. */
function chainRoot(expr: ts.Expression): ts.Identifier | undefined {
  if (ts.isIdentifier(expr)) return expr;
  if (ts.isPropertyAccessExpression(expr)) return chainRoot(expr.expression);
  return undefined;
}

/** `node` with parentheses peeled off upward: the node its value flows into. */
function valueParent(node: ts.Node): ts.Node {
  let parent = node.parent;
  while (parent !== undefined && ts.isParenthesizedExpression(parent)) parent = parent.parent;
  return parent;
}

/** True when `promise`'s result is waited on: awaited, or returned to a caller that will. */
function isWaitedOn(promise: ts.Node): boolean {
  const parent = valueParent(promise);
  return ts.isAwaitExpression(parent) || ts.isReturnStatement(parent) || (ts.isArrowFunction(parent) && parent.body !== undefined);
}

/**
 * True when `call` passes the resolver of a waited-on `new Promise(executor)`
 * it sits in, as `new Promise((r) => setTimeout(r, n))` does: the caller waits
 * for that call, so it counts as awaited.
 */
function resolvesWaitedPromise(call: ts.CallExpression): boolean {
  const passed = new Set(call.arguments.filter(ts.isIdentifier).map((a) => a.text));
  if (passed.size === 0) return false;
  for (let node: ts.Node = call.parent; node !== undefined; node = node.parent) {
    if (!(ts.isArrowFunction(node) || ts.isFunctionExpression(node))) continue;
    const promise = node.parent;
    const resolver = node.parameters[0]?.name;
    if (
      promise !== undefined && ts.isNewExpression(promise) &&
      ts.isIdentifier(promise.expression) && promise.expression.text === "Promise" &&
      promise.arguments?.[0] === node && resolver !== undefined && ts.isIdentifier(resolver) &&
      passed.has(resolver.text)
    ) {
      return isWaitedOn(promise);
    }
  }
  return false;
}

/**
 * A JS/TS file's test-behaviour facts: each call resolved against the file's
 * imports and `require`s, then matched with lang-kit's `matchTestBehavior`
 * against `table` (lang-kit's TypeScript table by default). The table's mock
 * and fake-timer calls give the file's mocked modules and fake clock.
 */
export function extractJsTsTestBehaviors(
  sourceText: string,
  filePath: string,
  table: TestBehaviorPatternTable = typescriptTestBehaviorPatterns,
): FileTestBehaviors {
  const sf = parseJsTsSource(filePath, sourceText);
  const bindings = collectBindings(sf);
  const mockCalls = new Set(table.mockCalls);
  const fakeTimerCalls = new Set(table.fakeTimerCalls);
  const facts: TestBehaviorFact[] = [];
  const mocked = new Set<string>();
  let fakeTimers = false;

  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
      const isNew = ts.isNewExpression(node);
      const written = calleeText(node.expression);
      const callee = isNew ? `new ${written}` : written;
      if (!isNew && mockCalls.has(callee)) {
        const module = stringArg(node.arguments?.[0]);
        if (module !== undefined) mocked.add(moduleKey(module));
      }
      if (!isNew && fakeTimerCalls.has(callee)) fakeTimers = true;

      const root = chainRoot(node.expression);
      const binding = root === undefined ? undefined : bindings.get(root.text);
      const direct = root !== undefined && root === node.expression;
      const resolvedName = binding === undefined
        ? undefined
        : direct ? (binding.imported ?? "default") : written.slice(written.lastIndexOf(".") + 1);
      const call: TestBehaviorCall = {
        line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1,
        callee,
        ...(binding === undefined ? {} : { module: binding.module, resolvedName }),
        awaited: ts.isAwaitExpression(valueParent(node)) || (!isNew && resolvesWaitedPromise(node)),
        argumentCount: node.arguments?.length ?? 0,
      };
      const fact = matchTestBehavior(table, call);
      if (fact !== undefined) facts.push(fact);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return { source: "builtin", facts, mockedModules: [...mocked].sort(cmp), fakeTimers };
}

// ── File selection ───────────────────────────────────────────────────────────

/** A test-side file: role `test`, or a path {@link isTestPath} names. */
export const isTestSide = (file: Pick<FileEntry, "path" | "role">): boolean => file.role === "test" || isTestPath(file.path);

export interface TestsMapFileOptions {
  /** `--include-minified`, as the call graph takes it. */
  readonly includeMinified?: boolean;
  /** `--include-third-party`, as the call graph takes it. */
  readonly includeThirdParty?: boolean;
}

/**
 * The inventory files the tests map considers: the call graph's selection
 * for the languages it parses, and for the rest every file whose role it maps
 * and that is not third-party or a mirror copy.
 */
export async function selectTestsMapFiles(
  targetDir: string,
  files: readonly FileEntry[],
  options: TestsMapFileOptions = {},
): Promise<FileEntry[]> {
  const parsed = files.filter((f) => isCallGraphSource(f.path));
  const mapped = await selectCallGraphFiles(targetDir, parsed, options.includeMinified, options.includeThirdParty);
  const others = files.filter((f) =>
    !isCallGraphSource(f.path) && !UNMAPPED_ROLES.has(f.role) && (options.includeThirdParty || !isOutsideStructure(f)));
  return [...mapped.files, ...others];
}

/** The JS/TS extensions the call graph parses with the TypeScript parser. */
const JS_TS_EXTENSIONS = /\.(?:tsx?|jsx?|mjs|cjs)$/i;

/**
 * Behaviour facts for every test-side file in `files`: JS/TS from lang-kit's
 * table over the TypeScript parse, everything else from its pack's
 * `testBehaviors` facts. A file with neither is absent.
 */
export async function collectTestBehaviors(
  targetDir: string,
  files: readonly FileEntry[],
  packFacts: PackFrameworkFacts = [],
): Promise<Map<string, FileTestBehaviors>> {
  const byFile = new Map<string, FileTestBehaviors>();
  const testSide = new Set(files.filter(isTestSide).map((f) => f.path));
  for (const fact of packFacts) {
    if (!testSide.has(fact.path) || !fact.testBehaviors?.length) continue;
    byFile.set(fact.path, { source: "pack", facts: fact.testBehaviors, mockedModules: [], fakeTimers: false });
  }
  for (const path of testSide) {
    if (byFile.has(path) || !JS_TS_EXTENSIONS.test(path)) continue;
    let text: string;
    try {
      text = await readFile(join(targetDir, path), "utf-8");
    } catch {
      continue; // unreadable: the call graph skips it too
    }
    const behaviors = extractJsTsTestBehaviors(text, path);
    if (behaviors.facts.length > 0 || behaviors.mockedModules.length > 0 || behaviors.fakeTimers) byFile.set(path, behaviors);
  }
  return byFile;
}

// ── The map ──────────────────────────────────────────────────────────────────

export interface TestsMapInput {
  /** The files to consider ({@link selectTestsMapFiles}). */
  readonly files: readonly FileEntry[];
  readonly imports: Imports;
  readonly callGraph: CallGraph;
  /** Behaviour facts per test-side file ({@link collectTestBehaviors}). */
  readonly behaviors: ReadonlyMap<string, FileTestBehaviors>;
  /** For `summary.untestedSourceFiles` ({@link untestedSources}). */
  readonly classifications?: Classifications;
}

/** Archetypes whose files are not expected to have unit tests of their own. */
const UNTESTED_SKIP_ARCHETYPES: ReadonlySet<string> = new Set(["entrypoint", "config", "types"]);

/**
 * Sources that export functions, minus entrypoint, config and types files:
 * the sources the tests findings judge. One definition, so tests.json's
 * `untestedSourceFiles` and the `Untested summary:` finding count alike.
 */
export function reportableSources(
  sources: readonly SourceTestEntry[],
  classifications?: Classifications,
): SourceTestEntry[] {
  const archetype = new Map((classifications?.files ?? []).map((f) => [f.path, f.archetype]));
  return sources.filter((s) => {
    const a = archetype.get(s.path);
    return s.exportedFunctions > 0 && !(a != null && UNTESTED_SKIP_ARCHETYPES.has(a));
  });
}

/** Reportable sources with exported functions no test reaches at any depth, in input order. */
export function untestedSources(
  sources: readonly SourceTestEntry[],
  classifications?: Classifications,
): SourceTestEntry[] {
  return reportableSources(sources, classifications).filter((s) => s.reach.total === 0 && s.untestedExports.length > 0);
}

const TIER_ORDER: readonly TestTier[] = ["unit", "integration", "e2e", "unknown"];

/** Unit, integration, e2e, unknown, then by test path. */
const byTierThenTest = (a: SourceTestedBy, b: SourceTestedBy): number =>
  TIER_ORDER.indexOf(a.tier) - TIER_ORDER.indexOf(b.tier) || cmp(a.test, b.test);

/** How many of `depths` sit at each depth, keyed in numeric order, zero counts left out. */
function countByDepth(depths: Iterable<number>): Record<string, number> {
  const counts = new Map<number, number>();
  for (const d of depths) counts.set(d, (counts.get(d) ?? 0) + 1);
  const out: Record<string, number> = {};
  for (const d of [...counts.keys()].sort((a, b) => a - b)) out[String(d)] = counts.get(d)!;
  return out;
}

/**
 * A source's nearest tests from every test that reaches it: all depth-1 tests,
 * or, with none, up to {@link NEAREST_TESTS_CAP} at the minimum depth.
 */
function nearestTests(all: readonly SourceTestedBy[]): SourceTestedBy[] {
  if (all.length === 0) return [];
  const min = Math.min(...all.map((t) => t.depth));
  const nearest = all.filter((t) => t.depth === min).sort(byTierThenTest);
  return min === 1 ? nearest : nearest.slice(0, NEAREST_TESTS_CAP);
}

/**
 * The tests map for `input`. Pure: the same input gives the same, sorted
 * output.
 */
export function buildTestsMap(input: TestsMapInput): TestsMap {
  const files = new Map(input.files.map((f) => [f.path, f]));
  const testSide = new Set([...files.values()].filter(isTestSide).map((f) => f.path));
  const sourcePaths = [...files.values()]
    .filter((f) => f.role === "source" && !testSide.has(f.path))
    .map((f) => f.path)
    .sort(cmp);
  const sources = new Set(sourcePaths);

  const out = new Map<string, string[]>();
  for (const edge of input.imports.edges) {
    if (edge.type === "type" || !files.has(edge.from) || !files.has(edge.to) || edge.from === edge.to) continue;
    let list = out.get(edge.from);
    if (list === undefined) out.set(edge.from, (list = []));
    list.push(edge.to);
  }
  const importedByTestSide = new Set<string>();
  for (const from of testSide) for (const to of out.get(from) ?? []) if (testSide.has(to)) importedByTestSide.add(to);
  const known = new Set<string>([
    ...input.imports.edges.map((e) => e.from),
    ...input.imports.external.flatMap((e) => e.importedBy),
    ...input.behaviors.keys(),
  ]);
  const testPaths = [...testSide].filter((p) => !importedByTestSide.has(p) && known.has(p)).sort(cmp);

  // Exported functions per source file, and the calls each file makes into them.
  const exported = new Map<string, Set<string>>();
  for (const fn of input.callGraph.functions) {
    if (!fn.isExported || !sources.has(fn.file) || fn.qualifiedName === "<anonymous>") continue;
    let set = exported.get(fn.file);
    if (set === undefined) exported.set(fn.file, (set = new Set()));
    set.add(fn.qualifiedName);
  }
  const callsFrom = new Map<string, Map<string, Set<string>>>();
  for (const edge of input.callGraph.edges) {
    const names = edge.calleeFile === null ? undefined : exported.get(edge.calleeFile);
    if (names === undefined) continue;
    const name = names.has(edge.callee) ? edge.callee : edge.callee.slice(edge.callee.lastIndexOf(".") + 1);
    if (!names.has(name)) continue;
    let byFile = callsFrom.get(edge.callerFile);
    if (byFile === undefined) callsFrom.set(edge.callerFile, (byFile = new Map()));
    let set = byFile.get(edge.calleeFile!);
    if (set === undefined) byFile.set(edge.calleeFile!, (set = new Set()));
    set.add(name);
  }

  const tests: TestEntry[] = [];
  const testedBy = new Map<string, SourceTestEntry["testedBy"]>();
  const reachedFunctions = new Map<string, Set<string>>();
  for (const test of testPaths) {
    const tier = tierFromPath(test);
    const { reached, helpers } = reach(test, out, testSide);

    const functions = new Map<string, Set<string>>();
    for (const caller of [test, ...helpers]) {
      for (const [file, names] of callsFrom.get(caller) ?? []) {
        let set = functions.get(file);
        if (set === undefined) functions.set(file, (set = new Set()));
        for (const n of names) set.add(n);
      }
    }

    const own = input.behaviors.get(test);
    const mocked = new Set((own?.mockedModules ?? []).map(moduleKey));
    const behaviors: TestBehavior[] = [];
    for (const file of [test, ...helpers]) {
      const found = input.behaviors.get(file);
      if (found === undefined) continue;
      const fileMocks = new Set(found.mockedModules.map(moduleKey));
      for (const fact of found.facts) {
        if (fact.kind === "sleep" && (own?.fakeTimers || found.fakeTimers)) continue;
        const isMocked = fact.module !== undefined && (mocked.has(moduleKey(fact.module)) || fileMocks.has(moduleKey(fact.module)));
        behaviors.push({
          kind: fact.kind,
          file,
          line: fact.line,
          callee: fact.callee,
          source: found.source,
          ...(isMocked ? { mocked: true as const } : {}),
        });
      }
    }
    behaviors.sort((a, b) => cmp(a.file, b.file) || a.line - b.line || cmp(a.kind, b.kind) || cmp(a.callee, b.callee));

    const reachedSources = [...reached].filter(([path]) => sources.has(path));
    for (const [path, depth] of reachedSources) {
      let list = testedBy.get(path);
      if (list === undefined) testedBy.set(path, (list = []));
      list.push({ test, tier, depth });
    }
    const directFiles = reachedSources
      .filter(([, depth]) => depth === 1)
      .map(([path]) => ({ path, depth: 1 }))
      .sort((a, b) => cmp(a.path, b.path));
    const fileDepths = reachedSources.map(([, depth]) => depth);
    const reachedFns = [...functions]
      .flatMap(([file, names]) => [...names].map((name) => ({ file, name })))
      .sort((a, b) => cmp(a.file, b.file) || cmp(a.name, b.name));
    for (const { file, name } of reachedFns) {
      let set = reachedFunctions.get(file);
      if (set === undefined) reachedFunctions.set(file, (set = new Set()));
      set.add(name);
    }

    tests.push({
      path: test,
      tier,
      tierSource: "path",
      reaches: { files: directFiles, byDepth: countByDepth(fileDepths), functions: reachedFns },
      behaviors,
    });
  }

  const sourceEntries: SourceTestEntry[] = sourcePaths.map((path) => {
    const names = exported.get(path) ?? new Set<string>();
    const hit = reachedFunctions.get(path) ?? new Set<string>();
    const all = testedBy.get(path) ?? [];
    const byTier = tierCounts();
    for (const t of all) byTier[t.tier]++;
    return {
      path,
      testedBy: nearestTests(all),
      reach: { byDepth: countByDepth(all.map((t) => t.depth)), byTier, total: all.length },
      exportedFunctions: names.size,
      untestedExports: [...names].filter((n) => !hit.has(n)).sort(cmp),
    };
  });

  const byTier = tierCounts();
  for (const t of tests) byTier[t.tier]++;
  return {
    schemaVersion: TESTS_MAP_SCHEMA_VERSION,
    summary: {
      testFiles: tests.length,
      sourceFiles: sourceEntries.length,
      sourceFilesReached: sourceEntries.filter((s) => s.reach.total > 0).length,
      byTier,
      pairsByDepth: countByDepth([...testedBy.values()].flatMap((list) => list.map((t) => t.depth))),
      untestedSourceFiles: untestedSources(sourceEntries, input.classifications).length,
    },
    tests,
    sources: sourceEntries,
  };
}

const tierCounts = (): Record<TestTier, number> => ({ unit: 0, integration: 0, e2e: 0, unknown: 0 });

/**
 * Every file `test` reaches with its shortest source depth (a 0-1 BFS: a hop
 * into a test-side file costs nothing, into any other file one), and the
 * helpers it reaches through test-side files alone.
 */
function reach(
  test: string,
  out: ReadonlyMap<string, readonly string[]>,
  testSide: ReadonlySet<string>,
): { reached: Map<string, number>; helpers: string[] } {
  const best = new Map<string, number>([[test, 0]]);
  const deque: string[] = [test];
  while (deque.length > 0) {
    const cur = deque.shift()!;
    const depth = best.get(cur)!;
    for (const to of out.get(cur) ?? []) {
      const helperHop = testSide.has(to);
      const next = helperHop ? depth : depth + 1;
      if ((best.get(to) ?? Infinity) <= next) continue;
      best.set(to, next);
      if (helperHop) deque.unshift(to);
      else deque.push(to);
    }
  }
  best.delete(test);
  const helpers = [...best].filter(([p, d]) => d === 0 && testSide.has(p)).map(([p]) => p).sort(cmp);
  return { reached: best, helpers };
}
