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
 *   directly, per callgraph.json: only through a plain named import, so calls
 *   through a namespace, renamed or default import, a re-exporting index
 *   file, a class method or a dynamic call are missed.
 * - **Behaviours** come through one path for every language
 *   ({@link FileTestBehaviors}): JS/TS from lang-kit's table applied to the
 *   TypeScript parse ({@link extractJsTsTestBehaviors}), other languages from
 *   their pack's `testBehaviors` facts. Each sits in the test or a helper it
 *   imports. A JS/TS behaviour is `mocked` true when a mock in the test file,
 *   or in the file holding the call, replaces it ({@link TestMock}), else
 *   false, except a name-only match (`.listen`) on a receiver not known to be
 *   a server, which omits it; a global pattern never matches a name the file
 *   binds itself. A pack behaviour omits `mocked`, as packs report no mocks.
 *
 * Files the call graph leaves out (third-party, mirror copies, minified,
 * generated) are left out here too. Every array is sorted, so the file is
 * byte-stable.
 *
 * @module sourcevision/analyzers/tests-map
 */

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import ts from "@typescript/typescript6";
import {
  matchTestBehavior,
  typescriptTestBehaviorPatterns,
  typescriptTestMockPatterns,
  typescriptTestTimingPatterns,
  type TestBehaviorCall,
  type TestBehaviorFact,
  type TestBehaviorPatternTable,
  type TypescriptTestMockPatterns,
  type TypescriptTestTimingPatterns,
} from "@n-dx/lang-kit";
import {
  NEAREST_TESTS_CAP,
  SCHEMA_VERSION,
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
import { cmp, toFactFileJSON } from "../util/sort.js";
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

/**
 * What one mock in a test file replaces, and so the behaviours it covers:
 * - `module`: calls resolving to the module (`vi.mock("node:child_process")`),
 *   or to one `member` of it (`vi.spyOn(cp, "spawn").mockReturnValue(…)`);
 *   `module` without the `node:` scheme.
 * - `global`: calls through a global (`fetch`, for `vi.stubGlobal("fetch", …)`)
 *   or one member of it (`Date.now`), covering that path and below it.
 * - `timers`: a fake clock (`vi.useFakeTimers()`), covering sleeps and
 *   wall-clock reads.
 */
export type TestMock =
  | { readonly kind: "module"; readonly module: string; readonly member?: string }
  | { readonly kind: "global"; readonly path: string }
  | { readonly kind: "timers" };

/**
 * A behaviour fact with what the built-in JS/TS detection resolved for it, so
 * a mock can be matched to it: the name the call resolves to in its module,
 * or, for a call through a global, the global's path (`Date.now` for
 * `new Date`'s `Date`, `fetch` for `globalThis.fetch`).
 */
export interface ResolvedTestBehaviorFact extends TestBehaviorFact {
  readonly resolvedName?: string;
  readonly globalPath?: string;
  /** A sleep an assertion follows in the same test body ({@link markTimingFacts}). */
  readonly beforeAssertion?: true;
  /** A wall-clock read whose value reaches an assertion ({@link markTimingFacts}). */
  readonly asserted?: true;
  /**
   * For a call matched by method name alone (`.listen`): what its receiver
   * is. `mock` when built from fakes or a mocked module, `server` when its
   * origin or the call's form shows a server, `unknown` otherwise
   * (`history.listen(cb)`); `unknown` leaves `mocked` out.
   */
  readonly receiver?: "mock" | "server" | "unknown";
  /** The module the receiver's origin call resolves to, so a mock of it covers this call. */
  readonly receiverModule?: string;
  /** The name that origin call resolves to in `receiverModule`. */
  readonly receiverName?: string;
}

/** One file's test-behaviour facts, whatever produced them. */
export interface FileTestBehaviors {
  /** `pack` facts carry no mock information: their behaviours omit `mocked`. */
  readonly source: TestBehavior["source"];
  readonly facts: readonly ResolvedTestBehaviorFact[];
  /** What the file's mocks replace; always empty for `pack`. */
  readonly mocks: readonly TestMock[];
}

/** A module name without the `node:` scheme, so `node:fs` and `fs` compare equal. */
const moduleKey = (module: string): string => (module.startsWith("node:") ? module.slice("node:".length) : module);

/** True when `mock` replaces the behaviour `fact` records. */
export function mockCovers(mock: TestMock, fact: ResolvedTestBehaviorFact): boolean {
  switch (mock.kind) {
    case "timers":
      return fact.kind === "sleep" || fact.kind === "wall-clock";
    case "module": {
      const hit = (module: string | undefined, name: string | undefined): boolean =>
        module !== undefined && moduleKey(module) === mock.module && (mock.member === undefined || name === mock.member);
      return hit(fact.module, fact.resolvedName) || hit(fact.receiverModule, fact.receiverName);
    }
    case "global":
      return fact.globalPath !== undefined &&
        (fact.globalPath === mock.path || fact.globalPath.startsWith(`${mock.path}.`));
  }
}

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

/** `expr` without parentheses, `!`, `as`, `satisfies` and `<T>` casts around it. */
function peel(expr: ts.Expression): ts.Expression {
  while (
    ts.isParenthesizedExpression(expr) || ts.isNonNullExpression(expr) || ts.isAsExpression(expr) ||
    ts.isSatisfiesExpression(expr) || ts.isTypeAssertionExpression(expr)
  ) expr = expr.expression;
  return expr;
}

/** `a.b["c"]` (casts peeled) as its root identifier and member names; undefined for anything else. */
function namePath(expr: ts.Expression): { root: ts.Identifier; members: string[] } | undefined {
  const members: string[] = [];
  let e = peel(expr);
  for (;;) {
    if (ts.isPropertyAccessExpression(e)) {
      members.unshift(e.name.text);
      e = peel(e.expression);
    } else if (ts.isElementAccessExpression(e) && stringArg(e.argumentExpression) !== undefined) {
      members.unshift(stringArg(e.argumentExpression)!);
      e = peel(e.expression);
    } else break;
  }
  return ts.isIdentifier(e) ? { root: e, members } : undefined;
}

/** The module a mock call's first argument names: `"m"` or `import("m")`. */
const mockedModule = (arg: ts.Expression | undefined): string | undefined =>
  stringArg(arg) ?? loadedModule(arg);

/** True when `options` is an object literal setting `name: true`. */
function setsOption(options: ts.Expression | undefined, name: string): boolean {
  if (options === undefined || !ts.isObjectLiteralExpression(peel(options))) return false;
  return (peel(options) as ts.ObjectLiteralExpression).properties.some((p) =>
    ts.isPropertyAssignment(p) && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) &&
    p.name.text === name && p.initializer.kind === ts.SyntaxKind.TrueKeyword);
}

/**
 * The call at the top of `call`'s method chain (`spy.mockName(…).x(…)`), and
 * whether a method in the chain is one of `replacements`.
 */
function methodChain(call: ts.CallExpression, replacements: ReadonlySet<string>): { top: ts.Expression; replaced: boolean } {
  let top: ts.Expression = call;
  for (;;) {
    const access = valueParent(top);
    if (access === undefined || !ts.isPropertyAccessExpression(access)) break;
    const next = access.parent;
    if (!ts.isCallExpression(next) || next.expression !== access) break;
    if (replacements.has(access.name.text)) return { top: next, replaced: true };
    top = next;
  }
  return { top, replaced: false };
}

/** The variable `value` is stored in: `const s = value` or `s = value`. */
function heldBy(value: ts.Expression): string | undefined {
  const parent = valueParent(value);
  if (ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name)) return parent.name.text;
  if (
    ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
    ts.isIdentifier(parent.left)
  ) return parent.left.text;
  return undefined;
}

/** The leftmost identifier of a call chain: `expect` in `expect(x).not.toBe(1)`, `it` in `it.each(t)(…)`. */
function callChainRoot(expr: ts.Expression): ts.Identifier | undefined {
  let e = expr;
  for (;;) {
    if (ts.isIdentifier(e)) return e;
    if (ts.isPropertyAccessExpression(e) || ts.isCallExpression(e) || ts.isNonNullExpression(e) || ts.isParenthesizedExpression(e)) e = e.expression;
    else return undefined;
  }
}

/** True when `delay` is a literal zero (casts and parentheses peeled). */
function isZeroLiteral(delay: ts.Expression): boolean {
  const e = peel(delay);
  return ts.isNumericLiteral(e) && Number(e.text) === 0;
}

const within = (outer: ts.Node, inner: ts.Node): boolean => outer.pos <= inner.pos && inner.end <= outer.end;

/** Identifiers in `node` naming one of `names`; a property name (`x.elapsed`, `{ elapsed: 1 }`) is not a reference. */
function references(node: ts.Node, names: ReadonlySet<string>): boolean {
  if (ts.isIdentifier(node)) {
    const p = node.parent;
    const isPropertyName = (ts.isPropertyAccessExpression(p) && p.name === node) || (ts.isPropertyAssignment(p) && p.name === node);
    return names.has(node.text) && !isPropertyName;
  }
  return ts.forEachChild(node, (child) => references(child, names) || undefined) ?? false;
}

/** The variable `node`'s value is stored in: `const v = … node …` or `v = … node …`, within one statement. */
function storedIn(node: ts.Node): string | undefined {
  for (let n = node.parent; n !== undefined && !ts.isBlock(n) && !ts.isSourceFile(n) && !ts.isFunctionLike(n); n = n.parent) {
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name)) return n.name.text;
    if (
      ts.isBinaryExpression(n) && ts.isIdentifier(n.left) && within(n.right, node) &&
      n.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && n.operatorToken.kind <= ts.SyntaxKind.LastAssignment
    ) return n.left.text;
  }
  return undefined;
}

/**
 * Marks a file's real-time facts for the timing findings, from its parse:
 * - a sleep gets `beforeAssertion` when an assertion call starts after it in
 *   the same test body (a function passed to a `testCalls` call);
 * - a wall-clock read gets `asserted` when it sits in an assertion's
 *   arguments, or the variable it is stored in, or one computed from that
 *   (`elapsed = Date.now() - start`), within its test body (or the file, outside
 *   one), is named in an assertion's arguments.
 *
 * Approximate, and it misses: a sleep in a hook or in a helper function the
 * test calls (no test body), assertions made inside a helper, a value passed
 * through a function, an object or a `let` reassigned in another statement,
 * and a comparison asserted by hand (`if (ms > 50) throw …`). Shadowed names
 * are not told apart. Pack facts carry no assertion information, so other
 * languages get neither flag.
 */
function markTimingFacts(
  sf: ts.SourceFile,
  facts: readonly ResolvedTestBehaviorFact[],
  nodes: readonly ts.Node[],
  bindings: ReadonlyMap<string, Binding>,
  timing: TypescriptTestTimingPatterns,
): ResolvedTestBehaviorFact[] {
  if (!facts.some((f) => f.kind === "sleep" || f.kind === "wall-clock")) return [...facts];
  const assertionCalls = new Set(timing.assertionCalls);
  const assertionModules = new Set(timing.assertionModules);
  const testCalls = new Set(timing.testCalls);
  const assertions: ts.CallExpression[] = [];
  const assignments: Array<{ name: string; value: ts.Node }> = [];
  const collect = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const root = callChainRoot(node.expression);
      const binding = root === undefined ? undefined : bindings.get(root.text);
      if (root !== undefined && (assertionCalls.has(root.text) || (binding !== undefined && assertionModules.has(moduleKey(binding.module))))) {
        assertions.push(node);
      }
    }
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer !== undefined) {
      assignments.push({ name: node.name.text, value: node.initializer });
    } else if (
      ts.isBinaryExpression(node) && ts.isIdentifier(node.left) &&
      node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && node.operatorToken.kind <= ts.SyntaxKind.LastAssignment
    ) {
      assignments.push({ name: node.left.text, value: node.right });
    }
    ts.forEachChild(node, collect);
  };
  collect(sf);

  const testBody = (node: ts.Node): ts.Node | undefined => {
    for (let n = node.parent; n !== undefined; n = n.parent) {
      if (!(ts.isArrowFunction(n) || ts.isFunctionExpression(n))) continue;
      const call = n.parent;
      const root = call !== undefined && ts.isCallExpression(call) && call.arguments.includes(n as ts.Expression)
        ? callChainRoot(call.expression)
        : undefined;
      if (root !== undefined && testCalls.has(root.text)) return n;
    }
    return undefined;
  };

  return facts.map((fact, i) => {
    const node = nodes[i];
    if (fact.kind === "sleep") {
      const body = testBody(node);
      const followed = body !== undefined && assertions.some((a) => within(body, a) && a.getStart(sf) >= node.end);
      return followed ? { ...fact, beforeAssertion: true } : fact;
    }
    if (fact.kind !== "wall-clock") return fact;
    const scope = testBody(node) ?? sf;
    const inScope = assertions.filter((a) => within(scope, a));
    if (inScope.some((a) => a.arguments.some((arg) => within(arg, node)))) return { ...fact, asserted: true };
    const first = storedIn(node);
    if (first === undefined) return fact;
    const tainted = new Set([first]);
    for (let grew = true; grew;) {
      grew = false;
      for (const { name, value } of assignments) {
        if (!tainted.has(name) && within(scope, value) && references(value, tainted)) {
          tainted.add(name);
          grew = true;
        }
      }
    }
    return inScope.some((a) => a.arguments.some((arg) => references(arg, tainted))) ? { ...fact, asserted: true } : fact;
  });
}

/** Every name a binding pattern (`a`, `{ a, b: [c] }`) declares. */
function boundNames(name: ts.BindingName, out: Set<string>): void {
  if (ts.isIdentifier(name)) out.add(name.text);
  else for (const el of name.elements) if (!ts.isOmittedExpression(el)) boundNames(el.name, out);
}

/** The names `scope` declares itself: its statements' variables, functions and classes, and a function's parameters. */
function scopeNames(scope: ts.Node): Set<string> {
  const names = new Set<string>();
  if (ts.isFunctionLike(scope)) for (const p of scope.parameters) boundNames(p.name, names);
  if (ts.isCatchClause(scope) && scope.variableDeclaration) boundNames(scope.variableDeclaration.name, names);
  if ((ts.isForStatement(scope) || ts.isForOfStatement(scope) || ts.isForInStatement(scope)) &&
    scope.initializer !== undefined && ts.isVariableDeclarationList(scope.initializer)) {
    for (const d of scope.initializer.declarations) boundNames(d.name, names);
  }
  const statements = ts.isSourceFile(scope) || ts.isBlock(scope) || ts.isModuleBlock(scope) ? scope.statements : [];
  for (const s of statements) {
    if (ts.isVariableStatement(s)) for (const d of s.declarationList.declarations) boundNames(d.name, names);
    else if ((ts.isFunctionDeclaration(s) || ts.isClassDeclaration(s)) && s.name) names.add(s.name.text);
  }
  return names;
}

/** True when a scope around `id` declares its name: a global pattern must not match it. */
function isLocallyBound(id: ts.Identifier, cache: Map<ts.Node, Set<string>>): boolean {
  for (let n: ts.Node | undefined = id.parent; n !== undefined; n = n.parent) {
    let names = cache.get(n);
    if (names === undefined) cache.set(n, (names = scopeNames(n)));
    if (names.has(id.text)) return true;
  }
  return false;
}

/** `expr` without casts, parentheses and `await`. */
function peelAwait(expr: ts.Expression): ts.Expression {
  let e = peel(expr);
  while (ts.isAwaitExpression(e)) e = peel(e.expression);
  return e;
}

/** Every value assigned to each name in the file: declarations and `=` assignments. */
function assignedValues(sf: ts.SourceFile): Map<string, ts.Expression[]> {
  const values = new Map<string, ts.Expression[]>();
  const add = (name: string, value: ts.Expression): void => {
    let list = values.get(name);
    if (list === undefined) values.set(name, (list = []));
    list.push(peelAwait(value));
  };
  const visit = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) add(node.name.text, node.initializer);
    else if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isIdentifier(node.left)) {
      add(node.left.text, node.right);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return values;
}

const mockKey = (m: TestMock): string =>
  m.kind === "module" ? `module\0${m.module}\0${m.member ?? ""}` : m.kind === "global" ? `global\0${m.path}` : "timers";

/**
 * A JS/TS file's test-behaviour facts: each call resolved against the file's
 * imports and `require`s, then matched with lang-kit's `matchTestBehavior`
 * against `table` (lang-kit's TypeScript table by default). The table's mock
 * and fake-timer calls and `mockPatterns` (lang-kit's, experimental) give what
 * the file's mocks replace ({@link TestMock}): a module mock that is not
 * spy-only, a stubbed or assigned global, a spy given a replacement (chained
 * or later on the variable holding it; a bare spy calls the real code), fake
 * timers, and a set system time (`Date`).
 *
 * `timing` (lang-kit's, experimental) drops a sleep whose delay is a literal
 * `0` or absent, which only yields to the event loop, and marks sleeps
 * followed by an assertion and wall-clock values reaching one
 * ({@link markTimingFacts}).
 */
export function extractJsTsTestBehaviors(
  sourceText: string,
  filePath: string,
  table: TestBehaviorPatternTable = typescriptTestBehaviorPatterns,
  mockPatterns: TypescriptTestMockPatterns = typescriptTestMockPatterns,
  timing: TypescriptTestTimingPatterns = typescriptTestTimingPatterns,
): FileTestBehaviors {
  const sf = parseJsTsSource(filePath, sourceText);
  const bindings = collectBindings(sf);
  const factNodes: ts.Node[] = [];
  /** True for a sleep whose delay argument is a literal zero or missing: it only yields. */
  const onlyYields = (node: ts.CallExpression | ts.NewExpression, written: string, binding: Binding | undefined, resolvedName: string | undefined): boolean => {
    const form = timing.sleepDelays.find((d) => d.module === undefined
      ? binding === undefined && written === d.callee
      : binding !== undefined && moduleKey(binding.module) === d.module && resolvedName === d.callee);
    if (form === undefined) return false;
    const delay = node.arguments?.[form.delayArgument];
    return delay === undefined || isZeroLiteral(delay);
  };
  const mockCalls = new Set(table.mockCalls);
  const fakeTimerCalls = new Set(table.fakeTimerCalls);
  const globalStubCalls = new Set(mockPatterns.globalStubCalls);
  const globalObjects = new Set(mockPatterns.globalObjects);
  const spyCalls = new Set(mockPatterns.spyCalls);
  const replacements = new Set(mockPatterns.spyReplacements);
  const systemTimeCalls = new Set(mockPatterns.systemTimeCalls);
  const mockValueCalls = new Set(mockPatterns.mockValueCalls);
  /** Name-only patterns (`.listen`): a match through them alone needs its receiver judged. */
  const isMemberPattern = (p: TestBehaviorPatternTable["patterns"][number]): boolean => p.module === undefined && p.callee.startsWith(".");
  const memberTable: TestBehaviorPatternTable = { ...table, patterns: table.patterns.filter(isMemberPattern) };
  const otherTable: TestBehaviorPatternTable = { ...table, patterns: table.patterns.filter((p) => !isMemberPattern(p)) };
  const scopeCache = new Map<ts.Node, Set<string>>();
  const values = assignedValues(sf);
  const facts: ResolvedTestBehaviorFact[] = [];
  const mocks = new Map<string, TestMock>();
  const addMock = (m: TestMock): void => void mocks.set(mockKey(m), m);
  /** Spies held in a variable, by its name, until a replacement on it is seen. */
  const heldSpies = new Map<string, TestMock[]>();
  const replacedVariables = new Set<string>();

  /** A global path written through a global object (`globalThis.fetch` → `fetch`), if `root` is not imported. */
  const globalPath = (root: string, members: readonly string[]): string | undefined => {
    if (bindings.has(root)) return undefined;
    const path = globalObjects.has(root) ? members : [root, ...members];
    return path.length > 0 ? path.join(".") : undefined;
  };

  /** What `vi.spyOn(target, member)` replaces, once given a replacement. */
  const spyTarget = (target: ts.Expression | undefined, member: string | undefined): TestMock | undefined => {
    const path = target === undefined ? undefined : namePath(target);
    if (path === undefined || member === undefined) return undefined;
    const binding = bindings.get(path.root.text);
    if (binding !== undefined) return path.members.length === 0 ? { kind: "module", module: moduleKey(binding.module), member } : undefined;
    const global = globalPath(path.root.text, [...path.members, member]);
    return global === undefined ? undefined : { kind: "global", path: global };
  };

  /** `call` and the calls its callee chains on: `b()` and `a()` for `a().use().b()`. */
  const chainCalls = (call: ts.Expression): Array<ts.CallExpression | ts.NewExpression> => {
    const out: Array<ts.CallExpression | ts.NewExpression> = [];
    let e: ts.Expression = peelAwait(call);
    while (ts.isCallExpression(e) || ts.isNewExpression(e)) {
      out.push(e);
      const callee = peel(e.expression);
      e = ts.isPropertyAccessExpression(callee) ? peelAwait(callee.expression) : callee;
    }
    return out;
  };
  const lastName = (call: ts.CallExpression | ts.NewExpression): string => {
    const written = calleeText(call.expression);
    return written.slice(written.lastIndexOf(".") + 1);
  };
  const isMockValue = (value: ts.Expression): boolean => {
    if (chainCalls(value).some((c) => mockValueCalls.has(calleeText(c.expression)))) return true;
    const found = (n: ts.Node): boolean =>
      ((ts.isCallExpression(n) && mockValueCalls.has(calleeText(n.expression))) || ts.forEachChild(n, found)) === true;
    return ts.isObjectLiteralExpression(value) && found(value);
  };

  /**
   * What a name-only match's receiver is ({@link ResolvedTestBehaviorFact.receiver}):
   * its origin is every value the file assigns to it (or the call it chains
   * on), and its call's form a numeric port or a `{ port }` argument.
   */
  const judgeReceiver = (node: ts.CallExpression | ts.NewExpression): Pick<ResolvedTestBehaviorFact, "receiver" | "receiverModule" | "receiverName"> => {
    const access = peel(node.expression);
    if (!ts.isPropertyAccessExpression(access)) return { receiver: "unknown" };
    const receiver = peelAwait(access.expression);
    const origins = ts.isIdentifier(receiver) ? values.get(receiver.text) ?? [] : [receiver];
    let mock = false;
    let server = false;
    let origin: Pick<ResolvedTestBehaviorFact, "receiverModule" | "receiverName"> = {};
    for (const value of origins) {
      if (isMockValue(value)) mock = true;
      const calls = chainCalls(value);
      if (calls.some((c) => mockPatterns.serverFactory.test(lastName(c)))) server = true;
      const innermost = calls[calls.length - 1];
      const root = innermost === undefined ? undefined : chainRoot(innermost.expression);
      const binding = root === undefined ? undefined : bindings.get(root.text);
      if (innermost !== undefined && binding !== undefined) {
        origin = { receiverModule: binding.module, receiverName: root === innermost.expression ? binding.imported ?? "default" : lastName(innermost) };
      }
    }
    // `listen(0)`, `listen({ port })`, or a host after the port: `listen(port, "127.0.0.1")`.
    const [first, second] = (node.arguments ?? []).map(peel);
    const portForm = first !== undefined && (ts.isNumericLiteral(first) || (ts.isObjectLiteralExpression(first) &&
      first.properties.some((p) => p.name !== undefined && ts.isIdentifier(p.name) && p.name.text === "port")) ||
      (second !== undefined && stringArg(second) !== undefined));
    return { receiver: mock ? "mock" : server || portForm ? "server" : "unknown", ...origin };
  };

  const visit = (node: ts.Node): void => {
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      const path = namePath(node.left);
      if (path !== undefined && globalObjects.has(path.root.text) && path.members.length > 0) {
        const global = globalPath(path.root.text, path.members);
        if (global !== undefined) addMock({ kind: "global", path: global });
      }
    }
    if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
      const isNew = ts.isNewExpression(node);
      const written = calleeText(node.expression);
      const callee = isNew ? `new ${written}` : written;
      if (ts.isCallExpression(node)) {
        const [first, second] = node.arguments;
        if (mockCalls.has(callee)) {
          const module = mockedModule(first);
          if (module !== undefined && !setsOption(second, mockPatterns.spyOnlyMockOption)) addMock({ kind: "module", module: moduleKey(module) });
        }
        if (fakeTimerCalls.has(callee)) addMock({ kind: "timers" });
        if (systemTimeCalls.has(callee)) addMock({ kind: "global", path: "Date" });
        if (globalStubCalls.has(callee)) {
          const name = stringArg(first);
          if (name !== undefined) addMock({ kind: "global", path: name });
        }
        if (spyCalls.has(callee)) {
          const target = spyTarget(first, stringArg(second));
          if (target !== undefined) {
            const { top, replaced } = methodChain(node, replacements);
            const variable = heldBy(top);
            if (replaced) addMock(target);
            else if (variable !== undefined) heldSpies.set(variable, [...(heldSpies.get(variable) ?? []), target]);
          }
        }
        const access = node.expression;
        if (ts.isPropertyAccessExpression(access) && replacements.has(access.name.text) && ts.isIdentifier(access.expression)) {
          replacedVariables.add(access.expression.text);
        }
      }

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
      // A global pattern does not match a name the file binds (`const fetch = …`).
      const locallyBound = binding === undefined && root !== undefined && isLocallyBound(root, scopeCache);
      const other = locallyBound ? undefined : matchTestBehavior(otherTable, call);
      const byName = other === undefined ? matchTestBehavior(memberTable, call) : undefined;
      const fact = other ?? byName;
      if (fact !== undefined && !(fact.kind === "sleep" && onlyYields(node, written, binding, resolvedName))) {
        factNodes.push(node);
        const path = binding === undefined ? namePath(node.expression) : undefined;
        const global = path === undefined || locallyBound ? undefined : globalPath(path.root.text, path.members);
        facts.push({
          ...fact,
          ...(resolvedName === undefined ? {} : { resolvedName }),
          ...(global === undefined ? {} : { globalPath: global }),
          ...(byName === undefined ? {} : judgeReceiver(node)),
        });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  for (const [variable, targets] of heldSpies) if (replacedVariables.has(variable)) targets.forEach(addMock);
  return {
    source: "builtin",
    facts: markTimingFacts(sf, facts, factNodes, bindings, timing),
    mocks: [...mocks.keys()].sort(cmp).map((k) => mocks.get(k)!),
  };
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
    byFile.set(fact.path, { source: "pack", facts: fact.testBehaviors, mocks: [] });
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
    if (behaviors.facts.length > 0 || behaviors.mocks.length > 0) byFile.set(path, behaviors);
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

/** Running counts by depth as a record keyed in numeric order, zero counts left out. */
function depthRecord(counts: ReadonlyMap<number, number>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const d of [...counts.keys()].sort((a, b) => a - b)) out[String(d)] = counts.get(d)!;
  return out;
}

/**
 * What the map keeps per source while tests are walked: running counts, and
 * only its nearest tests — every depth-1 test, or, with none, at most
 * {@link NEAREST_TESTS_CAP} at the minimum depth seen so far. Never one entry
 * per (test, source) pair: on a very large repository those exhaust the heap.
 */
export class SourceReach {
  readonly byDepth = new Map<number, number>();
  readonly byTier = tierCounts();
  total = 0;
  private min = Infinity;
  private near: SourceTestedBy[] = [];

  add(entry: SourceTestedBy): void {
    this.byDepth.set(entry.depth, (this.byDepth.get(entry.depth) ?? 0) + 1);
    this.byTier[entry.tier]++;
    this.total++;
    if (entry.depth > this.min) return;
    if (entry.depth < this.min) {
      this.min = entry.depth;
      this.near = [];
    }
    this.near.push(entry);
    // Above depth 1 only the first NEAREST_TESTS_CAP in output order are kept.
    if (this.min > 1 && this.near.length > NEAREST_TESTS_CAP) {
      this.near.sort(byTierThenTest);
      this.near.length = NEAREST_TESTS_CAP;
    }
  }

  /** How many tests this keeps by name; bounded except at depth 1. */
  get kept(): number {
    return this.near.length;
  }

  /** The nearest tests in output order. */
  nearest(): SourceTestedBy[] {
    return [...this.near].sort(byTierThenTest);
  }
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
  const testedBy = new Map<string, SourceReach>();
  const pairsByDepth = new Map<number, number>();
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

    // The test's mocks cover its own calls and its helpers'; a helper's mocks its own.
    const ownMocks = input.behaviors.get(test)?.mocks ?? [];
    const behaviors: TestBehavior[] = [];
    for (const file of [test, ...helpers]) {
      const found = input.behaviors.get(file);
      if (found === undefined) continue;
      const mocks = file === test ? ownMocks : [...ownMocks, ...found.mocks];
      for (const fact of found.facts) {
        behaviors.push({
          kind: fact.kind,
          file,
          line: fact.line,
          callee: fact.callee,
          source: found.source,
          ...mockedField(found.source, fact, mocks),
          ...(fact.beforeAssertion ? { beforeAssertion: true as const } : {}),
          ...(fact.asserted ? { asserted: true as const } : {}),
        });
      }
    }
    behaviors.sort((a, b) => cmp(a.file, b.file) || a.line - b.line || cmp(a.kind, b.kind) || cmp(a.callee, b.callee));

    const fileDepths = new Map<number, number>();
    const direct: string[] = [];
    for (const [path, depth] of reached) {
      if (!sources.has(path)) continue;
      let acc = testedBy.get(path);
      if (acc === undefined) testedBy.set(path, (acc = new SourceReach()));
      acc.add({ test, tier, depth });
      fileDepths.set(depth, (fileDepths.get(depth) ?? 0) + 1);
      pairsByDepth.set(depth, (pairsByDepth.get(depth) ?? 0) + 1);
      if (depth === 1) direct.push(path);
    }
    const directFiles = direct.sort(cmp).map((path) => ({ path, depth: 1 }));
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
      reaches: { files: directFiles, byDepth: depthRecord(fileDepths), functions: reachedFns },
      behaviors,
    });
  }

  const sourceEntries: SourceTestEntry[] = sourcePaths.map((path) => {
    const names = exported.get(path) ?? new Set<string>();
    const hit = reachedFunctions.get(path) ?? new Set<string>();
    const acc = testedBy.get(path) ?? new SourceReach();
    return {
      path,
      testedBy: acc.nearest(),
      reach: { byDepth: depthRecord(acc.byDepth), byTier: acc.byTier, total: acc.total },
      exportedFunctions: names.size,
      untestedExports: [...names].filter((n) => !hit.has(n)).sort(cmp),
    };
  });

  const byTier = tierCounts();
  for (const t of tests) byTier[t.tier]++;
  return {
    schemaVersion: SCHEMA_VERSION,
    summary: {
      testFiles: tests.length,
      sourceFiles: sourceEntries.length,
      sourceFilesReached: sourceEntries.filter((s) => s.reach.total > 0).length,
      byTier,
      pairsByDepth: depthRecord(pairsByDepth),
      untestedSourceFiles: untestedSources(sourceEntries, input.classifications).length,
    },
    tests,
    sources: sourceEntries,
  };
}

const tierCounts = (): Record<TestTier, number> => ({ unit: 0, integration: 0, e2e: 0, unknown: 0 });

/**
 * A behaviour's `mocked`: absent when the analysis could not confirm a real
 * behaviour of this kind (a pack's facts carry no mock information; a
 * name-only match on a receiver not known to be a server may be no bind at
 * all), `true` when a mock replaces it or its receiver is built from mocks,
 * else `false`.
 */
function mockedField(
  source: TestBehavior["source"],
  fact: ResolvedTestBehaviorFact,
  mocks: readonly TestMock[],
): { mocked?: boolean } {
  if (source === "pack") return {};
  if (fact.receiver === "mock" || mocks.some((m) => mockCovers(m, fact))) return { mocked: true };
  return fact.receiver === "unknown" ? {} : { mocked: false };
}

/**
 * tests.json's text: canonical JSON with one compact line per `tests[]` and
 * `sources[]` entry, so line tools can read entries; the layout is not a
 * contract, the JSON document is.
 */
export const testsMapJSON = (map: TestsMap): string => toFactFileJSON(map, { compactArrays: ["tests", "sources"] });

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
