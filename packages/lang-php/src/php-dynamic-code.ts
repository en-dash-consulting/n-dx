/**
 * Dynamic code over the PHP pack: per file, each place code runs a string as
 * code or chooses what to run from a value, as lang-kit's `DynamicCodeFact`.
 * They are what reading the files alone cannot explain (a route kept in a
 * database row, PHP stored in content), so a migration must account for
 * each. Locations and the expression as written only, never a value.
 *
 * A framework pack (lang-runtime's `FrameworkPack`): its query
 * (`queries/php-dynamic/dynamic.scm`) runs in the PHP parse only when dynamic
 * code is wanted.
 *
 * - `exec`, code run from a string: `eval(…)`; `assert(…)` whose first
 *   argument is a string; `preg_replace` whose pattern is a literal with the
 *   `e` modifier; `create_function(…)`. `literal` when the code is written as
 *   literals alone (`eval('return 1;')`): eval's and assert's first argument,
 *   preg_replace's replacement, create_function's both.
 * - `dispatch`, what runs chosen by a value: `call_user_func`,
 *   `call_user_func_array`, `forward_static_call(_array)` with a callable that
 *   is not static; callback built-ins ({@link CALLBACK_ARGUMENT}) the same way
 *   on their callback argument; a callee that is not a name (`$f()`,
 *   `$handlers[$k]()`); `new` of a class that is not a name (`new $class`);
 *   a method named by a value (`$o->$m()`, `$o->{$expr}()`, `$c::$m()`,
 *   `$c::{$expr}()`); a static call on a class that is a value (`$c::run()`,
 *   `variable-static-class`; not `self`, `static`, `parent` or `$this`). A
 *   static callable is a string without interpolation, a
 *   closure, a name or `X::class`, a first-class callable `f(...)`, or an
 *   array of those and `$this` (`[$this, 'save']`); `[$this, $name]` is not.
 *
 *   A rule reads an argument by its PHP 8 parameter name when the call names
 *   it (`array_filter(callback: 'trim', array: $a)`), else by position before
 *   the first named argument.
 * - `include`, an include whose path is not computable (`php-includes.ts`),
 *   `host-include` when it reads the request's host name, else
 *   `dynamic-include`. The resolver's `[php-dynamic-include]` and
 *   `[php-host-include]` notices already name them, so they are counted here,
 *   never noticed again; each carries the candidate files the resolver found
 *   for it (`candidates`, at most `MAX_INCLUDE_CANDIDATES`, with the total).
 *
 * Every site names the notice that counts it (`notice`): the include codes
 * above, `[php-db-exec]`/`[php-db-dispatch]` for a database-driven site,
 * else `[php-dynamic-exec]`/`[php-dynamic-dispatch]`.
 *
 * A named rule is PHP's function only when the call reaches the global
 * function, resolved as PHP does (`php-namespaces.ts`: `eval`, `\eval`, a
 * `use function` alias of it; never `\App\eval`), and not a function the
 * repository declares (a namespaced helper the call resolves to, a global
 * polyfill). The scope is the innermost function (`name`), method
 * (`Class::name`, `class@anonymous::name`) or closure (`{closure:<outer>}`,
 * `{closure}` at the top level) holding the site; absent at a file's top level.
 * Past {@link MAX_SCOPE_CLOSURES} nested closures the name is cut, and the
 * sites are counted in a `[php-deep-scope]` notice.
 *
 * An `exec` or `dispatch` site whose code or callable is read from a database
 * query result carries `database`: the tables and literal SELECT columns it
 * reads and where the value comes from (`php-database-flow.ts`).
 *
 * Notices: `[php-dynamic-exec]` and `[php-dynamic-dispatch]`, each with its
 * sites' locations, as `php-include-notices.ts` lists dynamic includes;
 * `[php-db-exec]` and `[php-db-dispatch]` for the database-driven ones, with
 * the tables they read.
 *
 * Memory: the query captures most expressions, so each file's captures are
 * digested as it is parsed ({@link digestDynamicCode}: its sites, scopes and
 * compiled flow) and then released. A file with more than
 * {@link MAX_DYNAMIC_CAPTURES} is skipped, noticed as `[php-dynamic-skipped]`.
 *
 * @module lang-php/php-dynamic-code
 */

import { join } from "node:path";
import type { DynamicCodeFact, DynamicIncludeCandidates, FactKind, FileFacts, SourcePosition } from "@n-dx/lang-kit";
import {
  innermostEach,
  type Capture,
  type FrameworkContext,
  type FrameworkFacts,
  type FrameworkPack,
  type PackSourceFile,
  type RuleProvenance,
} from "@n-dx/lang-runtime";
import { PHP_PACKAGE } from "./package-paths.js";
import { compileFlow, databaseFeeds, nodeKey, type CompiledFlow, type FlowSite } from "./php-database-flow.js";
import { readWrittenImports } from "./php-imports.js";
import { builtinReached, callCandidates, declaredFunctions } from "./php-namespaces.js";
import { hostReader, noticeLocations, PHP_DYNAMIC_INCLUDE, PHP_HOST_INCLUDE } from "./php-include-notices.js";
import { isDynamicIncludePath, isInclude, repositoryConstants, type ConstantLookup } from "./php-includes.js";

/** The notice code of sites that run a string as code. */
export const PHP_DYNAMIC_EXEC = "php-dynamic-exec";
/** The notice code of sites that choose what to run from a value. */
export const PHP_DYNAMIC_DISPATCH = "php-dynamic-dispatch";
/** The notice code of exec sites whose code is read from a database (`php-database-flow.ts`). */
export const PHP_DB_EXEC = "php-db-exec";
/** The notice code of dispatch sites that choose what to run from database data. */
export const PHP_DB_DISPATCH = "php-db-dispatch";
/** The notice code of sites whose scope is cut at {@link MAX_SCOPE_CLOSURES} nested closures. */
export const PHP_DEEP_SCOPE = "php-deep-scope";

/**
 * Nested closures a scope name spells out; a site deeper in has a scope of
 * that many `{closure:` around {@link CUT_SCOPE}. Real code nests a few.
 */
export const MAX_SCOPE_CLOSURES = 32;
/** The scope of a site past {@link MAX_SCOPE_CLOSURES} nested closures: `…` stands for the rest. */
const CUT_SCOPE = `${"{closure:".repeat(MAX_SCOPE_CLOSURES)}…${"}".repeat(MAX_SCOPE_CLOSURES)}`;

const QUERY = "dynamic";
const PREFIX = "dynamic.";

/** Functions that run a string as code, by lower-cased name. */
const EXEC_FUNCTIONS = new Set(["eval", "assert", "preg_replace", "create_function"]);

/** Functions that call their first argument. */
const CALLERS = new Set(["call_user_func", "call_user_func_array", "forward_static_call", "forward_static_call_array"]);

/**
 * Built-ins that call a callback they are given, by lower-cased name: the
 * callback's argument index. PHP 8 names that parameter {@link CALLBACK} in
 * every one of them and in {@link CALLERS}.
 */
export const CALLBACK_ARGUMENT: ReadonlyMap<string, number> = new Map([
  ["array_map", 0],
  ["array_filter", 1],
  ["array_reduce", 1],
  ["array_walk", 1],
  ["array_walk_recursive", 1],
  ["usort", 1],
  ["uasort", 1],
  ["uksort", 1],
  ["preg_replace_callback", 1],
  ["iterator_apply", 1],
  ["register_shutdown_function", 0],
  ["set_error_handler", 0],
  ["set_exception_handler", 0],
]);

/** The callable's parameter name in {@link CALLERS} and {@link CALLBACK_ARGUMENT}'s functions (php.net, PHP 8). */
const CALLBACK = "callback";

const NAME_TYPES = new Set(["name", "qualified_name", "relative_name"]);
const STRING_TYPES = new Set(["string", "encapsed_string", "heredoc", "nowdoc"]);
const SCALAR_TYPES = new Set(["integer", "float", "boolean", "null"]);
/** Callables whose target is fixed where they are written. */
const STATIC_CALLABLE_TYPES = new Set([
  ...NAME_TYPES,
  "anonymous_function",
  "arrow_function",
  "class_constant_access_expression",
  "object_creation_expression",
]);
const CLOSURE_IN_PARENS = /^\(\s*(static\s+)?(function|fn)\b/;

/** A string or heredoc without interpolation, a nowdoc, or a scalar. */
function isLiteral(node: Capture | undefined): boolean {
  if (node === undefined) return false;
  if (node.nodeType === "string" || node.nodeType === "nowdoc" || SCALAR_TYPES.has(node.nodeType)) return true;
  return (node.nodeType === "encapsed_string" || node.nodeType === "heredoc") && !node.text.includes("$");
}

/** Whether a static call's class is chosen by a value: not a name, `self`, `static`, `parent` or `$this`. */
function isClassValue(scope: Capture): boolean {
  if (NAME_TYPES.has(scope.nodeType) || scope.nodeType === "relative_scope") return false;
  return !(scope.nodeType === "variable_name" && scope.text === "$this");
}

/** One file's captures, grouped and paired. */
export class FileCaptures {
  private readonly by = new Map<string, Capture[]>();
  /** Each call's callee, by the call's node. */
  private readonly calleeOf = new Map<string, Capture>();
  /** {@link partsOf}'s pairings, computed on first use. */
  private readonly parts = new Map<string, Map<string, Capture[]>>();
  /** Each argument list's arguments, in order. */
  private readonly argumentsOf = new Map<Capture, Capture[]>();
  /** Each argument's value: its last own child. */
  private readonly valueOf = new Map<Capture, Capture>();
  /** Each named argument's name (`callback` of `callback: 'trim'`). */
  private readonly nameOf = new Map<Capture, string>();
  /** Each array's elements, keyed by its span: the array reaches a rule as another query capture of the same node. */
  private readonly elementsOf = new Map<string, Capture[]>();
  private readonly listEndingAt = new Map<string, Capture>();

  constructor(file: PackSourceFile) {
    for (const capture of file.captures[QUERY] ?? []) {
      const name = capture.name.slice(PREFIX.length);
      let list = this.by.get(name);
      if (list === undefined) this.by.set(name, (list = []));
      list.push(capture);
    }
    const lists = this.get("arguments");
    const args = this.get("argument");
    for (const list of lists) this.listEndingAt.set(key(list.end), list);
    group(this.argumentsOf, innermostEach(lists, args), args);
    const values = this.get("argument-value");
    innermostEach(args, values).forEach((arg, i) => {
      if (arg !== undefined) this.valueOf.set(arg, values[i]!);
    });
    const names = this.get("argument-name");
    innermostEach(args, names).forEach((arg, i) => {
      if (arg !== undefined) this.nameOf.set(arg, names[i]!.text);
    });
    const elements = this.get("element");
    const arrays = new Map<Capture, Capture[]>();
    group(arrays, innermostEach(this.get("array"), elements), elements);
    for (const [array, list] of arrays) this.elementsOf.set(span(array), list);
    // Strict, since a callee may itself be a call of the same span (`$f()()`).
    const callees = this.get("callee");
    innermostEach(this.get("call"), callees, true).forEach((call, i) => {
      if (call !== undefined) this.calleeOf.set(nodeKey(call), callees[i]!);
    });
  }

  get(name: string): Capture[] {
    return this.by.get(name) ?? [];
  }

  /** A function call's callee, for the call as any pattern captured it. */
  callee(call: Capture): Capture | undefined {
    return this.calleeOf.get(nodeKey(call));
  }

  /**
   * Each `owner` capture's `part` captures, in document order, keyed by the
   * owner's node (`nodeKey`), so an expression captured by another pattern
   * finds its parts. A part belongs to the innermost owner strictly holding it.
   */
  partsOf(owner: string, part: string): ReadonlyMap<string, readonly Capture[]> {
    const id = `${owner} ${part}`;
    let found = this.parts.get(id);
    if (found === undefined) {
      found = new Map();
      const parts = this.get(part);
      innermostEach(this.get(owner), parts, true).forEach((o, i) => {
        if (o === undefined) return;
        const list = found!.get(nodeKey(o));
        if (list === undefined) found!.set(nodeKey(o), [parts[i]!]);
        else list.push(parts[i]!);
      });
      this.parts.set(id, found);
    }
    return found;
  }

  /** The values of a call's arguments, in order. */
  argumentValues(call: Capture): (Capture | undefined)[] {
    return this.argumentsOfCall(call).map((a) => this.valueOf.get(a));
  }

  /**
   * The value a call passes for the parameter at `index` named `parameter`:
   * the argument named so, else the positional argument at `index` when it
   * comes before the first named one (PHP 8 allows positional arguments only
   * there).
   */
  argument(call: Capture, index: number, parameter: string): Capture | undefined {
    const args = this.argumentsOfCall(call);
    const named = args.find((a) => this.nameOf.get(a) === parameter);
    if (named !== undefined) return this.valueOf.get(named);
    const firstNamed = args.findIndex((a) => this.nameOf.has(a));
    const arg = firstNamed === -1 || index < firstNamed ? args[index] : undefined;
    return arg === undefined ? undefined : this.valueOf.get(arg);
  }

  private argumentsOfCall(call: Capture): readonly Capture[] {
    const list = this.listEndingAt.get(key(call.end));
    return list === undefined ? [] : (this.argumentsOf.get(list) ?? []);
  }

  /** Whether `node` names its target where it is written; see the module comment. */
  isStaticCallable(node: Capture | undefined): boolean {
    if (node === undefined) return false;
    if (STATIC_CALLABLE_TYPES.has(node.nodeType)) return true;
    if (STRING_TYPES.has(node.nodeType)) return isLiteral(node);
    if (node.nodeType === "parenthesized_expression") return CLOSURE_IN_PARENS.test(node.text);
    if (/(call_expression)$/.test(node.nodeType)) return /\(\s*\.\.\.\s*\)$/.test(node.text);
    if (node.nodeType === "array_creation_expression") {
      return (this.elementsOf.get(span(node)) ?? []).every((e) => (e.nodeType === "variable_name" && e.text === "$this") || this.isStaticCallable(e));
    }
    return false;
  }
}

const key = (p: SourcePosition): string => `${p.line}:${p.column}`;
const span = (c: Capture): string => `${key(c.start)}-${key(c.end)}`;

function group(into: Map<Capture, Capture[]>, owners: readonly (Capture | undefined)[], captured: readonly Capture[]): void {
  owners.forEach((owner, i) => {
    if (owner === undefined) return;
    const list = into.get(owner);
    if (list === undefined) into.set(owner, [captured[i]!]);
    else list.push(captured[i]!);
  });
}

/** The modifiers of a regular expression written as a PHP string literal; undefined when it has no delimiters. */
export function patternModifiers(literal: Capture): string | undefined {
  const pattern = (literal.nodeType === "string" ? literal.text.slice(1, -1).replace(/\\([\\'])/g, "$1") : literal.text.slice(1, -1)).trimStart();
  const open = pattern[0];
  if (open === undefined || /[\w\\\s]/.test(open)) return undefined;
  const close = ({ "(": ")", "[": "]", "{": "}", "<": ">" } as Record<string, string>)[open] ?? open;
  const end = pattern.lastIndexOf(close);
  return end <= 0 ? undefined : pattern.slice(end + 1);
}

/** One site before its scope is named. */
interface Site extends FlowSite {
  readonly kind: DynamicCodeFact["kind"];
  readonly construct: string;
  readonly expression: string;
  readonly literal?: true;
  /**
   * A named call's {@link callCandidates}, lower-cased: it is a site only
   * when none is a function the repository declares, known once every file
   * is read.
   */
  readonly candidates?: readonly string[];
}

/** The exec or dispatch site a call of global function `name` is, if any. */
function namedCallSite(name: string, call: Capture, captures: FileCaptures): Site | undefined {
  // Each argument by its position and its PHP 8 parameter name (php.net), so a named argument is read by name.
  const arg = (index: number, parameter: string) => captures.argument(call, index, parameter);
  const at = { construct: name, expression: call.text, position: call.start };
  const literal = (...nodes: (Capture | undefined)[]) => (nodes.length > 0 && nodes.every(isLiteral) ? { literal: true as const } : {});
  switch (name) {
    case "eval": {
      // A language construct: no named argument.
      const code = captures.argumentValues(call)[0];
      return { kind: "exec", ...at, operands: [code], ...literal(code) };
    }
    case "assert": {
      const assertion = arg(0, "assertion");
      return assertion !== undefined && STRING_TYPES.has(assertion.nodeType) ? { kind: "exec", ...at, operands: [assertion], ...literal(assertion) } : undefined;
    }
    case "preg_replace": {
      const pattern = arg(0, "pattern");
      if (pattern === undefined || !isLiteral(pattern) || !STRING_TYPES.has(pattern.nodeType) || pattern.nodeType === "heredoc" || pattern.nodeType === "nowdoc") return undefined;
      const replacement = arg(1, "replacement");
      return patternModifiers(pattern)?.includes("e") ? { kind: "exec", ...at, operands: [replacement], ...literal(replacement) } : undefined;
    }
    case "create_function": {
      const parameters = arg(0, "args");
      const code = arg(1, "code");
      return { kind: "exec", ...at, operands: [parameters, code], ...literal(parameters, code) };
    }
  }
  const index = CALLERS.has(name) ? 0 : CALLBACK_ARGUMENT.get(name);
  const callable = index === undefined ? undefined : arg(index, CALLBACK);
  if (callable === undefined) return undefined;
  return captures.isStaticCallable(callable) ? undefined : { kind: "dispatch", ...at, operands: [callable] };
}

const NOTHING_DECLARED: ReadonlySet<string> = new Set();

/**
 * Every exec and dispatch site in a file. `candidatesOf` names the functions
 * a callee may reach (`php-namespaces.ts`); a named call stays a candidate
 * until the repository's declarations are known.
 */
function codeSites(captures: FileCaptures, candidatesOf: (callee: Capture) => string[] | undefined): Site[] {
  const sites: Site[] = [];
  for (const call of captures.get("call")) {
    const callee = captures.callee(call);
    if (callee === undefined) continue;
    if (NAME_TYPES.has(callee.nodeType)) {
      const candidates = candidatesOf(callee);
      const name = builtinReached(candidates, NOTHING_DECLARED)?.toLowerCase();
      if (name === undefined || (!EXEC_FUNCTIONS.has(name) && !CALLERS.has(name) && !CALLBACK_ARGUMENT.has(name))) continue;
      const site = namedCallSite(name, call, captures);
      if (site !== undefined) sites.push({ ...site, candidates: candidates!.map((c) => c.toLowerCase()) });
    } else if (!captures.isStaticCallable(callee)) {
      sites.push({ kind: "dispatch", construct: "variable-function", expression: call.text, position: call.start, operands: [callee] });
    }
  }
  // A method named by a value (`$o->$m()`); an instance method named as written is no site.
  const methodNames = captures.partsOf("method-call", "method-name");
  for (const call of captures.get("method-call")) {
    const name = methodNames.get(nodeKey(call))?.[0];
    if (name === undefined || name.nodeType === "name") continue;
    sites.push({ kind: "dispatch", construct: "variable-method", expression: call.text, position: call.start, operands: [name] });
  }
  // A static call whose method or class is a value: `$c::$m()`, `$c::run()`. The value operands choose the code.
  const staticNames = captures.partsOf("static-call", "static-name");
  const staticScopes = captures.partsOf("static-call", "static-scope");
  for (const call of captures.get("static-call")) {
    const name = staticNames.get(nodeKey(call))?.[0];
    const scope = staticScopes.get(nodeKey(call))?.[0];
    const byName = name !== undefined && name.nodeType !== "name";
    const byClass = scope !== undefined && isClassValue(scope);
    if (!byName && !byClass) continue;
    sites.push({
      kind: "dispatch",
      construct: byName ? "variable-static-method" : "variable-static-class",
      expression: call.text,
      position: call.start,
      operands: [byName ? name : undefined, byClass ? scope : undefined],
    });
  }
  const classes = captures.partsOf("new", "class");
  for (const created of captures.get("new")) {
    sites.push({ kind: "dispatch", construct: "variable-new", expression: created.text, position: created.start, operands: [classes.get(nodeKey(created))?.[0]] });
  }
  return sites;
}

/** The enclosing scope of each position, named; undefined at a file's top level. */
function scopeNames(captures: FileCaptures, positions: readonly SourcePosition[]): (string | undefined)[] {
  const functions = captures.get("function");
  const methods = captures.get("method-decl");
  const closures = captures.get("closure");
  const types = [...captures.get("type"), ...captures.get("anonymous-class")];
  const scopes = [...functions, ...methods, ...closures];
  const owners = [...scopes, ...types];
  const names = new Map<Capture, string>();
  for (const label of ["function-name", "method-decl-name", "type-name"]) {
    const captured = captures.get(label);
    innermostEach(owners, captured).forEach((owner, i) => {
      if (owner !== undefined && !names.has(owner)) names.set(owner, captured[i]!.text);
    });
  }
  const typeOf = new Map<Capture, Capture | undefined>();
  innermostEach(types, methods).forEach((t, i) => typeOf.set(methods[i]!, t));
  const parentOf = new Map<Capture, Capture | undefined>();
  innermostEach(scopes, closures, true).forEach((p, i) => parentOf.set(closures[i]!, p));
  const methodSet = new Set(methods);
  const closureSet = new Set(closures);
  // Iterative, and cut at MAX_SCOPE_CLOSURES: thousands of nested closures overflowed the stack, and a name holding
  // each would grow with the square of the nesting.
  const nameOf = (scope: Capture): string => {
    let closures = 0;
    let at: Capture | undefined = scope;
    while (at !== undefined && closureSet.has(at) && closures <= MAX_SCOPE_CLOSURES) {
      closures += 1;
      at = parentOf.get(at);
    }
    if (closures > MAX_SCOPE_CLOSURES) return CUT_SCOPE;
    if (closures === 0) return declaredName(scope);
    // A closure at the top level is `{closure}`; one inside another scope is `{closure:<that scope>}`.
    const inner = at === undefined ? "{closure}" : `{closure:${declaredName(at)}}`;
    return `${"{closure:".repeat(closures - 1)}${inner}${"}".repeat(closures - 1)}`;
  };
  const declaredName = (scope: Capture): string => {
    if (methodSet.has(scope)) {
      const type = typeOf.get(scope);
      const owner = type === undefined ? undefined : (names.get(type) ?? "class@anonymous");
      return owner === undefined ? names.get(scope)! : `${owner}::${names.get(scope)}`;
    }
    return names.get(scope)!;
  };
  const points = positions.map((at): Capture => ({ name: "", nodeType: "", text: "", start: at, end: at }));
  return innermostEach(scopes, points).map((scope) => (scope === undefined ? undefined : nameOf(scope)));
}

/** The candidate files of each dynamic include in `path`, by position, as the resolver found them; empty without a resolver. */
function includeCandidates(path: string, context: FrameworkContext | undefined): Map<string, DynamicIncludeCandidates> {
  const found = new Map<string, DynamicIncludeCandidates>();
  for (const w of context?.resolve(path).written ?? []) {
    if (!isInclude(w) || !w.candidates?.length) continue;
    found.set(key(w.position), { files: w.candidates, total: Math.max(w.candidatesTotal ?? 0, w.candidates.length) });
  }
  return found;
}

/**
 * Each include in `file` whose path is not computable, scoped from the
 * digest, with the candidate files the resolver found for it; counted only,
 * so the database flow reads no operand of theirs.
 */
function includeSites(
  file: PackSourceFile,
  constant: ConstantLookup,
  scopes: ReadonlyMap<string, string>,
  context: FrameworkContext | undefined,
): { site: DigestSite; files?: DynamicIncludeCandidates }[] {
  const dynamic = readWrittenImports(file).filter((w) => isInclude(w) && isDynamicIncludePath(w.specifier, file.path, constant));
  if (dynamic.length === 0) return [];
  const readsHost = hostReader(file);
  const candidates = includeCandidates(file.path, context);
  return dynamic.map((w) => {
    const files = candidates.get(key(w.position));
    return {
      site: {
        kind: "include",
        construct: readsHost(w.specifier, w.position) ? "host-include" : "dynamic-include",
        expression: w.specifier,
        position: w.position,
        scope: scopes.get(key(w.position)),
      },
      ...(files && { files }),
    };
  });
}

/** The code of the notice that counts a site: the resolver's for an include, this module's otherwise. */
function noticeCode(site: DigestSite, database: boolean): string {
  if (site.kind === "include") return site.construct === "host-include" ? PHP_HOST_INCLUDE : PHP_DYNAMIC_INCLUDE;
  if (site.kind === "exec") return database ? PHP_DB_EXEC : PHP_DYNAMIC_EXEC;
  return database ? PHP_DB_DISPATCH : PHP_DYNAMIC_DISPATCH;
}

const before = (a: SourcePosition, b: SourcePosition): number => a.line - b.line || a.column - b.column;

/**
 * Dynamic-code captures a file may have before its dynamic code is skipped:
 * about twice what 1 MB of dense code yields (the runner's size limit), so a
 * file this large is generated data (a lookup table thousands of elements
 * long) rather than code, and reading it would cost more than the whole rest
 * of the repository.
 */
export const MAX_DYNAMIC_CAPTURES = 500_000;

/** The notice code of files whose dynamic code was not read: over {@link MAX_DYNAMIC_CAPTURES}. */
export const PHP_DYNAMIC_SKIPPED = "php-dynamic-skipped";

/** A site of a digest: its scope named, its operands compiled into the flow. */
type DigestSite = Omit<Site, "operands"> & { readonly scope?: string };

/**
 * What {@link readDynamicCode} needs from one file's `dynamic` captures, read
 * as the file is parsed (`FrameworkPack.digest`), so those captures need not
 * outlive it: the sites, the scope of each include, and the compiled flow.
 * `skipped` counts the captures of a file over {@link MAX_DYNAMIC_CAPTURES}.
 */
export type DynamicCodeDigest =
  | { readonly skipped: number }
  | { readonly sites: readonly DigestSite[]; readonly includeScopes: ReadonlyMap<string, string>; readonly flow: CompiledFlow };

/** One file's {@link DynamicCodeDigest}, from its captures alone. */
export function digestDynamicCode(file: PackSourceFile): DynamicCodeDigest {
  const count = file.captures[QUERY]?.length ?? 0;
  if (count > MAX_DYNAMIC_CAPTURES) return { skipped: count };
  const captures = new FileCaptures(file);
  const sites = codeSites(captures, callCandidates(file));
  const includes = readWrittenImports(file).filter(isInclude).map((w) => w.position);
  const names = scopeNames(captures, [...sites.map((s) => s.position), ...includes]);
  const includeScopes = new Map<string, string>();
  includes.forEach((at, i) => {
    const name = names[sites.length + i];
    if (name !== undefined) includeScopes.set(key(at), name);
  });
  return {
    sites: sites.map(({ operands: _, ...site }, i) => ({ ...site, scope: names[i] })),
    includeScopes,
    flow: compileFlow(file.path, captures, sites),
  };
}

/**
 * Every dynamic-code site of each file, in document order, database-driven
 * ones marked, each with the code of the notice that counts it; files
 * without one are left out. `digests` are each file's
 * {@link digestDynamicCode}, taken from `files` when absent. With `context`,
 * the pack's resolver, an include site carries its candidate files.
 * `skipped` names each file over {@link MAX_DYNAMIC_CAPTURES}.
 */
export function readDynamicCode(
  files: readonly PackSourceFile[],
  digests: ReadonlyMap<string, DynamicCodeDigest> = new Map(files.map((f) => [f.path, digestDynamicCode(f)])),
  context?: FrameworkContext,
): { readonly facts: Map<string, DynamicCodeFact[]>; readonly skipped: readonly { readonly path: string; readonly captures: number }[] } {
  const declared = declaredFunctions(files);
  const constant = repositoryConstants(files);
  const skipped: { path: string; captures: number }[] = [];
  const read: { file: PackSourceFile; digest: Extract<DynamicCodeDigest, { flow: CompiledFlow }> }[] = [];
  for (const file of files) {
    const digest = digests.get(file.path);
    if (digest === undefined) continue;
    if ("skipped" in digest) skipped.push({ path: file.path, captures: digest.skipped });
    else read.push({ file, digest });
  }
  const feeds = databaseFeeds(read.map(({ file, digest }) => ({ file, flow: digest.flow })), constant);
  const out = new Map<string, DynamicCodeFact[]>();
  for (const { file, digest } of read) {
    const fed = feeds.get(file.path);
    const code = digest.sites.flatMap((site, i) => (site.candidates?.some((c) => declared.has(c)) ? [] : [{ site, database: fed?.get(i) }]));
    const sites: { site: DigestSite; database?: DynamicCodeFact["database"]; files?: DynamicIncludeCandidates }[] = [
      ...code,
      ...includeSites(file, constant, digest.includeScopes, context),
    ];
    if (sites.length === 0) continue;
    out.set(
      file.path,
      sites
        .sort((a, b) => before(a.site.position, b.site.position))
        .map(({ site, database, files: candidates }): DynamicCodeFact => {
          const { kind, construct, expression, position, literal, scope } = site;
          return {
            kind,
            construct,
            expression,
            position,
            notice: noticeCode(site, database !== undefined),
            ...(literal === undefined ? {} : { literal }),
            ...(scope === undefined ? {} : { scope }),
            ...(database === undefined ? {} : { database }),
            ...(candidates === undefined ? {} : { candidates }),
          };
        }),
    );
  }
  return { facts: out, skipped };
}

/** How many files the skipped-files notice names before it counts the rest. */
const NOTICE_SKIPPED_FILES = 5;

/** The `[php-dynamic-skipped]` notice; empty when no file was skipped. */
export function dynamicCodeSkippedNotices(skipped: readonly { readonly path: string; readonly captures: number }[]): string[] {
  if (skipped.length === 0) return [];
  const named = skipped.slice(0, NOTICE_SKIPPED_FILES).map((s) => `${s.path} (${s.captures})`).join(", ");
  const more = skipped.length > NOTICE_SKIPPED_FILES ? `, and ${skipped.length - NOTICE_SKIPPED_FILES} more` : "";
  const one = skipped.length === 1;
  return [
    `PHP: [${PHP_DYNAMIC_SKIPPED}] ${skipped.length} file${one ? " has" : "s have"} more than ${MAX_DYNAMIC_CAPTURES} syntax nodes to read for dynamic code, so ${one ? "its" : "their"} dynamic code was not read: ${named}${more}.`,
  ];
}

/** The `[php-dynamic-exec]` and `[php-dynamic-dispatch]` notices; empty when there are none. */
export function dynamicCodeNotices(facts: ReadonlyMap<string, readonly DynamicCodeFact[]>): string[] {
  const of = (kind: DynamicCodeFact["kind"]) => [...facts].flatMap(([path, list]) => list.filter((f) => f.kind === kind).map((f) => ({ path, ...f })));
  const exec = of("exec");
  const dispatch = of("dispatch");
  const notices: string[] = [];
  if (exec.length > 0) {
    const literal = exec.filter((f) => f.literal).length;
    const one = exec.length === 1;
    notices.push(
      `PHP: [${PHP_DYNAMIC_EXEC}] ${exec.length} site${one ? " runs" : "s run"} a string as code: ${noticeLocations(exec)}${literal === 0 ? "" : `; ${literal} with literal code`}.`,
    );
  }
  if (dispatch.length > 0) {
    const one = dispatch.length === 1;
    notices.push(`PHP: [${PHP_DYNAMIC_DISPATCH}] ${dispatch.length} site${one ? " chooses" : "s choose"} what to run from a value: ${noticeLocations(dispatch)}.`);
  }
  const fed = (list: typeof exec) => list.filter((f) => f.database !== undefined);
  const dbExec = fed(exec);
  if (dbExec.length > 0) {
    const one = dbExec.length === 1;
    notices.push(`PHP: [${PHP_DB_EXEC}] ${dbExec.length} site${one ? " runs" : "s run"} code read from a database: ${noticeLocations(dbExec)}${tablesRead(dbExec)}.`);
  }
  const dbDispatch = fed(dispatch);
  if (dbDispatch.length > 0) {
    const one = dbDispatch.length === 1;
    notices.push(`PHP: [${PHP_DB_DISPATCH}] ${dbDispatch.length} site${one ? " chooses" : "s choose"} what to run from database data: ${noticeLocations(dbDispatch)}${tablesRead(dbDispatch)}.`);
  }
  const deep = [...facts].flatMap(([path, list]) => list.filter((f) => f.scope === CUT_SCOPE).map((f) => ({ path, ...f })));
  if (deep.length > 0) {
    const one = deep.length === 1;
    notices.push(
      `PHP: [${PHP_DEEP_SCOPE}] ${deep.length} site${one ? " sits" : "s sit"} in closures nested more than ${MAX_SCOPE_CLOSURES} deep; ${one ? "its" : "their"} scope is named to that depth: ${noticeLocations(deep)}.`,
    );
  }
  return notices;
}

/** How many tables a notice names before the rest are counted. */
const NOTICE_TABLES = 5;

/** `; tables a, b`: the tables database-driven sites read, the rest counted; empty when no query's SQL is literal. */
function tablesRead(found: readonly DynamicCodeFact[]): string {
  const tables = [...new Set(found.flatMap((f) => f.database!.tables))].sort((a, b) => a.localeCompare(b));
  if (tables.length === 0) return "";
  const more = tables.length > NOTICE_TABLES ? `, and ${tables.length - NOTICE_TABLES} more` : "";
  return `; table${tables.length === 1 ? "" : "s"} ${tables.slice(0, NOTICE_TABLES).join(", ")}${more}`;
}

const GRAMMAR = "tree-sitter-php@0.25.1";
const MANUAL = "https://www.php.net/manual/en/";
const rule = (page: string): RuleProvenance => ({ verifiedAgainst: [GRAMMAR, "PHP manual"], verifiedOn: "2026-11-16", source: `${MANUAL}${page}` });

const PROVENANCE: Readonly<Record<string, RuleProvenance>> = {
  [QUERY]: { verifiedAgainst: [GRAMMAR], verifiedOn: "2026-11-16", source: "https://github.com/tree-sitter/tree-sitter-php/blob/v0.25.1/php/src/node-types.json" },
  eval: rule("function.eval.php"),
  // A string assertion is evaluated as PHP code (removed in 8.0).
  assert: rule("function.assert.php"),
  // The `e` modifier evaluated the replacement as PHP code (removed in 7.0).
  "preg-replace-e": rule("reference.pcre.pattern.modifiers.php"),
  "create-function": rule("function.create-function.php"),
  "call-user-func": rule("function.call-user-func.php"),
  callables: rule("language.types.callable.php"),
  "variable-functions": rule("functions.variable-functions.php"),
  "variable-new": rule("language.oop5.basic.php#language.oop5.basic.new"),
  includes: rule("function.include.php"),
  // Database flow (php-database-flow.ts): the fetch functions and methods that return a result's rows.
  "mysql-fetch": rule("function.mysql-fetch-assoc.php"),
  "mysqli-fetch": rule("class.mysqli-result.php"),
  "pdo-fetch": rule("class.pdostatement.php"),
  "pgsql-fetch": rule("function.pg-fetch-assoc.php"),
  "oci-fetch": rule("function.oci-fetch-assoc.php"),
  "sqlsrv-fetch": rule("function.sqlsrv-fetch-array.php"),
  "odbc-fetch": rule("function.odbc-fetch-array.php"),
  "database-clients": rule("class.pdo.php"),
  // WordPress's $wpdb and its get_var, get_row, get_col and get_results.
  wpdb: { verifiedAgainst: ["WordPress developer reference"], verifiedOn: "2026-11-16", source: "https://developer.wordpress.org/reference/classes/wpdb/" },
  // CodeIgniter 3's result(), result_array(), row() and row_array().
  "codeigniter-results": { verifiedAgainst: ["CodeIgniter 3 user guide"], verifiedOn: "2026-11-16", source: "https://codeigniter.com/userguide3/database/results.html" },
};

export const phpDynamicCode: FrameworkPack<DynamicCodeDigest> = {
  id: "php-dynamic",
  produces: ["dynamicCode"],
  // A getter, so the path is computed on first use rather than at import.
  get queries() {
    return [{ name: QUERY, path: join(PHP_PACKAGE.queryDir("php-dynamic"), `${QUERY}.scm`) }];
  },
  provenance: PROVENANCE,
  // Each file's captures are read as it is parsed and then released: every file's at once ran out of memory.
  digest: digestDynamicCode,
  read(files: readonly PackSourceFile[], kinds: readonly FactKind[], context?: FrameworkContext, digests?: ReadonlyMap<string, DynamicCodeDigest>): FrameworkFacts {
    if (!kinds.includes("dynamicCode")) return { facts: new Map(), notices: [] };
    const { facts: found, skipped } = readDynamicCode(files, digests, context);
    const facts = new Map<string, Omit<FileFacts, "path">>([...found].map(([path, dynamicCode]) => [path, { dynamicCode }]));
    return { facts, notices: [...dynamicCodeSkippedNotices(skipped), ...dynamicCodeNotices(found)] };
  },
};
