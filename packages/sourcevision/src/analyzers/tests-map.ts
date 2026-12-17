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
import { join, posix } from "node:path";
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
import { FIXTURE_DIRS } from "./infrastructure.js";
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
 * The kinds of behaviour a fake clock replaces: sleeps, `Date` reads, and
 * `performance.now()` reads ({@link clockKindOf}). Finer than a behaviour's
 * `wall-clock` kind, and never written to tests.json.
 */
export type ClockKind = "sleep" | "date" | "performance";
const CLOCK_KINDS: readonly ClockKind[] = ["sleep", "date", "performance"];

/**
 * What one mock in a test file replaces, and so the behaviours it covers:
 * - `module`: calls resolving to the module (`vi.mock("node:child_process")`),
 *   or to one `member` of it (`vi.spyOn(cp, "spawn").mockReturnValue(…)`);
 *   `module` without the `node:` scheme. A relative path names a project
 *   helper file, whose behaviours {@link buildTestsMap} marks as mocked, and
 *   matches a fact's module only when both name the same file.
 *   `factory` says how a whole-module mock builds the module: absent, an
 *   automock, which loads the original (its top-level code runs) and fakes
 *   its functions; `replace`, a factory standing in for it; `keep`, a factory
 *   that loads the original (`importOriginal`, `vi.importActual`), which
 *   leaves a helper real. `deferred` for a call that is not hoisted
 *   (`vi.doMock`): it replaces a helper only where a later dynamic `import()`
 *   in the same body loads it ({@link UseRef.mocked}). `spy` for a member a
 *   spy replaces, which a `promisify` wrapper made before it bypasses.
 * - `global`: calls through a global (`fetch`, for `vi.stubGlobal("fetch", …)`)
 *   or one member of it (`Date.now`), covering that path and below it.
 * - `timers`: a fake clock (`vi.useFakeTimers()`), covering sleeps and
 *   wall-clock reads, or only the `fakes` its `toFake` list names. `scoped`
 *   when it covers one test or suite, not the whole file: the facts it covers
 *   then carry {@link ResolvedTestBehaviorFact.clockCovered} instead.
 */
export type TestMock =
  | {
    readonly kind: "module";
    readonly module: string;
    readonly member?: string;
    readonly factory?: "replace" | "keep";
    readonly deferred?: true;
    readonly spy?: true;
  }
  | { readonly kind: "global"; readonly path: string }
  | { readonly kind: "timers"; readonly fakes?: readonly ClockKind[]; readonly scoped?: true };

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
  /** The top-level declaration whose function body holds the call; absent for code that runs on load. */
  readonly holder?: string;
  /** A sleep or clock read a fake clock of its own file covers at the call ({@link clockCoverage}). */
  readonly clockCovered?: true;
  /** A network call whose target is this machine ({@link loopbackJudge}). */
  readonly loopback?: true;
  /** A call through a `promisify` wrapper, which holds the function it was given. */
  readonly promisified?: true;
}

/** How a use reaches its target: a top-level declaration of the same file, an import binding, or a whole module. */
export type UseTarget =
  | { readonly local: string; readonly member?: string }
  | { readonly binding: string; readonly member?: string }
  | { readonly spec: string };

/** One reference in a file to a top-level declaration or a relative import ({@link collectUses}). */
export interface UseRef {
  /** The top-level declaration the reference sits in; absent for code that runs on load. */
  readonly from?: string;
  readonly target: UseTarget;
  /** True when the reference runs its target: called, constructed, or handed straight to a hook or test. */
  readonly call: boolean;
  /** The kinds this file's fake clock covers where the reference sits. */
  readonly clock?: readonly ClockKind[];
  /** A dynamic `import()` that a `vi.doMock` of the same module earlier in its body replaces. */
  readonly mocked?: true;
}

/** An import of a relative module: what a local name is bound to. */
export interface UseImport {
  readonly spec: string;
  readonly kind: "named" | "namespace" | "default";
  /** For `named`: the exported name. */
  readonly imported?: string;
}

/**
 * What a JS/TS file declares, exports and uses, so {@link buildTestsMap} can
 * follow which helper functions a test runs. Only relative imports are kept.
 */
export interface FileUses {
  /** Top-level declarations: functions, classes and variables (`default` for an anonymous default export). */
  readonly holders: ReadonlySet<string>;
  /** Local name → the relative module import binding it. */
  readonly imports: ReadonlyMap<string, UseImport>;
  readonly refs: readonly UseRef[];
  /** Exported name → the local name it exports. */
  readonly exports: ReadonlyMap<string, string>;
  /** `export … from`: `names` maps exported to imported name (`*` for `export * as ns`); absent for `export *`. */
  readonly reExports: ReadonlyArray<{ readonly spec: string; readonly names?: ReadonlyMap<string, string> }>;
  /**
   * A top-level object literal's (a variable's, or `default`) followable
   * members: property → the node a call through it runs, a same-file
   * function or class it names, or its own inline function (`helpers.start`).
   */
  readonly members: ReadonlyMap<string, ReadonlyMap<string, string>>;
  /** Every relative module the file names in an import, re-export, `require` or `import()`. */
  readonly specs: ReadonlySet<string>;
}

/** One file's test-behaviour facts, whatever produced them. */
export interface FileTestBehaviors {
  /** `pack` facts carry no mock information: their behaviours omit `mocked`. */
  readonly source: TestBehavior["source"];
  readonly facts: readonly ResolvedTestBehaviorFact[];
  /** What the file's mocks replace; always empty for `pack`. */
  readonly mocks: readonly TestMock[];
  /**
   * What the file declares and uses (JS/TS only). Absent: every helper it
   * imports counts whole, as called, and its facts run on load.
   */
  readonly uses?: FileUses;
}

/** A module name without the `node:` scheme, so `node:fs` and `fs` compare equal. */
const moduleKey = (module: string): string => (module.startsWith("node:") ? module.slice("node:".length) : module);

/**
 * The clock kind a fake clock must fake to cover `fact`: a sleep's, a
 * `performance.now()` read's (the global, or `now` from `perf_hooks`), or for
 * any other wall-clock read `date`; undefined for a behaviour no clock serves.
 */
export function clockKindOf(
  fact: ResolvedTestBehaviorFact,
  performance: TypescriptTestMockPatterns["performanceClock"] = typescriptTestMockPatterns.performanceClock,
): ClockKind | undefined {
  if (fact.kind === "sleep") return "sleep";
  if (fact.kind !== "wall-clock") return undefined;
  const viaModule = fact.module !== undefined && moduleKey(fact.module) === performance.module;
  return viaModule || performance.callees.includes(fact.globalPath ?? fact.callee) ? "performance" : "date";
}

const JS_TS_SPEC_EXTENSION = /\.(?:[cm]?[jt]sx?)$/i;

/** The file a relative `spec` written in `from` names, without its extension or `/index`. */
const specStem = (from: string, spec: string): string =>
  posix.normalize(posix.join(posix.dirname(from), spec)).replace(JS_TS_SPEC_EXTENSION, "").replace(/\/index$/, "");

/**
 * True when `mock` replaces the behaviour `fact` records; a `scoped` fake
 * clock never does here, nor a spy a call through a `promisify` wrapper.
 * Given `files` (where the mock and the fact are written), a relative module
 * on either side matches only a relative one naming the same file; without
 * them, modules compare as written.
 */
export function mockCovers(
  mock: TestMock,
  fact: ResolvedTestBehaviorFact,
  files?: { readonly mock: string; readonly fact: string },
): boolean {
  switch (mock.kind) {
    case "timers": {
      const kind = clockKindOf(fact);
      return !mock.scoped && kind !== undefined && (mock.fakes === undefined || mock.fakes.includes(kind));
    }
    case "module": {
      if (mock.spy && fact.promisified) return false;
      const same = (module: string): boolean => {
        const relative = isRelativeSpec(module);
        if (files === undefined || (!relative && !isRelativeSpec(mock.module))) return moduleKey(module) === mock.module;
        return relative && isRelativeSpec(mock.module) && specStem(files.fact, module) === specStem(files.mock, mock.module);
      };
      const hit = (module: string | undefined, name: string | undefined): boolean =>
        module !== undefined && same(module) && (mock.member === undefined || name === mock.member);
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
  /** How the name is bound: one export, the whole module, or its default export. */
  readonly kind: UseImport["kind"];
  /** Bound by a variable declaration (`require`, `import()`), in whatever scope that sits. */
  readonly fromVariable?: true;
  /** For `fromVariable`: the declaration's initializer, which loads the module. */
  readonly load?: ts.Expression;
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
        if (clause.name) bindings.set(clause.name.text, { module, kind: "default" });
        const named = clause.namedBindings;
        if (named && ts.isNamespaceImport(named)) bindings.set(named.name.text, { module, kind: "namespace" });
        if (named && ts.isNamedImports(named)) {
          for (const el of named.elements) {
            if (el.isTypeOnly) continue;
            bindings.set(el.name.text, { module, imported: (el.propertyName ?? el.name).text, kind: "named" });
          }
        }
      }
    } else if (ts.isVariableDeclaration(node)) {
      const module = loadedModule(node.initializer);
      if (module !== undefined) {
        const load = node.initializer!;
        if (ts.isIdentifier(node.name)) bindings.set(node.name.text, { module, kind: "namespace", fromVariable: true, load });
        else if (ts.isObjectBindingPattern(node.name)) {
          for (const el of node.name.elements) {
            if (!ts.isIdentifier(el.name)) continue;
            const imported = el.propertyName && ts.isIdentifier(el.propertyName) ? el.propertyName.text : el.name.text;
            bindings.set(el.name.text, { module, imported, kind: "named", fromVariable: true, load });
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

/** True when `fn` is a function whose body calls `name`: `() => resolve(v)` or `() => { resolve(); }`. */
function callsName(fn: ts.Expression, name: string): boolean {
  const f = peel(fn);
  if (!(ts.isArrowFunction(f) || ts.isFunctionExpression(f))) return false;
  const isCall = (e: ts.Expression): boolean => {
    const c = peel(e);
    return ts.isCallExpression(c) && ts.isIdentifier(c.expression) && c.expression.text === name;
  };
  if (!ts.isBlock(f.body)) return isCall(f.body);
  return f.body.statements.some((s) => ts.isExpressionStatement(s) && isCall(s.expression));
}

/**
 * True when `call` settles a waited-on `new Promise(executor)` it sits in
 * through the executor's resolver: passed itself
 * (`new Promise((r) => setTimeout(r, n))`), or called by a function passed
 * (`setTimeout(() => resolve(v), n)`) whose handle is not kept, as a time
 * limit's is (`t = setTimeout(…)`). The caller waits for that call, so it
 * counts as awaited. A timer that only rejects is no wait.
 */
function resolvesWaitedPromise(call: ts.CallExpression): boolean {
  if (call.arguments.length === 0) return false;
  for (let node: ts.Node = call.parent; node !== undefined; node = node.parent) {
    if (!(ts.isArrowFunction(node) || ts.isFunctionExpression(node))) continue;
    const promise = node.parent;
    const resolver = node.parameters[0]?.name;
    if (
      promise !== undefined && ts.isNewExpression(promise) &&
      ts.isIdentifier(promise.expression) && promise.expression.text === "Promise" &&
      promise.arguments?.[0] === node && resolver !== undefined && ts.isIdentifier(resolver)
    ) {
      const name = resolver.text;
      const passed = call.arguments.some((a) => ts.isIdentifier(a) && a.text === name);
      const wrapped = !passed && heldBy(call) === undefined && call.arguments.some((a) => callsName(a, name));
      if (passed || wrapped) return isWaitedOn(promise);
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
 * How a module mock's second argument builds the module ({@link TestMock}):
 * undefined for none or an options object (an automock), `keep` for a
 * factory function that loads the original (its first parameter called, or
 * one of `actualCalls`), else `replace`.
 */
function factoryOf(arg: ts.Expression | undefined, actualCalls: ReadonlySet<string>): "replace" | "keep" | undefined {
  const fn = arg === undefined ? undefined : peel(arg);
  if (fn === undefined || ts.isObjectLiteralExpression(fn)) return undefined;
  if (!ts.isArrowFunction(fn) && !ts.isFunctionExpression(fn)) return "replace";
  const param = fn.parameters[0]?.name;
  const original = param !== undefined && ts.isIdentifier(param) ? param.text : undefined;
  const loadsOriginal = (n: ts.Node): boolean =>
    (ts.isCallExpression(n) && (actualCalls.has(calleeText(n.expression)) ||
      (original !== undefined && ts.isIdentifier(n.expression) && n.expression.text === original))) ||
    ts.forEachChild(n, loadsOriginal) === true;
  return loadsOriginal(fn.body) ? "keep" : "replace";
}

/** The function-like node holding `node`, or its file. */
function enclosingBody(node: ts.Node): ts.Node {
  for (let n = node.parent; n !== undefined; n = n.parent) if (ts.isFunctionLike(n)) return n;
  return node.getSourceFile();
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
  m.kind === "module"
    ? `module\0${m.module}\0${m.member ?? ""}\0${m.factory ?? ""}\0${m.deferred ? "deferred" : ""}\0${m.spy ? "spy" : ""}`
    : m.kind === "global" ? `global\0${m.path}` : `timers\0${m.fakes?.join(",") ?? "*"}\0${m.scoped ? "scoped" : ""}`;

// ── Helper uses ──────────────────────────────────────────────────────────────

const hasModifier = (s: ts.Statement, kind: ts.SyntaxKind): boolean =>
  ts.canHaveModifiers(s) && (ts.getModifiers(s) ?? []).some((m) => m.kind === kind);

const isRelativeSpec = (spec: string): boolean => spec.startsWith(".");

const isFunctionValue = (e: ts.Expression): boolean =>
  ts.isArrowFunction(e) || ts.isFunctionExpression(e) || ts.isClassExpression(e);

/** A top-level object literal member's key, and the node holding its own function (absent: its value is not one). */
function objectMember(p: ts.ObjectLiteralElementLike): { key?: string; fn?: ts.Node } {
  const key = p.name !== undefined && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) ? p.name.text : undefined;
  if (ts.isMethodDeclaration(p) || ts.isAccessor(p)) return { key, fn: p };
  if (ts.isPropertyAssignment(p) && isFunctionValue(peel(p.initializer))) return { key, fn: p.initializer };
  return { key };
}

/**
 * The holder of code in a top-level declaration named `name` whose value is
 * `value`: the declaration when the value is itself a function or class, an
 * object literal's member (`name.key`) when `node` is in that member's own
 * function, and undefined (it runs on load) for any other value.
 */
function valueHolder(name: string, value: ts.Expression, node: ts.Node): string | undefined {
  const e = peel(value);
  if (isFunctionValue(e)) return name;
  if (!ts.isObjectLiteralExpression(e)) return undefined;
  for (const p of e.properties) {
    const { key, fn } = objectMember(p);
    if (key !== undefined && fn !== undefined && within(fn, node)) return `${name}.${key}`;
  }
  return undefined;
}

/**
 * The top-level declaration whose function body holds `node`: a function or
 * class (`default` when anonymous), a variable whose initializer is a
 * function or class, or a top-level object literal's member function
 * ({@link valueHolder}). Undefined for code that runs when the file loads,
 * including code in any other initializer: a `new Promise` executor, a
 * `.map` callback, an IIFE.
 */
function holderOf(node: ts.Node): string | undefined {
  let child: ts.Node = node;
  let inFunction = false;
  for (let n = node.parent; n !== undefined; child = n, n = n.parent) {
    if (ts.isSourceFile(n)) {
      if (ts.isFunctionDeclaration(child) || ts.isClassDeclaration(child)) return child.name?.text ?? "default";
      if (!inFunction) return undefined;
      if (ts.isVariableStatement(child)) {
        const decl = child.declarationList.declarations.find((d) => within(d, node));
        return decl?.initializer !== undefined && ts.isIdentifier(decl.name) ? valueHolder(decl.name.text, decl.initializer, node) : undefined;
      }
      return ts.isExportAssignment(child) ? valueHolder("default", child.expression, node) : undefined;
    }
    if (ts.isFunctionLike(n)) inFunction = true;
  }
  return undefined;
}

/** A file's top-level declarations, what it exports, its relative re-exports and its object literals' members. */
function declarations(sf: ts.SourceFile): Pick<FileUses, "holders" | "exports" | "reExports" | "members"> {
  const holders = new Set<string>();
  const exports = new Map<string, string>();
  const reExports: Array<FileUses["reExports"][number]> = [];
  const literals: Array<[name: string, literal: ts.ObjectLiteralExpression]> = [];
  for (const s of sf.statements) {
    const exported = hasModifier(s, ts.SyntaxKind.ExportKeyword);
    if (ts.isFunctionDeclaration(s) || ts.isClassDeclaration(s)) {
      const name = s.name?.text ?? "default";
      holders.add(name);
      if (exported) exports.set(hasModifier(s, ts.SyntaxKind.DefaultKeyword) ? "default" : name, name);
    } else if (ts.isVariableStatement(s)) {
      for (const d of s.declarationList.declarations) {
        if (!ts.isIdentifier(d.name)) continue;
        holders.add(d.name.text);
        if (exported) exports.set(d.name.text, d.name.text);
        const value = d.initializer === undefined ? undefined : peel(d.initializer);
        if (value !== undefined && ts.isObjectLiteralExpression(value)) literals.push([d.name.text, value]);
      }
    } else if (ts.isExportDeclaration(s) && !s.isTypeOnly) {
      const clause = s.exportClause;
      const spec = s.moduleSpecifier === undefined ? undefined : stringArg(s.moduleSpecifier);
      const named = (el: ts.ExportSpecifier): [string, string] => [el.name.text, (el.propertyName ?? el.name).text];
      if (s.moduleSpecifier === undefined) {
        if (clause !== undefined && ts.isNamedExports(clause)) {
          for (const el of clause.elements) if (!el.isTypeOnly) exports.set(...named(el));
        }
      } else if (spec !== undefined && isRelativeSpec(spec)) {
        if (clause === undefined) reExports.push({ spec });
        else if (ts.isNamespaceExport(clause)) reExports.push({ spec, names: new Map([[clause.name.text, "*"]]) });
        else reExports.push({ spec, names: new Map(clause.elements.filter((el) => !el.isTypeOnly).map(named)) });
      }
    } else if (ts.isExportAssignment(s) && !s.isExportEquals) {
      const e = peel(s.expression);
      if (ts.isIdentifier(e)) exports.set("default", e.text);
      else if (isFunctionValue(e) || ts.isObjectLiteralExpression(e)) {
        holders.add("default");
        exports.set("default", "default");
        if (ts.isObjectLiteralExpression(e)) literals.push(["default", e]);
      }
    }
  }
  // A member names a same-file function or class (`{ start }`, `start: start`), or is its own function.
  const members = new Map<string, Map<string, string>>();
  for (const [name, literal] of literals) {
    const own = new Map<string, string>();
    for (const p of literal.properties) {
      const { key, fn } = objectMember(p);
      if (key === undefined) continue;
      const named = ts.isShorthandPropertyAssignment(p) ? p.name
        : ts.isPropertyAssignment(p) ? peel(p.initializer) : undefined;
      if (fn !== undefined) own.set(key, `${name}.${key}`);
      else if (named !== undefined && ts.isIdentifier(named) && holders.has(named.text)) own.set(key, named.text);
    }
    if (own.size > 0) members.set(name, own);
  }
  return { holders, exports, reExports, members };
}

/** True when `id` reads a value: not a declaration, property, label or import/export name. */
function isReference(id: ts.Identifier): boolean {
  const p = id.parent;
  if (ts.isPropertyAccessExpression(p)) return p.expression === id;
  if (
    ts.isQualifiedName(p) || ts.isImportSpecifier(p) || ts.isImportClause(p) || ts.isNamespaceImport(p) ||
    ts.isExportSpecifier(p) || ts.isImportEqualsDeclaration(p) || ts.isNamespaceExport(p) || ts.isExportAssignment(p) ||
    ts.isBreakOrContinueStatement(p) || ts.isLabeledStatement(p) || ts.isJsxAttribute(p)
  ) return false;
  if (ts.isBindingElement(p) || ts.isPropertyAssignment(p) || ts.isVariableDeclaration(p) || ts.isParameter(p) || ts.isPropertyDeclaration(p)) {
    return p.initializer === id;
  }
  if (
    ts.isFunctionDeclaration(p) || ts.isFunctionExpression(p) || ts.isClassDeclaration(p) || ts.isClassExpression(p) ||
    ts.isMethodDeclaration(p) || ts.isGetAccessorDeclaration(p) || ts.isSetAccessorDeclaration(p) || ts.isEnumMember(p) ||
    ts.isEnumDeclaration(p) || ts.isPropertySignature(p) || ts.isMethodSignature(p)
  ) return p.name !== id;
  return true;
}

/** `node` with the parentheses, `!` and casts around it: the node its value is used as. */
function outerValue(node: ts.Expression): ts.Expression {
  let e = node;
  for (let p = e.parent; ; p = e.parent) {
    if (
      (ts.isParenthesizedExpression(p) || ts.isNonNullExpression(p) || ts.isAsExpression(p) || ts.isSatisfiesExpression(p)) &&
      p.expression === e
    ) e = p;
    else return e;
  }
}

/** True when `fn` is a function handed straight to a call whose chain root is one of `calls`. */
function isArgumentOf(fn: ts.Node, calls: ReadonlySet<string>): boolean {
  const call = fn.parent;
  return call !== undefined && ts.isCallExpression(call) && call.arguments.some((a) => a === fn) &&
    calls.has(callChainRoot(call.expression)?.text ?? "");
}

/**
 * How `id` is used: the member it is read through (`h.f`, `h["f"]`), and
 * whether that runs: called, constructed, a tag or JSX tag, or handed straight
 * to one of `runCalls` (a hook or test: `beforeEach(setup)`).
 */
function useOf(id: ts.Identifier, runCalls: ReadonlySet<string>): { member?: string; call: boolean } {
  let top = outerValue(id);
  let member: string | undefined;
  let computed = false;
  const p = top.parent;
  if (ts.isPropertyAccessExpression(p) && p.expression === top) {
    member = p.name.text;
    top = outerValue(p);
  } else if (ts.isElementAccessExpression(p) && p.expression === top) {
    member = stringArg(p.argumentExpression);
    computed = member === undefined;
    top = outerValue(p);
  }
  const q = top.parent;
  const call = !computed && (
    ((ts.isCallExpression(q) || ts.isNewExpression(q)) && q.expression === top) ||
    (ts.isTaggedTemplateExpression(q) && q.tag === top) ||
    ((ts.isJsxOpeningElement(q) || ts.isJsxSelfClosingElement(q)) && q.tagName === top) ||
    (ts.isCallExpression(q) && q.arguments.some((a) => a === top) && runCalls.has(callChainRoot(q.expression)?.text ?? ""))
  );
  return { ...(member === undefined ? {} : { member }), call };
}

/** True when a scope below the file declares `id`'s name, so it is not the top-level one. */
function isShadowed(id: ts.Identifier, cache: Map<ts.Node, Set<string>>): boolean {
  for (let n: ts.Node | undefined = id.parent; n !== undefined && !ts.isSourceFile(n); n = n.parent) {
    let names = cache.get(n);
    if (names === undefined) cache.set(n, (names = scopeNames(n)));
    if (names.has(id.text)) return true;
  }
  return false;
}

/** True when `call` (`require(…)`, `import(…)`) is the value of a variable declaration, awaited or not. */
function isBoundLoad(call: ts.Node): boolean {
  let top = call;
  while (top.parent !== undefined && (ts.isAwaitExpression(top.parent) || ts.isParenthesizedExpression(top.parent))) top = top.parent;
  return ts.isVariableDeclaration(top.parent) && top.parent.initializer === top;
}

/**
 * What `sf` declares and uses ({@link FileUses}): every reference to a
 * top-level declaration or a relative import binding, with the declaration
 * it sits in and whether it runs its target, and every `require`/`import()`
 * of a relative module whose result is not bound (a whole-module use).
 */
function collectUses(
  sf: ts.SourceFile,
  bindings: ReadonlyMap<string, Binding>,
  runCalls: ReadonlySet<string>,
  clockAt: (node: ts.Node) => readonly ClockKind[] | undefined,
  scopeCache: Map<ts.Node, Set<string>>,
  mockedLoad: (load: ts.Node) => boolean,
): FileUses {
  const { holders, exports, reExports, members } = declarations(sf);
  const imports = new Map<string, UseImport>();
  for (const [name, b] of bindings) {
    if (isRelativeSpec(b.module)) imports.set(name, { spec: b.module, kind: b.kind, ...(b.imported === undefined ? {} : { imported: b.imported }) });
  }
  const refs: UseRef[] = [];
  const specs = new Set<string>();
  const ref = (node: ts.Node, target: UseTarget, call: boolean, load?: ts.Node): void => {
    const from = holderOf(node);
    const clock = clockAt(node);
    const mocked = load !== undefined && mockedLoad(load);
    refs.push({ ...(from === undefined ? {} : { from }), target, call, ...(clock === undefined ? {} : { clock }), ...(mocked ? { mocked } : {}) });
  };
  const visit = (node: ts.Node): void => {
    if (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) return;
    if (ts.isTypeNode(node) && !ts.isExpressionWithTypeArguments(node)) return;
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      const spec = node.moduleSpecifier === undefined ? undefined : stringArg(node.moduleSpecifier);
      const typeOnly = ts.isImportDeclaration(node) ? node.importClause?.isTypeOnly === true : node.isTypeOnly;
      if (spec !== undefined && isRelativeSpec(spec) && !typeOnly) specs.add(spec);
      return;
    }
    if (ts.isCallExpression(node)) {
      const spec = loadedModule(node);
      if (spec !== undefined && isRelativeSpec(spec)) {
        specs.add(spec);
        if (!isBoundLoad(node)) ref(node, { spec }, false, node);
      }
    }
    if (ts.isIdentifier(node) && isReference(node)) {
      const name = node.text;
      const binding = imports.get(name);
      const statically = binding !== undefined && !(bindings.get(name)?.fromVariable ?? false);
      // A `require`/`import()` binding is declared in a scope of its own: no shadow check.
      if ((binding !== undefined || holders.has(name)) && !((statically || binding === undefined) && isShadowed(node, scopeCache))) {
        const { member, call } = useOf(node, runCalls);
        const at = member === undefined ? {} : { member };
        if (binding !== undefined) ref(node, { binding: name, ...at }, call, bindings.get(name)?.load);
        else if (holderOf(node) !== name) ref(node, { local: name, ...at }, call);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return { holders, imports, refs, exports, reExports, specs, members };
}

// ── Fake-clock scope ─────────────────────────────────────────────────────────

/**
 * A fake-timer call's reach: the kinds it fakes; the function body it covers
 * (absent: the whole file); within `body`, the test or hook body holding the
 * call, only code starting at or after `from`; and none of `except`, hooks
 * that run before the call does.
 */
interface ClockCover {
  readonly kinds: readonly ClockKind[];
  readonly range?: ts.Node;
  readonly body?: ts.Node;
  readonly from?: number;
  readonly except?: readonly ts.Node[];
}

/** True when `cover` reaches the code at `node`. */
const coverReaches = (cover: ClockCover, node: ts.Node): boolean =>
  (cover.range === undefined || within(cover.range, node)) &&
  !(cover.except ?? []).some((e) => within(e, node)) &&
  !(cover.body !== undefined && within(cover.body, node) && node.getStart() < cover.from!);

/** A property's written name, when it is an identifier or a string. */
const propertyName = (p: ts.ObjectLiteralElementLike): string | undefined =>
  p.name !== undefined && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) ? p.name.text : undefined;

/** A property's plain-string list value (`["Date"]`), or undefined for any other value. */
function stringList(p: ts.ObjectLiteralElementLike): string[] | undefined {
  if (!ts.isPropertyAssignment(p)) return undefined;
  const list = peel(p.initializer);
  if (!ts.isArrayLiteralExpression(list)) return undefined;
  const names = list.elements.map((e) => stringArg(e));
  return names.every((n) => n !== undefined) ? (names as string[]) : undefined;
}

/** A property's boolean literal value, or undefined for any other value. */
function booleanValue(p: ts.ObjectLiteralElementLike): boolean | undefined {
  if (!ts.isPropertyAssignment(p)) return undefined;
  const v = peel(p.initializer);
  return v.kind === ts.SyntaxKind.TrueKeyword ? true : v.kind === ts.SyntaxKind.FalseKeyword ? false : undefined;
}

/**
 * The kinds `vi.useFakeTimers(options)` fakes. All, unless every option is
 * one read here: `toFake` (once) keeps the kinds its names fake, `Date` and
 * `performance` each their own clock; Jest's `doNotFake` drops the kinds its
 * names fake; `legacyFakeTimers: true` drops both clocks; an advance option
 * set `true` (`shouldAdvanceTime`, `advanceTimers`) drops sleeps, which then
 * wait about their real delay; `now` only sets where the clock starts. Any
 * other option, a list that is not plain strings or a value that is not a
 * literal fakes all.
 */
function fakedKinds(options: ts.Expression | undefined, words: TypescriptTestMockPatterns): ClockKind[] {
  const all = [...CLOCK_KINDS];
  const o = options === undefined ? undefined : peel(options);
  if (o === undefined || !ts.isObjectLiteralExpression(o)) return all;
  const { option, sleep, wallClock } = words.fakeTimerOptions;
  const kindsNamed = (names: readonly string[]): ClockKind[] => all.filter((k) => names.some((n) =>
    k === "sleep" ? sleep.includes(n)
      : k === "performance" ? n === words.performanceClock.name
        : n !== words.performanceClock.name && wallClock.includes(n)));
  let kinds = all;
  let listed = false;
  for (const p of o.properties) {
    const name = propertyName(p);
    if (name === undefined) return all;
    if (words.fakeTimerClockStartOptions.includes(name) && (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p))) continue;
    if (name === option || name === words.fakeTimerExcludeOption) {
      const names = stringList(p);
      if (names === undefined || (name === option && listed)) return all;
      const named = kindsNamed(names);
      kinds = kinds.filter((k) => named.includes(k) === (name === option));
      listed ||= name === option;
      continue;
    }
    const value = name === words.fakeTimerLegacyOption || words.fakeTimerAdvanceOptions.includes(name) ? booleanValue(p) : undefined;
    if (value === undefined) return all;
    const dropped: readonly ClockKind[] = !value ? [] : name === words.fakeTimerLegacyOption ? ["date", "performance"] : ["sleep"];
    kinds = kinds.filter((k) => !dropped.includes(k));
  }
  return kinds;
}

/**
 * Where each fake-timer call in a file applies ({@link ClockCover}): in a test
 * body, that test; in a hook, the suite body the hook sits in (the file, at
 * the top), less the suite's own once-before hooks (`beforeAll`) when the
 * call is in another hook, as those run first; anywhere else (the top of the
 * file, a suite body, a function whose callers are not followed), the whole
 * file. In the test or hook body holding the call, only code from the call
 * on. `vi.useRealTimers()` is not read.
 */
function clockCovers(
  sf: ts.SourceFile,
  calls: ReadonlyArray<{ readonly call: ts.CallExpression; readonly kinds: readonly ClockKind[] }>,
  timing: TypescriptTestTimingPatterns,
): ClockCover[] {
  const testCalls = new Set(timing.testCalls);
  const hookCalls = new Set(timing.hookCalls);
  const onceBefore = new Set(timing.onceBeforeHookCalls);
  const suiteCalls = new Set(timing.suiteCalls);
  /** The suite body a hook sits in; undefined at the top of the file. */
  const suiteOf = (hook: ts.Node): ts.Node | undefined => {
    for (let s: ts.Node | undefined = hook.parent; s !== undefined && !ts.isSourceFile(s); s = s.parent) {
      if (ts.isFunctionLike(s) && isArgumentOf(s, suiteCalls)) return s;
    }
    return undefined;
  };
  let onceBeforeHooks: ts.Node[] | undefined;
  const onceBeforeIn = (suite: ts.Node | undefined): ts.Node[] => {
    if (onceBeforeHooks === undefined) {
      const found: ts.Node[] = [];
      const visit = (n: ts.Node): void => {
        if (ts.isFunctionLike(n) && isArgumentOf(n, onceBefore)) found.push(n);
        ts.forEachChild(n, visit);
      };
      visit(sf);
      onceBeforeHooks = found;
    }
    return onceBeforeHooks.filter((h) => suiteOf(h) === suite);
  };
  return calls.map(({ call, kinds }) => {
    const from = call.getEnd();
    for (let n: ts.Node | undefined = call.parent; n !== undefined && !ts.isSourceFile(n); n = n.parent) {
      if (!ts.isFunctionLike(n)) continue;
      if (isArgumentOf(n, testCalls)) return { kinds, range: n, body: n, from };
      if (isArgumentOf(n, hookCalls)) {
        const suite = suiteOf(n);
        const except = isArgumentOf(n, onceBefore) ? [] : onceBeforeIn(suite);
        return { kinds, ...(suite === undefined ? {} : { range: suite }), body: n, from, ...(except.length === 0 ? {} : { except }) };
      }
      // A suite body, or a function not handed to a call: its callers are not followed.
      if (isArgumentOf(n, suiteCalls) || !(n.parent !== undefined && ts.isCallExpression(n.parent))) return { kinds };
    }
    return { kinds };
  });
}

/** The name a function is declared or stored under: `function f`, `const f = () => …`. */
function functionName(fn: ts.Node): string | undefined {
  if (ts.isFunctionDeclaration(fn)) return fn.name?.text;
  if ((ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) && ts.isVariableDeclaration(fn.parent) && ts.isIdentifier(fn.parent.name)) {
    return fn.parent.name.text;
  }
  return undefined;
}

/**
 * The fake-clock kinds covering `node`, for a file's `covers`: those where
 * every place the code at `node` runs from lies in a cover. Code in a named
 * function runs from each reference to the function outside it, followed up
 * through functions that hold those; in a test, hook or suite body, or a
 * function nothing refers to, from where it is.
 */
function clockCoverage(sf: ts.SourceFile, covers: readonly ClockCover[], timing: TypescriptTestTimingPatterns): (node: ts.Node) => ClockKind[] | undefined {
  if (covers.length === 0) return () => undefined;
  const runCalls = new Set([...timing.testCalls, ...timing.hookCalls, ...timing.suiteCalls]);
  let byName: Map<string, ts.Identifier[]> | undefined;
  const refsTo = (name: string): ts.Identifier[] => {
    if (byName === undefined) {
      const index = new Map<string, ts.Identifier[]>();
      const visit = (n: ts.Node): void => {
        if (ts.isIdentifier(n) && isReference(n)) {
          let list = index.get(n.text);
          if (list === undefined) index.set(n.text, (list = []));
          list.push(n);
        }
        ts.forEachChild(n, visit);
      };
      visit(sf);
      byName = index;
    }
    return byName.get(name) ?? [];
  };
  // Origins of the code in each named function, once per function. A result
  // that met a function still being walked (recursion) depends on the walk
  // and is not kept; one that did not is the same from every walk.
  const byFunction = new Map<ts.Node, ReadonlySet<ts.Node>>();
  const walking = new Set<ts.Node>();
  let metWalking = false;
  const origins = (node: ts.Node): ReadonlySet<ts.Node> => {
    for (let n: ts.Node | undefined = node.parent; n !== undefined && !ts.isSourceFile(n); n = n.parent) {
      if (!ts.isFunctionLike(n)) continue;
      if (isArgumentOf(n, runCalls)) return new Set([node]);
      const name = functionName(n);
      if (name === undefined) continue;
      const fn = n;
      const known = byFunction.get(fn);
      if (known !== undefined) return known;
      if (walking.has(fn)) {
        metWalking = true;
        return new Set([node]);
      }
      const callers = refsTo(name).filter((r) => !within(fn, r));
      if (callers.length === 0) return new Set([node]);
      const outer = metWalking;
      metWalking = false;
      walking.add(fn);
      const found = new Set<ts.Node>();
      for (const r of callers) for (const o of origins(r)) found.add(o);
      walking.delete(fn);
      if (!metWalking) byFunction.set(fn, found);
      metWalking ||= outer;
      return found;
    }
    return new Set([node]);
  };
  return (node) => {
    const from = [...origins(node)];
    const kinds = CLOCK_KINDS.filter((k) => from.every((o) => covers.some((c) => c.kinds.includes(k) && coverReaches(c, o))));
    return kinds.length > 0 ? kinds : undefined;
  };
}

// ── Local targets and wrapped spawns ─────────────────────────────────────────

/** Hosts that name this machine. */
const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(["127.0.0.1", "::1", "[::1]", "localhost"]);

/** A URL's host and the character after it (empty at the end of the text). */
const URL_HOST = /^[a-z][a-z\d+.-]*:\/\/(\[[^\]/]*\]|[^/:?#[\]]*)([/:?#]|$)/i;

/**
 * The values a function gives back: an arrow's expression body, or its
 * `return`s outside nested functions; `undefined` for a bare `return`.
 */
function returnedValues(fn: ts.FunctionLikeDeclaration): Array<ts.Expression | undefined> {
  if (fn.body === undefined) return [];
  if (!ts.isBlock(fn.body)) return [fn.body];
  const out: Array<ts.Expression | undefined> = [];
  const visit = (n: ts.Node): void => {
    if (ts.isFunctionLike(n)) return;
    if (ts.isReturnStatement(n)) out.push(n.expression);
    ts.forEachChild(n, visit);
  };
  fn.body.statements.forEach(visit);
  return out;
}

/**
 * The `name` or `name = value` declaration `id` resolves to, in its own scope
 * or an enclosing one. Undefined when it resolves to a parameter, a
 * `for…of`/`for…in` or catch binding, a destructured name, an import, a
 * function or class, or to nothing in the file: none of those is followed.
 */
function plainDeclarationOf(id: ts.Identifier): ts.VariableDeclaration | undefined {
  const binds = (name: ts.BindingName): boolean => {
    const names = new Set<string>();
    boundNames(name, names);
    return names.has(id.text);
  };
  const plain = (d: ts.VariableDeclaration): ts.VariableDeclaration | undefined => ts.isIdentifier(d.name) ? d : undefined;
  const imports = (s: ts.ImportDeclaration): boolean => {
    const clause = s.importClause;
    if (clause === undefined) return false;
    if (clause.name?.text === id.text) return true;
    const named = clause.namedBindings;
    if (named === undefined) return false;
    return ts.isNamespaceImport(named) ? named.name.text === id.text : named.elements.some((e) => e.name.text === id.text);
  };
  for (let n: ts.Node | undefined = id.parent; n !== undefined; n = n.parent) {
    if (ts.isFunctionLike(n) && n.parameters.some((p) => binds(p.name))) return undefined;
    if (ts.isCatchClause(n) && n.variableDeclaration !== undefined && binds(n.variableDeclaration.name)) return undefined;
    if ((ts.isForStatement(n) || ts.isForOfStatement(n) || ts.isForInStatement(n)) &&
      n.initializer !== undefined && ts.isVariableDeclarationList(n.initializer)) {
      const d = n.initializer.declarations.find((x) => binds(x.name));
      if (d !== undefined) return ts.isForStatement(n) ? plain(d) : undefined;
    }
    const statements = ts.isSourceFile(n) || ts.isBlock(n) || ts.isModuleBlock(n) || ts.isCaseOrDefaultClause(n) ? n.statements : [];
    for (const s of statements) {
      if (ts.isVariableStatement(s)) {
        const d = s.declarationList.declarations.find((x) => binds(x.name));
        if (d !== undefined) return plain(d);
      } else if ((ts.isFunctionDeclaration(s) || ts.isClassDeclaration(s)) && s.name?.text === id.text) return undefined;
      else if ((ts.isImportDeclaration(s) && imports(s)) || (ts.isImportEqualsDeclaration(s) && s.name.text === id.text)) return undefined;
    }
  }
  return undefined;
}

/**
 * Judges whether a network call's target is this machine: a URL whose whole
 * host, or a template whose fixed start holds the whole host, is
 * `127.0.0.1`, `::1` or `localhost`; a template that starts with a name
 * holding such a whole URL, followed by nothing, a `/`, `?` or `#` literal,
 * or another substitution whose known values each start with one of those
 * (`${base}/x`, `${base}${path}`); a `host`/`hostname` property, which wins
 * over a URL before it (`http.request(url, { hostname })`); or
 * `net.connect`'s host argument. A name is followed only to the values of the
 * declaration it resolves to ({@link plainDeclarationOf}), and a call of a
 * function in the file to what it returns, only when each is local. Not
 * read: a substitution after the base that starts a login part (`@host`), and
 * one whose values are unknown (a `for…of` binding, an unassigned name, a
 * return that cannot be read), which stays local.
 */
function loopbackJudge(sf: ts.SourceFile): (node: ts.CallExpression | ts.NewExpression, fact: ResolvedTestBehaviorFact) => boolean {
  const functions = new Map<string, ts.FunctionLikeDeclaration[]>();
  const values = new Map<ts.VariableDeclaration, ts.Expression[]>();
  const valuesOf = (d: ts.VariableDeclaration): ts.Expression[] => {
    let list = values.get(d);
    if (list === undefined) values.set(d, (list = []));
    return list;
  };
  const visit = (n: ts.Node): void => {
    const name = functionName(n);
    if (name !== undefined) functions.set(name, [...(functions.get(name) ?? []), n as ts.FunctionLikeDeclaration]);
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer) valuesOf(n).push(peelAwait(n.initializer));
    else if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isIdentifier(n.left)) {
      const d = plainDeclarationOf(n.left);
      if (d !== undefined) valuesOf(d).push(peelAwait(n.right));
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  /** The values a name can hold; undefined when it is not followed. */
  const nameValues = (id: ts.Identifier): ts.Expression[] | undefined => {
    const d = plainDeclarationOf(id);
    return d === undefined ? undefined : values.get(d) ?? [];
  };
  /** The known text each value of `expr` starts with; a value that cannot be read adds nothing. */
  const knownStarts = (expr: ts.Expression, depth: number): string[] => {
    if (depth > 8) return [];
    const e = peelAwait(expr);
    if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return [e.text];
    if (ts.isTemplateExpression(e)) {
      if (e.head.text !== "") return [e.head.text];
      const [first] = e.templateSpans;
      return knownStarts(first.expression, depth + 1).map((s) => s === "" ? first.literal.text : s);
    }
    if (ts.isIdentifier(e)) return (nameValues(e) ?? []).flatMap((v) => knownStarts(v, depth + 1));
    if (ts.isCallExpression(e) && ts.isIdentifier(e.expression)) {
      return (functions.get(e.expression.text) ?? []).flatMap(returnedValues)
        .flatMap((v) => v === undefined ? [] : knownStarts(v, depth + 1));
    }
    return [];
  };
  const keepsHost = (text: string): boolean => /^[/?#]/.test(text);
  /** True when nothing from `spans[i]` on can extend the host of the base before it. */
  const tailKeepsHost = (spans: ts.NodeArray<ts.TemplateSpan>, i: number, depth: number): boolean => {
    if (i >= spans.length) return true;
    const span = spans[i];
    const after = (text: string): boolean => text === "" ? tailKeepsHost(spans, i + 1, depth) : keepsHost(text);
    return knownStarts(span.expression, depth).every((s) => s === "" ? after(span.literal.text) : keepsHost(s));
  };
  const urlIsLocal = (text: string, complete: boolean): boolean => {
    const m = URL_HOST.exec(text);
    return m !== null && (complete || m[2] !== "") && LOOPBACK_HOSTS.has(m[1].toLowerCase());
  };
  const isLocal = (expr: ts.Expression, form: "url" | "host", depth: number): boolean => {
    if (depth > 8) return false;
    const e = peelAwait(expr);
    if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) {
      return form === "host" ? LOOPBACK_HOSTS.has(e.text.toLowerCase()) : urlIsLocal(e.text, true);
    }
    if (ts.isTemplateExpression(e)) {
      if (form !== "url") return false;
      if (e.head.text !== "") return urlIsLocal(e.head.text, false);
      // `${base}/path`: a name holding a whole local URL, then nothing that can change the host.
      const [first] = e.templateSpans;
      const start = peel(first.expression);
      const rest = first.literal.text === "" ? tailKeepsHost(e.templateSpans, 1, depth + 1) : keepsHost(first.literal.text);
      return ts.isIdentifier(start) && rest && isLocal(start, "url", depth + 1);
    }
    if (ts.isIdentifier(e)) {
      const assigned = nameValues(e) ?? [];
      return assigned.length > 0 && assigned.every((v) => isLocal(v, form, depth + 1));
    }
    if (ts.isCallExpression(e) && ts.isIdentifier(e.expression)) {
      const returned = (functions.get(e.expression.text) ?? []).flatMap(returnedValues);
      return returned.length > 0 && returned.every((v) => v !== undefined && isLocal(v, form, depth + 1));
    }
    return false;
  };
  const hostProperties = (o: ts.ObjectLiteralExpression): Array<ts.PropertyAssignment | ts.ShorthandPropertyAssignment> =>
    o.properties.filter((p): p is ts.PropertyAssignment | ts.ShorthandPropertyAssignment =>
      (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) &&
      (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) && (p.name.text === "host" || p.name.text === "hostname"));
  const hostsAreLocal = (hosts: Array<ts.PropertyAssignment | ts.ShorthandPropertyAssignment>): boolean =>
    hosts.length > 0 && hosts.every((p) => isLocal(ts.isShorthandPropertyAssignment(p) ? p.name : p.initializer, "host", 0));
  return (node, fact) => {
    const args = node.arguments ?? [];
    const first = args[0] === undefined ? undefined : peel(args[0]);
    if (first !== undefined && ts.isObjectLiteralExpression(first)) return hostsAreLocal(hostProperties(first));
    const isNetConnect = fact.module !== undefined && moduleKey(fact.module) === "net" &&
      (fact.resolvedName === "connect" || fact.resolvedName === "createConnection");
    if (isNetConnect) return args[1] !== undefined && isLocal(args[1], "host", 0);
    // `http.request(url, { hostname })`: the options' host wins over the URL's.
    const options = args[1] === undefined ? undefined : peel(args[1]);
    const optionHosts = options !== undefined && ts.isObjectLiteralExpression(options) ? hostProperties(options) : [];
    if (optionHosts.length > 0) return hostsAreLocal(optionHosts);
    return first !== undefined && isLocal(first, "url", 0);
  };
}

/**
 * The function `expr` wraps when it is `promisify(exec)` or
 * `promisify(execFile)` (lang-kit's `promisify` words): `promisify` imported
 * by name from `util` (renamed or not) or read as `util.promisify`, and its
 * argument a `child_process` function imported by name or read off the module.
 */
function promisifiedSpawn(
  expr: ts.Expression,
  bindings: ReadonlyMap<string, Binding>,
  words: TypescriptTestMockPatterns["promisify"],
): { module: string; name: string } | undefined {
  const e = peelAwait(expr);
  if (!ts.isCallExpression(e) || e.arguments.length !== 1) return undefined;
  const callee = peel(e.expression);
  const isWrapper = ts.isIdentifier(callee)
    ? ((b) => b?.kind === "named" && moduleKey(b.module) === words.module && b.imported === words.callee)(bindings.get(callee.text))
    : ts.isPropertyAccessExpression(callee) && callee.name.text === words.callee && ts.isIdentifier(callee.expression) &&
      ((b) => b !== undefined && b.kind !== "named" && moduleKey(b.module) === words.module)(bindings.get(callee.expression.text));
  if (!isWrapper) return undefined;
  const arg = peel(e.arguments[0]);
  const fromModule = (b: Binding | undefined, name: string | undefined): { module: string; name: string } | undefined =>
    b !== undefined && name !== undefined && moduleKey(b.module) === words.wraps.module && words.wraps.callees.includes(name)
      ? { module: b.module, name }
      : undefined;
  if (ts.isIdentifier(arg)) {
    const b = bindings.get(arg.text);
    return b?.kind === "named" ? fromModule(b, b.imported) : undefined;
  }
  // a property read off a loaded module: `require(<child process module>).exec`
  const loaded = ts.isPropertyAccessExpression(arg) ? loadedModule(arg.expression) : undefined;
  if (loaded !== undefined) return fromModule({ module: loaded, kind: "namespace" }, (arg as ts.PropertyAccessExpression).name.text);
  if (ts.isPropertyAccessExpression(arg) && ts.isIdentifier(arg.expression)) {
    const b = bindings.get(arg.expression.text);
    return b !== undefined && b.kind !== "named" ? fromModule(b, arg.name.text) : undefined;
  }
  return undefined;
}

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
  const deferredMockCalls = new Set(mockPatterns.deferredMockCalls);
  const actualImportCalls = new Set(mockPatterns.actualImportCalls);
  /** `vi.doMock` calls of relative modules, for the dynamic imports after them ({@link UseRef.mocked}). */
  const deferredMocks: Array<{ call: ts.CallExpression; stem: string }> = [];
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
  const fakeClockCalls: Array<{ call: ts.CallExpression; kinds: ClockKind[] }> = [];

  /**
   * The `child_process` function a callee runs through `promisify`: written
   * in place (`promisify(exec)(…)`), or a name every value assigned to in
   * this file is such a wrapper.
   */
  const wrappedSpawn = (calleeExpr: ts.Expression): { module: string; name: string } | undefined => {
    const callee = peel(calleeExpr);
    if (ts.isCallExpression(callee)) return promisifiedSpawn(callee, bindings, mockPatterns.promisify);
    if (!ts.isIdentifier(callee)) return undefined;
    const assigned = values.get(callee.text) ?? [];
    const each = assigned.map((v) => promisifiedSpawn(v, bindings, mockPatterns.promisify));
    return each.length > 0 && each.every((w) => w !== undefined) ? each[0] : undefined;
  };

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
    if (binding !== undefined) return path.members.length === 0 ? { kind: "module", module: moduleKey(binding.module), member, spy: true } : undefined;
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
          if (module !== undefined && !setsOption(second, mockPatterns.spyOnlyMockOption)) {
            const factory = factoryOf(second, actualImportCalls);
            const deferred = deferredMockCalls.has(callee);
            if (deferred && isRelativeSpec(module)) deferredMocks.push({ call: node, stem: specStem(filePath, module) });
            addMock({
              kind: "module",
              module: moduleKey(module),
              ...(factory === undefined ? {} : { factory }),
              ...(deferred ? { deferred: true as const } : {}),
            });
          }
        }
        if (fakeTimerCalls.has(callee)) fakeClockCalls.push({ call: node, kinds: fakedKinds(first, mockPatterns) });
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
      const wrapped = other === undefined && byName === undefined && !isNew && binding === undefined
        ? wrappedSpawn(node.expression)
        : undefined;
      const viaWrapper = wrapped === undefined
        ? undefined
        : matchTestBehavior(otherTable, { ...call, module: wrapped.module, resolvedName: wrapped.name });
      const fact = other ?? byName ?? (viaWrapper === undefined ? undefined : { ...viaWrapper, resolvedName: wrapped!.name, promisified: true as const });
      if (fact !== undefined && !(fact.kind === "sleep" && onlyYields(node, written, binding, resolvedName))) {
        factNodes.push(node);
        const path = binding === undefined ? namePath(node.expression) : undefined;
        const global = path === undefined || locallyBound ? undefined : globalPath(path.root.text, path.members);
        facts.push({
          ...(resolvedName === undefined ? {} : { resolvedName }),
          ...fact,
          ...(global === undefined ? {} : { globalPath: global }),
          ...(byName === undefined ? {} : judgeReceiver(node)),
        });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  for (const [variable, targets] of heldSpies) if (replacedVariables.has(variable)) targets.forEach(addMock);

  const covers = clockCovers(sf, fakeClockCalls, timing);
  for (const c of covers) {
    const fakes = c.kinds.length === CLOCK_KINDS.length ? {} : { fakes: c.kinds };
    const whole = c.range === undefined && c.body === undefined && c.except === undefined;
    addMock({ kind: "timers", ...fakes, ...(whole ? {} : { scoped: true as const }) });
  }
  const clockAt = clockCoverage(sf, covers, timing);
  const isLoopback = loopbackJudge(sf);
  const annotated = facts.map((fact, i): ResolvedTestBehaviorFact => {
    const node = factNodes[i] as ts.CallExpression | ts.NewExpression;
    const holder = holderOf(node);
    const kind = clockKindOf(fact, mockPatterns.performanceClock);
    const clocked = kind !== undefined && (clockAt(node)?.includes(kind) ?? false);
    const loopback = fact.kind === "network" && isLoopback(node, fact);
    return {
      ...fact,
      ...(holder === undefined ? {} : { holder }),
      ...(clocked ? { clockCovered: true as const } : {}),
      ...(loopback ? { loopback: true as const } : {}),
    };
  });
  const runCalls = new Set([...timing.testCalls, ...timing.hookCalls]);
  /** A dynamic `import()` after a `vi.doMock` of the same module in the body holding both. */
  const mockedLoad = (load: ts.Node): boolean => {
    const call = peelAwait(load as ts.Expression);
    if (!ts.isCallExpression(call) || call.expression.kind !== ts.SyntaxKind.ImportKeyword) return false;
    const spec = stringArg(call.arguments[0]);
    if (spec === undefined || !isRelativeSpec(spec)) return false;
    const stem = specStem(filePath, spec);
    return deferredMocks.some((d) => d.stem === stem && d.call.end <= call.pos && within(enclosingBody(d.call), call));
  };
  const uses = collectUses(sf, bindings, runCalls, clockAt, scopeCache, mockedLoad);
  return {
    source: "builtin",
    facts: markTimingFacts(sf, annotated, factNodes, bindings, timing),
    mocks: [...mocks.keys()].sort(cmp).map((k) => mocks.get(k)!),
    uses,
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
    // A file with relative imports is kept for its uses: a helper chain can run through it.
    if (behaviors.facts.length > 0 || behaviors.mocks.length > 0 || (behaviors.uses?.specs.size ?? 0) > 0) byFile.set(path, behaviors);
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
 * True when a directory of `path` is a fixtures directory
 * ({@link FIXTURE_DIRS}): a test there is a sample, and a source sample code.
 */
export const isUnderFixtureDir = (path: string): boolean =>
  path.split("/").slice(0, -1).some((d) => FIXTURE_DIRS.has(d.toLowerCase()));

/**
 * Sources that export functions, minus entrypoint, config and types files
 * and sample code under a fixtures directory: the sources the tests findings
 * judge. One definition, so tests.json's `untestedSourceFiles` and the
 * `Untested summary:` finding count alike.
 */
export function reportableSources(
  sources: readonly SourceTestEntry[],
  classifications?: Classifications,
): SourceTestEntry[] {
  const archetype = new Map((classifications?.files ?? []).map((f) => [f.path, f.archetype]));
  return sources.filter((s) => {
    const a = archetype.get(s.path);
    return s.exportedFunctions > 0 && !(a != null && UNTESTED_SKIP_ARCHETYPES.has(a)) && !isUnderFixtureDir(s.path);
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
    // Not an entry kept only for its relative imports: those are known by their edges.
    ...[...input.behaviors].filter(([, b]) => b.facts.length > 0 || b.mocks.length > 0 || (b.uses?.specs.size ?? 0) === 0).map(([p]) => p),
  ]);
  const testPaths = [...testSide].filter((p) => !importedByTestSide.has(p) && known.has(p)).sort(cmp);
  let fixtureTestFiles = 0;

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
    const fixture = isUnderFixtureDir(test);
    if (fixture) fixtureTestFiles++;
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
    // The test's fake clock reaches a helper only through `use.out`: it never
    // covers what a helper runs on load, which ESM runs before the test's body.
    const ownMocks = (input.behaviors.get(test)?.mocks ?? []).map((mock): PlacedMock => ({ mock, file: test }));
    const helperMocks = ownMocks.filter((m) => m.mock.kind !== "timers");
    const used = helperUse(test, new Set(helpers), out, input.behaviors);
    const behaviors: TestBehavior[] = [];
    for (const file of [test, ...helpers]) {
      const found = input.behaviors.get(file);
      if (found === undefined) continue;
      const mocks = file === test ? ownMocks : [...helperMocks, ...found.mocks.map((mock): PlacedMock => ({ mock, file }))];
      for (const fact of found.facts) {
        const use = file === test ? { real: CALLED, mock: 0, out: ALL_CLOCK } : used.of(file, fact.holder);
        if (use.real === 0 && use.mock === 0) continue;
        const importOnly = use.real === IMPORT_ONLY || (use.real === 0 && use.mock === IMPORT_ONLY);
        // The test's fake clock covers a helper's call reached only from code it covers.
        const kind = clockKindOf(fact);
        const clocked = fact.clockCovered === true || (file !== test && kind !== undefined && (use.out & clockBit(kind)) === 0);
        const mocked = use.real === 0 ? { mocked: true } : mockedField(found.source, file, fact, mocks, clocked);
        behaviors.push({
          kind: fact.kind,
          file,
          line: fact.line,
          callee: fact.callee,
          source: found.source,
          ...(importOnly && mocked.mocked !== true ? {} : mocked),
          ...(importOnly ? { importOnly: true as const } : {}),
          ...(fact.loopback ? { loopback: true as const } : {}),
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
      if (depth === 1) direct.push(path);
      fileDepths.set(depth, (fileDepths.get(depth) ?? 0) + 1);
      // A sample test under a fixtures directory is no test of the project's own.
      if (fixture) continue;
      let acc = testedBy.get(path);
      if (acc === undefined) testedBy.set(path, (acc = new SourceReach()));
      acc.add({ test, tier, depth });
      pairsByDepth.set(depth, (pairsByDepth.get(depth) ?? 0) + 1);
    }
    const directFiles = direct.sort(cmp).map((path) => ({ path, depth: 1 }));
    const reachedFns = [...functions]
      .flatMap(([file, names]) => [...names].map((name) => ({ file, name })))
      .sort((a, b) => cmp(a.file, b.file) || cmp(a.name, b.name));
    for (const { file, name } of fixture ? [] : reachedFns) {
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
      ...(fixture ? { fixture: true as const } : {}),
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
  for (const t of tests) if (t.fixture !== true) byTier[t.tier]++;
  return {
    schemaVersion: SCHEMA_VERSION,
    summary: {
      testFiles: tests.length - fixtureTestFiles,
      ...(fixtureTestFiles > 0 ? { fixtureTestFiles } : {}),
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

/** A mock with the file that writes it, which its relative module is read from. */
interface PlacedMock {
  readonly mock: TestMock;
  readonly file: string;
}

/**
 * A behaviour's `mocked`: absent when the analysis could not confirm a real
 * behaviour of this kind (a pack's facts carry no mock information; a
 * name-only match on a receiver not known to be a server may be no bind at
 * all), `true` when a mock replaces it, its receiver is built from mocks, or
 * a fake clock covers it (`clocked`), else `false`. `file` holds the fact.
 */
function mockedField(
  source: TestBehavior["source"],
  file: string,
  fact: ResolvedTestBehaviorFact,
  mocks: readonly PlacedMock[],
  clocked: boolean,
): { mocked?: boolean } {
  if (source === "pack") return {};
  const covered = mocks.some((m) => mockCovers(m.mock, fact, { mock: m.file, fact: file }));
  if (fact.receiver === "mock" || clocked || covered) return { mocked: true };
  return fact.receiver === "unknown" ? {} : { mocked: false };
}

// ── Which helper code a test runs ───────────────────────────────────────────

/** How a test reaches helper code: not at all (0), only as a value it cannot follow, or by running it. */
const IMPORT_ONLY = 1;
const CALLED = 2;
/** `out` bits: reached from code no fake clock of the test covers, per kind. */
const clockBit = (kind: ClockKind): number => 1 << CLOCK_KINDS.indexOf(kind);
const ALL_CLOCK = (1 << CLOCK_KINDS.length) - 1;
const clockMask = (kinds: readonly ClockKind[] | undefined): number =>
  (kinds ?? []).reduce((m, k) => m | clockBit(k), 0);

/** A node of a helper: one top-level declaration, the code run on load, or all of it. */
const TOP = "\0top";
const WHOLE = "\0all";

/**
 * How a test reaches one helper node: `real` the best mode through code the
 * test does not mock, `mock` the best only through a helper file it mocks,
 * and `out` (real paths only) the clock kinds some path reaches it from
 * outside the test's fake clock.
 */
interface HelperReach {
  real: number;
  mock: number;
  out: number;
}

/** The file among `targets` a relative `spec` written in `from` names, extensions and `index` files allowed for. */
function resolveSpec(from: string, spec: string, targets: readonly string[]): string | undefined {
  if (!isRelativeSpec(spec)) return undefined;
  const base = posix.normalize(posix.join(posix.dirname(from), spec)).replace(JS_TS_SPEC_EXTENSION, "");
  return targets.find((t) => {
    const stem = t.replace(JS_TS_SPEC_EXTENSION, "");
    return stem === base || stem === `${base}/index`;
  });
}

/**
 * Which code of each helper `test` runs, read from the files' uses
 * ({@link FileUses}), never from callgraph.json, which leaves calls out.
 * Starting from the whole test file, each reference reaches what it names:
 * a called function runs, and so does what it calls; a function only passed
 * or stored, a module used whole, a dynamic import not taken apart or a
 * re-export that cannot be followed is reached `IMPORT_ONLY`. Every helper
 * the test loads runs its top-level code. A helper file the test mocks by
 * relative path (resolved from the test, matched among all its helpers), and
 * code reached only through it, is reached as mocked, whichever helper
 * reaches it; under an automock its top-level code still runs as real. A
 * factory that keeps the original mocks nothing, and a `vi.doMock` only the
 * dynamic imports after it ({@link UseRef.mocked}).
 * A file without uses (another language's, or given without) counts every
 * helper it imports whole, as called.
 */
function helperUse(
  test: string,
  helpers: ReadonlySet<string>,
  out: ReadonlyMap<string, readonly string[]>,
  behaviors: ReadonlyMap<string, FileTestBehaviors>,
): { of(file: string, holder: string | undefined): HelperReach } {
  const state = new Map<string, HelperReach>();
  const queue: Array<[file: string, node: string, mode: number, mock: boolean, out: number]> = [];
  const targetsOf = (file: string): readonly string[] => out.get(file) ?? [];
  // Vitest replaces a mocked module for the whole test, whichever file imports it.
  const helperList = [...helpers];
  // A factory keeping the original leaves the helper real, and a `vi.doMock` reaches only the
  // dynamic imports after it (`UseRef.mocked`). An automock still runs the helper's load code.
  const mockedHelpers = new Map<string, "automock" | "replace">();
  for (const m of behaviors.get(test)?.mocks ?? []) {
    if (m.kind !== "module" || m.member !== undefined || m.deferred || m.factory === "keep") continue;
    const file = resolveSpec(test, m.module, helperList);
    if (file !== undefined && mockedHelpers.get(file) !== "replace") mockedHelpers.set(file, m.factory ?? "automock");
  }

  const push = (file: string, node: string, mode: number, viaMock: boolean, outBits: number): void => {
    if (file !== test && !helpers.has(file)) return;
    const helperMock = mockedHelpers.get(file);
    const mock = viaMock || helperMock === "replace" || (helperMock === "automock" && node !== TOP);
    const key = `${file}\0${node}`;
    let s = state.get(key);
    if (s === undefined) state.set(key, (s = { real: 0, mock: 0, out: 0 }));
    let grew = false;
    if (mock) {
      if (mode > s.mock) [s.mock, grew] = [mode, true];
    } else {
      if (mode > s.real) [s.real, grew] = [mode, true];
      if ((s.out | outBits) !== s.out) [s.out, grew] = [s.out | outBits, true];
    }
    if (grew) queue.push([file, node, mode, mock, outBits]);
  };

  /**
   * Reaches the top-level declaration `local` of `file`; through `member`,
   * the node an object literal's member names ({@link FileUses.members}).
   * Reached whole, an object literal's members are only values: `IMPORT_ONLY`.
   */
  const declared = (file: string, uses: FileUses, local: string, member: string | undefined, mode: number, mock: boolean, outBits: number): void => {
    const via = member === undefined ? undefined : uses.members.get(local)?.get(member);
    if (via !== undefined) return push(file, via, mode, mock, outBits);
    push(file, local, mode, mock, outBits);
    for (const m of uses.members.get(local)?.values() ?? []) push(file, m, Math.min(mode, IMPORT_ONLY), mock, outBits);
  };

  /** True when `file` exports `name`: itself, by a named re-export, or through an `export *` candidate that does. */
  const names = (file: string, name: string, depth: number): boolean => {
    const uses = behaviors.get(file)?.uses;
    if (uses === undefined || depth > 16) return false;
    if (uses.exports.has(name) || uses.reExports.some((r) => r.names?.has(name))) return true;
    return uses.reExports.some((r) => {
      const next = r.names === undefined ? resolveSpec(file, r.spec, targetsOf(file)) : undefined;
      return next !== undefined && names(next, name, depth + 1);
    });
  };

  /** Reaches the code `name` exported from `file` names, following re-exports. */
  const exported = (file: string, name: string, member: string | undefined, mode: number, mock: boolean, outBits: number, depth: number): void => {
    const uses = behaviors.get(file)?.uses;
    if (uses === undefined || depth > 16) return push(file, WHOLE, uses === undefined ? mode : IMPORT_ONLY, mock, outBits);
    const local = uses.exports.get(name);
    if (local !== undefined && uses.holders.has(local)) return declared(file, uses, local, member, mode, mock, outBits);
    const imported = local === undefined ? undefined : uses.imports.get(local);
    if (imported !== undefined) {
      const next = resolveSpec(file, imported.spec, targetsOf(file));
      if (next === undefined) return push(file, WHOLE, IMPORT_ONLY, mock, outBits);
      if (imported.kind === "named" && imported.imported !== undefined) return exported(next, imported.imported, member, mode, mock, outBits, depth + 1);
      return push(next, WHOLE, IMPORT_ONLY, mock, outBits);
    }
    const named = uses.reExports.find((r) => r.names?.has(name));
    const candidates = named === undefined ? uses.reExports.filter((r) => r.names === undefined) : [named];
    for (const r of candidates) {
      const next = resolveSpec(file, r.spec, targetsOf(file));
      const as = r.names?.get(name) ?? name;
      if (next === undefined) continue;
      if (as === "*") return push(next, WHOLE, IMPORT_ONLY, mock, outBits);
      // `export *`: the first candidate that names the export; one without uses, or not naming it, falls through.
      if (named !== undefined || names(next, as, depth + 1)) return exported(next, as, member, mode, mock, outBits, depth + 1);
    }
    // Not found, or a re-export that cannot be followed: the module counts whole.
    push(file, WHOLE, IMPORT_ONLY, mock, outBits);
    for (const r of candidates) {
      const next = resolveSpec(file, r.spec, targetsOf(file));
      if (next !== undefined) push(next, WHOLE, IMPORT_ONLY, mock, outBits);
    }
  };

  push(test, TOP, CALLED, false, ALL_CLOCK);
  push(test, WHOLE, CALLED, false, ALL_CLOCK);
  while (queue.length > 0) {
    const [file, node, mode, mock, outBits] = queue.shift()!;
    const uses = behaviors.get(file)?.uses;
    const targets = targetsOf(file).filter((t) => helpers.has(t));
    const isTest = file === test;
    const refOut = (ref: UseRef | undefined): number => (isTest && ref !== undefined ? outBits & ~clockMask(ref.clock) : outBits);
    // Loading a file loads every helper it imports.
    if (node === TOP) for (const to of targets) push(to, TOP, CALLED, mock, refOut(undefined));
    if (uses === undefined) {
      if (node === TOP || node === WHOLE) for (const to of targets) push(to, WHOLE, node === TOP ? CALLED : mode, mock, outBits);
      continue;
    }
    for (const ref of uses.refs) {
      if (!(node === WHOLE || (node === TOP ? ref.from === undefined : ref.from === node))) continue;
      const refMode = Math.min(mode, ref.call ? CALLED : IMPORT_ONLY);
      const bits = refOut(ref);
      const refMock = mock || ref.mocked === true;
      const target = ref.target;
      if ("local" in target) {
        if (uses.holders.has(target.local)) declared(file, uses, target.local, target.member, refMode, mock, bits);
        continue;
      }
      const spec = "spec" in target ? target.spec : uses.imports.get(target.binding)?.spec;
      const to = spec === undefined ? undefined : resolveSpec(file, spec, targets);
      if (to === undefined) continue;
      if ("spec" in target) {
        push(to, WHOLE, IMPORT_ONLY, refMock, bits);
        continue;
      }
      const imp = uses.imports.get(target.binding)!;
      const toExports = behaviors.get(to)?.uses?.exports;
      const name = imp.kind === "named"
        ? imp.imported
        : imp.kind === "default" && (toExports?.has("default") || target.member === undefined) ? "default" : target.member;
      // A member read through the export itself (not the one that picked it from a namespace) can name an object literal's member.
      const member = name === target.member ? undefined : target.member;
      if (name === undefined) push(to, WHOLE, IMPORT_ONLY, refMock, bits);
      else exported(to, name, member, refMode, refMock, bits, 0);
    }
    // A helper imported by a path no relative spec here names (an alias): how it is used cannot be read.
    if (node === TOP) {
      for (const to of targets) {
        if (![...uses.specs].some((s) => resolveSpec(file, s, [to]) === to)) push(to, WHOLE, IMPORT_ONLY, mock, refOut(undefined));
      }
    }
  }

  const none: HelperReach = { real: 0, mock: 0, out: 0 };
  return {
    of(file, holder) {
      const parts = [state.get(`${file}\0${WHOLE}`) ?? none, state.get(`${file}\0${holder ?? TOP}`) ?? none];
      return {
        real: Math.max(...parts.map((p) => p.real)),
        mock: Math.max(...parts.map((p) => p.mock)),
        out: parts.reduce((m, p) => m | p.out, 0),
      };
    },
  };
}

/**
 * The tests phase's summary line: test files and source files reached, and
 * how many sample tests under fixtures directories were set aside, when any.
 */
export function testsPhaseLine(summary: TestsMap["summary"]): string {
  const { testFiles, fixtureTestFiles, sourceFiles, sourceFilesReached } = summary;
  const aside = fixtureTestFiles === undefined
    ? ""
    : `, ${fixtureTestFiles} sample ${fixtureTestFiles === 1 ? "file" : "files"} under fixtures directories set aside`;
  return `${testFiles} test files, ${sourceFilesReached} of ${sourceFiles} source files reached${aside}`;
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
