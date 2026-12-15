/**
 * The pack contract: the facts a language pack returns for one file.
 *
 * A pack's contract is facts out. How a pack finds them (a parser, queries, a
 * resolver over the whole project) is its own business and appears nowhere
 * here; consumers read only {@link FileFacts}. Every fact kind is an optional
 * field, so a pack fills the kinds it produces and leaves the rest absent.
 *
 * Fact kinds are split in two. Produced kinds have a pack filling them today.
 * Declared kinds are typed now so the packs that will fill them can do so
 * without a change to this contract; nothing produces them yet. Build facts
 * are not a fact kind: a build file's model is `ModuleBuildModel`
 * (`build-model.ts`).
 *
 * @module lang-kit/pack-contract
 */

import { trimChar, trimLeading } from "./text-trim.js";

// ── Positions ───────────────────────────────────────────────────────────────

/** A position in a file. */
export interface SourcePosition {
  /** One-based line. */
  readonly line: number;
  /**
   * Zero-based column in UTF-16 code units: it indexes the line as
   * `String.prototype` methods do, not by UTF-8 byte.
   */
  readonly column: number;
}

/** A range in a file; `end` is exclusive. */
export interface SourceSpan {
  readonly start: SourcePosition;
  readonly end: SourcePosition;
}

// ── Imports (produced) ──────────────────────────────────────────────────────

/** A project file one file refers to, with the names that led there. */
export interface FileReference {
  /**
   * Project-relative path of the target file. A language whose imports name a
   * package directory (Go) gives the directory; the zones phase expands it to
   * the files beneath (`resolveEdgeTarget` in `analyzers/zones.ts`).
   */
  readonly to: string;
  /** Sorted, distinct; `*` for a wildcard import. */
  readonly symbols: readonly string[];
  /**
   * Set when every import that leads here is seen by type checkers only
   * (Python's `if TYPE_CHECKING:`); sourcevision records the edge as `type`.
   */
  readonly typeOnly?: true;
}

/** The build-system module an external package comes from, when the resolver knows it. */
export interface ExternalModule {
  readonly path: string;
  readonly version?: string;
}

/** A package outside the project that one file refers to. */
export interface ExternalReference {
  /** Package name, e.g. `java.util`. No version. */
  readonly package: string;
  /** Sorted, distinct; `*` for a wildcard import. */
  readonly symbols: readonly string[];
  /** Held in memory only; the imports schema has no field for it. */
  readonly module?: ExternalModule;
}

/**
 * Why an import might not run when its module loads.
 *
 * - `type-checking`: under `if TYPE_CHECKING:` (Python), seen by type checkers only.
 * - `optional`: inside a `try:` whose handler catches the import's failure
 *   (Python's `ImportError` or `ModuleNotFoundError`).
 * - `conditional`: runs only under a condition. PHP `include`/`require` inside
 *   `if`/`else`/`switch` or a loop, inside a function or method body, or
 *   behind a `function_exists`/`class_exists`/`defined` check.
 */
export const IMPORT_GUARDS = ["type-checking", "optional", "conditional"] as const;

export type ImportGuard = (typeof IMPORT_GUARDS)[number];

/**
 * Which PHP statement wrote an import: one of the four include forms, or a
 * `use` of a class or namespace, a function or a constant.
 */
export const IMPORT_FORMS = ["include", "include_once", "require", "require_once", "use", "use function", "use const"] as const;

export type ImportForm = (typeof IMPORT_FORMS)[number];

/** One import as the file writes it, before resolution. */
export interface WrittenImport {
  /**
   * The module as written; a relative import keeps its leading dots (`..pkg`, `.`).
   * A PHP include gives its path expression's source text, quotes included
   * (`'lib/db.php'`, `dirname(__FILE__) . '/x.php'`, `$file`); a PHP `use`
   * gives the qualified name, a group use's prefix joined to each entry
   * (`use A\{B}` gives `A\B`).
   */
  readonly specifier: string;
  /** Set by a pack whose language has several import statements (PHP); absent otherwise. */
  readonly form?: ImportForm;
  /** The local name the import binds when the file renames it (PHP `use A\B as C` gives `C`). */
  readonly alias?: string;
  /** Names imported from the module, as written, in order; `*` for a wildcard; empty when the module itself is imported. */
  readonly names: readonly string[];
  /** Where the specifier starts. */
  readonly position: SourcePosition;
  /** Absent for an import that always runs. */
  readonly guard?: ImportGuard;
  /**
   * For an include whose path is built at run time but starts or ends with
   * literal text (PHP `"config/" . $_SERVER['HTTP_HOST'] . ".php"`): the
   * project files it could load (here, files under `config/` ending in
   * `.php`). Sorted, distinct, project-relative; a pack may cap the list.
   * Absent when the path is fully literal, its literal text matches no file,
   * or that text does not narrow the files down.
   *
   * Candidates are evidence, not edges: consumers must never turn them into
   * import edges. A pack that also reports the include as a dynamic-code site
   * copies them to {@link DynamicCodeFact.candidates}, which sourcevision
   * persists; this field itself is held in memory only.
   */
  readonly candidates?: readonly string[];
  /**
   * How many files matched when the pack cut {@link candidates} to its cap,
   * so a consumer can say the list is partial; absent when the list is whole.
   */
  readonly candidatesTotal?: number;
}

/** Everything one file refers to. Both lists are sorted and deduplicated. */
export interface FileReferences {
  /** Never contains the file itself. */
  readonly files: readonly FileReference[];
  readonly external: readonly ExternalReference[];
  /**
   * The file's imports as written, in document order, for a pack that reports
   * them (Python). Absent otherwise.
   */
  readonly written?: readonly WrittenImport[];
}

// ── Symbols (produced) ──────────────────────────────────────────────────────

/**
 * What a declared symbol is. Language terms are kept rather than mapped onto
 * one another: a Go `struct` is not reported as a `class`.
 *
 * - `class`, `interface`, `enum`, `record`, `annotation`: Java type declarations
 *   (`annotation` is an `@interface`). Go's `interface` uses the same kind.
 * - `struct`, `alias`: Go `type S struct{…}` and `type A = B`.
 * - `function`, `method`, `constructor`: callables. A Go method's container is
 *   its receiver's base type; a Java method's is its enclosing type.
 * - `table`: a SQL table created by `CREATE TABLE`.
 * - `variable`: a name assigned at module level (Python).
 * - `trait`: a PHP `trait T {}`. Not reported as a `class` or `interface`; its
 *   methods take it as their container.
 * - `namespace`: a PHP `namespace A\B;` (or braced `namespace A\B {…}`), named
 *   as written. It is not a container: a class inside keeps no container.
 * - `constant`: a PHP `const X = 1;` at namespace level, a class constant
 *   (container: its class, interface, trait or enum), or `define('X', …)`
 *   whose name is a literal.
 *
 * Python uses `class`, `function` (sync or async) and `method` (a function
 * defined directly in a class body).
 */
export const SYMBOL_KINDS = [
  "class",
  "interface",
  "enum",
  "record",
  "annotation",
  "struct",
  "alias",
  "function",
  "method",
  "constructor",
  "table",
  "variable",
  "trait",
  "namespace",
  "constant",
] as const;

export type SymbolKind = (typeof SYMBOL_KINDS)[number];

/** A type, callable or table a file declares. */
export interface SymbolFact {
  /** Simple name as declared, unquoted (`Owner`, `ServeHTTP`, `owners`). */
  readonly name: string;
  readonly kind: SymbolKind;
  /** Where the name starts. */
  readonly position: SourcePosition;
  /** The whole declaration, from its first token (modifiers included) to its last. */
  readonly span: SourceSpan;
  /**
   * The type a member belongs to (a method's enclosing class, a Go method's
   * receiver base type, a nested type's outer type) or a table's schema.
   * Absent at top level, and for a Java member of an anonymous class: it
   * belongs to no named type, so it does not take the one around it.
   */
  readonly container?: string;
  /**
   * Python decorators on the declaration, as written without the `@`
   * (`dataclass`, `app.get("/items")`), outermost first; `span` then starts
   * at the first decorator. Absent when there are none.
   */
  readonly decorators?: readonly string[];
  /**
   * On Python's module-level `__all__` assigned a literal list or tuple of
   * strings: those strings, in order. Absent for any other value.
   */
  readonly exports?: readonly string[];
}

// ── Declarations (produced) ─────────────────────────────────────────────────

/**
 * What one file declares, by name: the namespaces (or packages) it opens and
 * the types it declares, each with the name other files reach it by. Unlike
 * `symbols`, which lists every declaration with its span, this is the short
 * per-file index a reader needs to find where a type lives, including one
 * nothing imports.
 */
export interface DeclarationsFact {
  /** Namespaces as written (`Acme\Billing`), in document order, distinct; empty when the file declares its types globally. */
  readonly namespaces: readonly string[];
  /** Named types in document order; an anonymous type is not one. A type declared inside a conditional block is. */
  readonly types: readonly DeclaredType[];
}

/** A named type a file declares. */
export interface DeclaredType {
  /** Simple name as declared (`Invoice`). */
  readonly name: string;
  /** The name qualified by its namespace, in the language's own spelling (`Acme\Billing\Invoice`); `name` when global. */
  readonly qualifiedName: string;
  /** One of the type kinds of {@link SymbolKind} (`class`, `interface`, `trait`, `enum`). */
  readonly kind: SymbolKind;
  /** Where the name starts. */
  readonly position: SourcePosition;
}

// ── Calls (produced) ────────────────────────────────────────────────────────

/** A string literal passed directly as a call argument. */
export interface StringArgument {
  /** The literal as written, quotes (or text-block delimiters) included. */
  readonly text: string;
  readonly start: SourcePosition;
  readonly end: SourcePosition;
}

/** One call site. Calls are listed in the order their argument lists open. */
export interface CallFact {
  /** Called method or function; absent when the callee is not a name (`f()()`). */
  readonly callee?: string;
  /**
   * Receiver as written (`jdbcTemplate`, `s.db`, PHP's `$this->db` or the
   * static scope `Foo`, `self`, `parent`); absent for an unqualified call.
   */
  readonly receiver?: string;
  /**
   * Set for an object creation (PHP `new Foo\Bar(…)`, or `new Foo` with no
   * argument list): `callee` is the class as written, absent for an
   * anonymous class or a class that is not a name (`new $class`).
   */
  readonly construct?: true;
  /**
   * String literals passed directly to this call, in order. A literal inside a
   * nested call belongs to that call: `f(g("x"))` gives `"x"` to `g`.
   */
  readonly strings: readonly StringArgument[];
}

// ── Routes (produced) ───────────────────────────────────────────────────────

/** A request route a file serves (a Spring `@GetMapping`, a Go `mux.HandleFunc`). */
export interface RouteFact {
  /** Upper-case HTTP method; absent when the route accepts any method. */
  readonly method?: string;
  /** The path pattern as declared, e.g. `/owners/{id}`. */
  readonly path: string;
  /** Name of the function or method that handles it, when known. */
  readonly handler?: string;
  /**
   * Where the route is declared when not in the handler file's own code: a
   * convention (`docroot public`) or a configuration line (`public/.htaccess:3`).
   */
  readonly source?: string;
  readonly position: SourcePosition;
}

// ── Entry points (produced) ─────────────────────────────────────────────────

/**
 * A way into the program other than a request route: a script run from the
 * command line (a PHP file with a `#!/usr/bin/env php` shebang) or by cron.
 */
export interface EntryPointFact {
  readonly kind: "cli" | "cron";
  /** Why the pack calls it one: the rule (`shebang`), or the line that runs it (`crontab:3`). */
  readonly source: string;
  /** For `cron`: the schedule as written (`*\/5 * * * *`, `@daily`). */
  readonly schedule?: string;
  /** For `cron`: the crontab-like file (repository-relative) and 1-based line of the job. */
  readonly crontab?: { readonly file: string; readonly line: number };
  readonly position: SourcePosition;
}

// ── Components (declared: no pack produces them yet) ────────────────────────

/** A framework-managed unit a file declares (a React component, a Spring bean). */
export interface ComponentFact {
  readonly name: string;
  /** The framework's own term for it, e.g. `react-component`, `spring-service`. */
  readonly kind: string;
  readonly position: SourcePosition;
}

// ── Outbound calls (produced) ───────────────────────────────────────────────

/** A call that leaves the process. Mirrors sourcevision's outbound dependency, per file. */
export interface OutboundCallFact {
  readonly kind: "http" | "grpc" | "queue" | "database" | "cache" | "env";
  /**
   * Where the call points: a URL or address when `targetSource` is `literal`,
   * the variable's name for `env`, the key for `config`, `""` for `unknown`.
   */
  readonly target: string;
  readonly targetSource: "literal" | "env" | "config" | "unknown";
  /** The client making the call: `fetch`, `RestTemplate`, `pgx`, … */
  readonly client: string;
  /**
   * How sure the pack is that this is an outbound call at all, not where it
   * points (that is `targetSource`); sourcevision's `Confidence`. `certain`
   * for a call on a receiver known to be the client, `likely` when the
   * receiver is not known but the call's shape matches, `inferred` for
   * weaker evidence. Absent when the pack does not grade.
   */
  readonly confidence?: "certain" | "likely" | "inferred";
  readonly position: SourcePosition;
}

// ── Config reads and flag checks (produced) ─────────────────────────────────
//
// Language-neutral: any pack may fill them. Neither records a value — only
// names, keys, files and positions — so no secret or setting is ever copied
// out of the code.

/**
 * Where a configuration value is read from.
 *
 * - `file`: a code file of the project that holds settings (`config.php`'s array).
 * - `env`: an environment variable.
 * - `ini`, `yaml`, `xml`, `json`: a settings file in that format.
 * - `define`: a constant defined from configuration (PHP `define('DB_HOST', …)`).
 * - `unknown`: the pack sees a read but not its source.
 */
export const CONFIG_SOURCES = ["file", "env", "ini", "yaml", "xml", "json", "define", "unknown"] as const;

export type ConfigSource = (typeof CONFIG_SOURCES)[number];

/** One place a file reads a configuration value. No value is recorded. */
export interface ConfigReadFact {
  /**
   * The key as written; nested access is dotted (`$config['db']['host']`
   * gives `db.host`), an environment variable is its name.
   */
  readonly key: string;
  readonly source: ConfigSource;
  /** Project-relative, forward-slash file the value comes from, when the pack knows it. */
  readonly sourceFile?: string;
  /** Where the read starts. */
  readonly position: SourcePosition;
}

/**
 * How a flag is checked.
 *
 * - `constant`: a constant (`if (FEATURE_NEW_CHECKOUT)`).
 * - `config`: a configuration value (`$config['features']['new_checkout']`).
 * - `function`: a project helper (`feature_enabled('new_checkout')`).
 * - `sdk`: a feature-flag SDK call (`$ld->variation('new-checkout', …)`).
 * - `env`: an environment variable (`getenv('FF_NEW_CHECKOUT')`).
 */
export const FLAG_MECHANISMS = ["constant", "config", "function", "sdk", "env"] as const;

export type FlagMechanism = (typeof FLAG_MECHANISMS)[number];

/** A range of whole lines, one-based and inclusive at both ends. */
export interface LineRange {
  readonly start: number;
  readonly end: number;
}

/** One place a file checks a feature flag. No value is recorded. */
export interface FlagCheckFact {
  /** The flag as written: the constant, key, helper argument or SDK key. */
  readonly name: string;
  /** `name` through {@link normalizeFlagName}, so one flag checked several ways meets itself. */
  readonly normalized: string;
  readonly mechanism: FlagMechanism;
  /** The SDK or helper that checks it (`LaunchDarkly`, `feature_enabled`); absent for a bare constant or key. */
  readonly client?: string;
  /** Where the check starts. */
  readonly position: SourcePosition;
  /**
   * The lines the check controls when it is the condition of an `if`,
   * ternary or `match` (the branch bodies, `else` included). Absent when the
   * check gates no code the pack can see (its result is stored or returned).
   */
  readonly gated?: LineRange;
}

/** Prefixes that mark a name as a flag rather than naming it, after separators are unified. */
const FLAG_PREFIXES = ["features_", "feature_", "ff_"] as const;

/**
 * A flag name in the form two spellings of one flag share: lower-case, runs of
 * `.`, `-`, `/`, `:` and white space unified to `_`, one leading `features_`,
 * `feature_` or `ff_` dropped, outer `_` trimmed. `FEATURE_NEW_CHECKOUT`,
 * `features.new_checkout` and `ff-new-checkout` all give `new_checkout`. A name
 * that is only a prefix keeps it (`feature` stays `feature`).
 */
export function normalizeFlagName(name: string): string {
  const unified = trimChar(name.toLowerCase().replace(/[\s./:\-_]+/g, "_"), "_");
  const prefix = FLAG_PREFIXES.find((p) => unified.startsWith(p) && unified.length > p.length);
  return prefix === undefined ? unified : trimLeading(unified.slice(prefix.length), "_");
}

// ── Version floor (produced) ────────────────────────────────────────────────

/**
 * The oldest language version a file's syntax needs: the highest version any
 * of the pack's syntax rules sets for a construct the file uses, with the
 * construct that set it. Observed syntax only — what the file calls
 * (functions, classes) and how the runtime is configured play no part, so the
 * file may need a newer version than this, never an older one.
 */
export interface VersionFloorFact {
  /** Language version as `major.minor`, e.g. `7.4`. */
  readonly version: string;
  /** The rule that set it, a stable id (`arrow-functions`). */
  readonly rule: string;
  /** The construct in words (`arrow function`). */
  readonly construct: string;
  /** URL of the language's own page that dates the construct (a migration guide or release changelog). */
  readonly source: string;
  /** The construct's first use in the file. */
  readonly position: SourcePosition;
}

/**
 * `major.minor` versions compared numerically: negative when `a` is older, 0
 * when equal, positive when newer. `7.10` is newer than `7.4`.
 */
export function compareLanguageVersions(a: string, b: string): number {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

// ── Legacy constructs (produced) ────────────────────────────────────────────

/** A language version and the language's own page that names it (a migration guide or release changelog). */
export interface LanguageBoundary {
  /** `major.minor`, e.g. `7.0`. */
  readonly version: string;
  /** URL of the page. */
  readonly source: string;
}

/**
 * What a later language version did to a construct: `removed` (some version
 * removed it, or stopped reading it as before), `deprecated` (deprecated, not
 * yet removed), `notice` (worth a review — it depends on configuration, or
 * its meaning changed — never a removal).
 */
export const LEGACY_STATUSES = ["removed", "deprecated", "notice"] as const;
export type LegacyStatus = (typeof LEGACY_STATUSES)[number];

/**
 * One use of a construct a later language version removed or deprecated, or
 * changed the meaning of. Every version it names comes with its guide page.
 */
export interface LegacyConstructFact {
  /** The rule that matched, a stable id (`mysql-functions`). */
  readonly rule: string;
  /** The construct in words, the use's own name where it has one (`mysql_query()`). */
  readonly construct: string;
  readonly status: LegacyStatus;
  /** Where it was deprecated. */
  readonly deprecated?: LanguageBoundary;
  /** Where it was removed, or stopped being read as before. */
  readonly removed?: LanguageBoundary;
  /** Where a `notice`'s meaning changed. */
  readonly changed?: LanguageBoundary;
  /** The page behind `status`: `removed`'s, else `deprecated`'s, else `changed`'s, else the page describing the notice. */
  readonly source: string;
  /** Set when the rule sees only a likely case (it cannot see the whole program). */
  readonly likely?: true;
  readonly position: SourcePosition;
}

// ── Dynamic code (produced) ─────────────────────────────────────────────────

/**
 * What a dynamic-code site does: `exec` runs a string as code (`eval`),
 * `dispatch` picks the function, method or class to run from a value
 * (`$f()`, `new $class`), `include` loads a file whose path is built at run
 * time.
 */
export const DYNAMIC_CODE_KINDS = ["exec", "dispatch", "include"] as const;
export type DynamicCodeKind = (typeof DYNAMIC_CODE_KINDS)[number];

/**
 * One place code runs a string as code or chooses what to run from a value:
 * what reading the files alone cannot explain. Locations and the expression
 * as written only, never a value.
 */
export interface DynamicCodeFact {
  readonly kind: DynamicCodeKind;
  /** What matched, a stable id: the function's name (`eval`, `call_user_func`) or the syntax (`variable-function`). */
  readonly construct: string;
  /** The expression as written: the call, `new` or include path. */
  readonly expression: string;
  /** The enclosing function, `Class::method` or closure; absent at a file's top level. */
  readonly scope?: string;
  /** Set when the code an `exec` site runs is written as literals alone (`eval('return 1;')`). */
  readonly literal?: true;
  /** Set on an `exec` or `dispatch` site fed by a database query result: what feeds it. */
  readonly database?: DynamicCodeDatabase;
  /** The code of the pack notice that counts the site (`php-db-dispatch`); absent for a pack that notices none. */
  readonly notice?: string;
  /** On an `include` site: the project files it could load (`WrittenImport.candidates`), never edges. */
  readonly candidates?: DynamicIncludeCandidates;
  readonly position: SourcePosition;
}

/** The files a dynamic include could load. */
export interface DynamicIncludeCandidates {
  /** Sorted, distinct, project-relative; a pack may cap the list. */
  readonly files: readonly string[];
  /** How many files matched, `files.length` or more. */
  readonly total: number;
}

/**
 * The database data an `exec` or `dispatch` site runs or dispatches on: the
 * tables and columns its queries read, and where each value comes from.
 * Names and locations only, never row data.
 */
export interface DynamicCodeDatabase {
  /** Tables the feeding queries name, sorted; empty when no feeding query's SQL is literal. */
  readonly tables: readonly string[];
  /** `table.column` from the feeding queries' literal SELECT lists, sorted; empty for `SELECT *`. */
  readonly columns: readonly string[];
  /** Each query or fetch call the value comes from, by file and position, sorted. */
  readonly sources: readonly DynamicCodeSource[];
}

/** Where a database-derived value comes from: a query or fetch call. */
export interface DynamicCodeSource {
  /** Project-relative path of the file holding the call. */
  readonly path: string;
  readonly position: SourcePosition;
}

// ── Test behaviours (produced) ──────────────────────────────────────────────

/**
 * What a call in a test does that a unit test should not: `spawn` starts a
 * process, `bind` opens a listening port, `network` makes an outbound call,
 * `sleep` waits on a real timer, `wall-clock` reads the real time.
 */
export const TEST_BEHAVIOR_KINDS = ["spawn", "bind", "network", "sleep", "wall-clock"] as const;
export type TestBehaviorKind = (typeof TEST_BEHAVIOR_KINDS)[number];

/** One call in a test file that does a {@link TestBehaviorKind}. */
export interface TestBehaviorFact {
  readonly kind: TestBehaviorKind;
  /** One-based line of the call. */
  readonly line: number;
  /** The callee as written, without its arguments: `cp.execSync`, `server.listen`, `new Date`. */
  readonly callee: string;
  /** The module the callee resolves to, when known, so a consumer can tell whether the test mocks it. */
  readonly module?: string;
  /** Set when the call's result is awaited. */
  readonly awaited?: true;
}

/**
 * One rule of a {@link TestBehaviorPatternTable}. `callee` is read by where
 * the call resolves: with `module`, the name it resolves to in that module
 * (`execSync` for `cp.execSync`, `spawn` for an aliased import) or `*` for
 * any of it; without, the callee as written for a global (`Date.now`,
 * `new Date`), or `.name` for a method of that name on any receiver.
 */
export interface TestBehaviorPattern {
  readonly kind: TestBehaviorKind;
  /** Without the `node:` prefix; it matches with or without it. */
  readonly module?: string;
  readonly callee: string;
  /** Matches only an awaited call. */
  readonly awaited?: true;
  /** Matches only a call with no arguments (`new Date()`, not `new Date(0)`). */
  readonly noArguments?: true;
}

/**
 * A language's test-behaviour patterns as data, for a language sourcevision
 * parses itself; a pack applies its own through {@link matchTestBehavior}
 * too, so both yield one fact shape.
 */
export interface TestBehaviorPatternTable {
  /** In match order: the first pattern that matches a call decides its kind. */
  readonly patterns: readonly TestBehaviorPattern[];
  /** Calls whose first argument names a module the test replaces; a behaviour resolving to it is mocked. */
  readonly mockCalls: readonly string[];
  /** Calls that put the file's timers on a fake clock; its timer waits are then not real sleeps. */
  readonly fakeTimerCalls: readonly string[];
}

/** One call in a test file as the consumer resolved it, for {@link matchTestBehavior}. */
export interface TestBehaviorCall {
  readonly line: number;
  /** The callee as written, without its arguments. */
  readonly callee: string;
  /** The module the callee resolves to; absent for a global or an unresolved receiver. */
  readonly module?: string;
  /** The name the callee resolves to in `module`; defaults to the callee's last `.` segment. */
  readonly resolvedName?: string;
  readonly awaited?: boolean;
  readonly argumentCount?: number;
}

const withoutNodePrefix = (module: string): string =>
  module.startsWith("node:") ? module.slice("node:".length) : module;

function patternMatches(pattern: TestBehaviorPattern, call: TestBehaviorCall): boolean {
  if (pattern.awaited && call.awaited !== true) return false;
  if (pattern.noArguments && (call.argumentCount ?? 0) > 0) return false;
  if (pattern.module !== undefined) {
    if (call.module === undefined || withoutNodePrefix(call.module) !== pattern.module) return false;
    if (pattern.callee === "*") return true;
    const name = call.resolvedName ?? call.callee.slice(call.callee.lastIndexOf(".") + 1);
    return name === pattern.callee;
  }
  if (pattern.callee.startsWith(".")) return call.callee.endsWith(pattern.callee);
  return call.module === undefined && call.callee === pattern.callee;
}

/** The fact `call` is under `table`'s first matching pattern; undefined when none matches. */
export function matchTestBehavior(
  table: TestBehaviorPatternTable,
  call: TestBehaviorCall,
): TestBehaviorFact | undefined {
  const pattern = table.patterns.find((p) => patternMatches(p, call));
  if (pattern === undefined) return undefined;
  return {
    kind: pattern.kind,
    line: call.line,
    callee: call.callee,
    ...(call.module === undefined ? {} : { module: call.module }),
    ...(call.awaited === true ? { awaited: true as const } : {}),
  };
}

// ── Resources (produced) ────────────────────────────────────────────────────

/** The provider a resource belongs to. */
export interface ResourceProvider {
  /** The provider's local name, e.g. `aws` (from the type's prefix, or the resource's `provider` argument). */
  readonly name: string;
  /** The version constraint exactly as written in the declaring module's `required_providers`, e.g. `>= 5.0`. */
  readonly version?: string;
}

/**
 * Settings an audit reads from a resource. Each value is the text as written
 * in the declaration, never normalised: a quoted string without interpolation
 * gives its content (`"postgres"` → `postgres`), any other expression its
 * source text (`var.engine_version`). A setting the resource does not write is
 * absent.
 */
export interface ResourceAttributes {
  /** Database or cache engine, e.g. `postgres` (`engine` on `aws_db_instance`). */
  readonly engine?: string;
  /** Engine version, e.g. `15.4`, or Cloud SQL's `database_version` (`POSTGRES_15`). */
  readonly engineVersion?: string;
  /** Function runtime, e.g. `python3.12` (Lambda, Cloud Functions). */
  readonly runtime?: string;
  /** Container image, e.g. `nginx:1.27` or a Lambda `image_uri`. */
  readonly image?: string;
  /** Kubernetes version of a managed cluster, e.g. `1.30` (EKS `version`, GKE `min_master_version`). */
  readonly clusterVersion?: string;
}

/** A place in a project: a project-relative, forward-slash file and a one-based line. */
export interface SourceLocation {
  readonly file: string;
  readonly line: number;
}

/**
 * An attribute whose expression resolved to a string in one module instance:
 * `var.x` through the module call's arguments or the variable's default,
 * `local.x`, or one branch of `cond ? null : x`. Nothing is evaluated: no
 * function, interpolation or arithmetic.
 */
export interface ResolvedAttribute {
  /** The expression as written in the resource, e.g. `var.engine`. */
  readonly written: string;
  /** `conditional` when the value is one branch of a ternary whose other branch is `null`; else `literal`. */
  readonly confidence: "literal" | "conditional";
  /** Where the string is written: the module call argument, the variable's default or the local. */
  readonly from: SourceLocation;
}

/**
 * One instance of the module that declares a resource: the call path that
 * reaches it, and the attributes that resolve there. Present only when at
 * least one attribute resolves; `attributes` then carry the resolved values.
 */
export interface ResourceInstance {
  /** The call path from a root module, e.g. `module.db.module.db_instance`; absent at a root module. */
  readonly module?: string;
  /** The module call in the root module that starts `module`; absent at a root module. */
  readonly call?: SourceLocation;
  readonly resolved: Readonly<Partial<Record<keyof ResourceAttributes, ResolvedAttribute>>>;
}

/**
 * A piece of infrastructure an IaC file declares. The coarse kind (bucket,
 * queue, …) is not part of the fact: consumers classify `type` with
 * `IAC_KINDS` (`iac-kinds.ts`). Every field after `position` is optional and
 * filled only by a pack that reads it.
 *
 * A resource in a module that several calls instantiate with different
 * values has one fact per distinct set of resolved values, each with its
 * `instance`; consumers that list a resource once read every fact for it.
 */
export interface ResourceFact {
  /** Resource type as declared, e.g. `aws_db_instance`. */
  readonly type: string;
  /** The declaration's local name, e.g. `main` in `resource "aws_db_instance" "main"`. */
  readonly name: string;
  /** Names the resource is known by at run time (a `name` attribute), for matching source. */
  readonly literals?: readonly string[];
  /** Where the declaration starts. */
  readonly position: SourcePosition;
  /**
   * The module call path that declares the resource, e.g. `module.db` or
   * `module.app.module.db`; absent in a root module (a directory no module
   * call in the project reaches). When several call paths reach the file's
   * directory, the shortest, then the alphabetically first.
   */
  readonly module?: string;
  readonly provider?: ResourceProvider;
  /** `<type>.<name>` of the resources in the same module that this one references; sorted, distinct. */
  readonly references?: readonly string[];
  /** Absent when the resource writes none of them. As written, unless `instance` resolves them. */
  readonly attributes?: ResourceAttributes;
  /** The module instance whose values `attributes` carry; absent when nothing resolved. */
  readonly instance?: ResourceInstance;
}

// ── Per-file facts ──────────────────────────────────────────────────────────

/** Everything a pack reports about one file. A kind the pack does not produce is absent. */
export interface FileFacts {
  /** Project-relative, forward-slash path. */
  readonly path: string;
  readonly imports?: FileReferences;
  /** In document order. */
  readonly symbols?: readonly SymbolFact[];
  readonly calls?: readonly CallFact[];
  readonly routes?: readonly RouteFact[];
  readonly components?: readonly ComponentFact[];
  readonly outboundCalls?: readonly OutboundCallFact[];
  readonly resources?: readonly ResourceFact[];
  readonly entryPoints?: readonly EntryPointFact[];
  /** In document order. */
  readonly configReads?: readonly ConfigReadFact[];
  /** In document order. */
  readonly flagChecks?: readonly FlagCheckFact[];
  /** Absent when no syntax rule matched: the file uses nothing a rule dates. */
  readonly versionFloor?: VersionFloorFact;
  /** In document order. */
  readonly legacyConstructs?: readonly LegacyConstructFact[];
  /** In document order. */
  readonly dynamicCode?: readonly DynamicCodeFact[];
  /** Absent when the file opens no namespace and declares no named type. */
  readonly declarations?: DeclarationsFact;
  /** In document order; test files only. */
  readonly testBehaviors?: readonly TestBehaviorFact[];
}

/** Fact kinds a pack produces today. */
export const PRODUCED_FACT_KINDS = [
  "imports",
  "symbols",
  "calls",
  "resources",
  "routes",
  "outboundCalls",
  "entryPoints",
  "configReads",
  "flagChecks",
  "versionFloor",
  "legacyConstructs",
  "dynamicCode",
  "declarations",
  "testBehaviors",
] as const;

/** Fact kinds typed in this contract that no pack produces yet. */
export const DECLARED_FACT_KINDS = ["components"] as const;

export type ProducedFactKind = (typeof PRODUCED_FACT_KINDS)[number];
export type DeclaredFactKind = (typeof DECLARED_FACT_KINDS)[number];
/** A field of {@link FileFacts} other than `path`. */
export type FactKind = ProducedFactKind | DeclaredFactKind;

/** Every fact kind, produced first. */
export const FACT_KINDS: readonly FactKind[] = [...PRODUCED_FACT_KINDS, ...DECLARED_FACT_KINDS];

/** True when `value` names a fact kind. */
export function isFactKind(value: string): value is FactKind {
  return (FACT_KINDS as readonly string[]).includes(value);
}

/** What a pack says about its output: the fact kinds it fills. */
export interface FactProducer {
  readonly produces: readonly FactKind[];
}
