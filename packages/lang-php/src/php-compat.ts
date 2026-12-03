/**
 * The observed-syntax version floor over the PHP pack: per file, the oldest
 * PHP version whose syntax covers every construct the file uses, as
 * lang-kit's `VersionFloorFact`.
 *
 * A framework pack (lang-runtime's `FrameworkPack`): its query
 * (`queries/php-compat/compat.scm`) runs in the PHP parse only when the
 * version floor is wanted. Each rule in {@link SYNTAX_RULES} dates one
 * construct by the php.net page that introduces it (its `source`): the
 * migration guide from 5.6 on, the PHP 5 changelog for 5.3 to 5.5
 * (`php-version-sources.ts`); no version comes from anywhere else. A file's floor is the
 * highest version of any rule it matches, with the first use of the construct
 * that set it (the earliest rule hit at that version). A file matching no rule
 * gets no floor: it uses nothing a rule dates.
 *
 * Most rules are one capture named `@compat.<rule>`. Read here:
 *
 * - type keywords (`@compat.primitive-type`, a keyword type or a named
 *   type's name, since the grammar takes `INT` or `String` for a class name)
 *   by name, in any case, as PHP reads them: `int`, `float`, `string`, `bool`
 *   are scalar type declarations (7.0), `void` and `iterable` 7.1, `object`
 *   7.2, `mixed` 8.0; any other name (`array`, `callable`, `null`, a class)
 *   dates nothing here. Nor does a keyword the file's application
 *   ({@link phpApplications}) declares as a class, interface or trait (a
 *   PHP 5 `class String`): before PHP reserved the name, the hint named that
 *   class, and from that version on the declaration is an error, so the hint
 *   is no lower bound. Each such declaration is a
 *   `[php-reserved-class-name]` notice naming its file and line.
 * - `$this` in a closure: a `$this` whose innermost enclosing body is a
 *   closure's, not a function's or a method's.
 * - flexible heredoc: a heredoc or nowdoc closing marker that is indented.
 * - attributes: an attribute group that spans lines, or one followed on its
 *   line by code. A group alone on its line (after it only whitespace, a
 *   comment or another group) is a `#` line comment to PHP before 8.0, so the
 *   file still runs there (Drupal 7's `#[\ReturnTypeWillChange]`); it, and
 *   whatever it holds, dates nothing.
 *
 * Parse recovery: where the grammar cannot parse the source (a PHP 5
 * curly-brace offset `$s{0}`), tree-sitter's error recovery builds nodes the
 * source does not hold, such as `catch (Exception $e)` read as a call with a
 * named argument. A capture inside an ERROR node, or the node recovery built
 * beside or around an ERROR or MISSING node, dates nothing; a hit elsewhere in
 * the same file still does.
 *
 * Syntax only: what a file calls (functions, classes, extensions) and how
 * PHP is configured play no part, so a file may need a newer PHP than its
 * floor. A construct PHP never parsed before its version can still sit in a
 * file a later version reads, so the floor is a lower bound, never a claim
 * the file runs there.
 *
 * @module lang-php/php-compat
 */

import { join } from "node:path";
import { compareLanguageVersions, type FactKind, type FileFacts, type SourcePosition, type VersionFloorFact } from "@n-dx/lang-kit";
import { innermostEach, type Capture, type FrameworkFacts, type FrameworkPack, type PackSourceFile, type RuleProvenance } from "@n-dx/lang-runtime";
import { PHP_PACKAGE } from "./package-paths.js";
import { dirOf, isWithin, phpDocroots } from "./php-docroots.js";
import { phpVersionSource, phpVersionSourceName } from "./php-version-sources.js";

/** One construct and the PHP version that introduced it. */
export interface PhpSyntaxRule {
  /** `major.minor`. */
  readonly version: string;
  /** The construct in words. */
  readonly construct: string;
  /** The php.net page listing it among that version's new features: the migration guide, or the PHP 5 changelog for 5.3 to 5.5. */
  readonly source: string;
}

const rule = (version: string, construct: string): PhpSyntaxRule => ({ version, construct, source: phpVersionSource(version, "new-features") });

/** Every rule, by id, oldest version first. */
export const SYNTAX_RULES = {
  // PHP 5.3
  namespaces: rule("5.3", "namespace"),
  closures: rule("5.3", "closure"),
  "dir-constant": rule("5.3", "__DIR__"),
  "late-static-binding": rule("5.3", "static:: or new static"),
  goto: rule("5.3", "goto"),
  nowdoc: rule("5.3", "nowdoc"),
  "short-ternary": rule("5.3", "?: operator"),
  // PHP 5.4
  traits: rule("5.4", "trait"),
  "short-array": rule("5.4", "short array syntax []"),
  "this-in-closures": rule("5.4", "$this in a closure"),
  "short-echo-tag": rule("5.4", "<?= tag"),
  "instantiation-access": rule("5.4", "member access on instantiation (new X)->m()"),
  // PHP 5.5
  generators: rule("5.5", "generator (yield)"),
  finally: rule("5.5", "finally"),
  "class-name-resolution": rule("5.5", "::class"),
  "foreach-list": rule("5.5", "list() in foreach"),
  // PHP 5.6
  variadics: rule("5.6", "variadic parameter ..."),
  "argument-unpacking": rule("5.6", "argument unpacking ..."),
  exponentiation: rule("5.6", "** operator"),
  "use-function-const": rule("5.6", "use function or use const"),
  "constant-expressions": rule("5.6", "constant expression"),
  // PHP 7.0
  "scalar-type-declarations": rule("7.0", "scalar type declaration"),
  "return-types": rule("7.0", "return type declaration"),
  "null-coalescing": rule("7.0", "?? operator"),
  spaceship: rule("7.0", "<=> operator"),
  "anonymous-classes": rule("7.0", "anonymous class"),
  "group-use": rule("7.0", "group use declaration"),
  // PHP 7.1
  "nullable-types": rule("7.1", "nullable type"),
  "void-type": rule("7.1", "void return type"),
  "iterable-type": rule("7.1", "iterable type"),
  "short-list": rule("7.1", "[a, b] destructuring"),
  "class-constant-visibility": rule("7.1", "class constant visibility"),
  "multi-catch": rule("7.1", "multi-catch"),
  // PHP 7.2
  "object-type": rule("7.2", "object type"),
  // PHP 7.3
  "trailing-comma-in-calls": rule("7.3", "trailing comma in a call"),
  "flexible-heredoc": rule("7.3", "indented heredoc or nowdoc closing marker"),
  // PHP 7.4
  "typed-properties": rule("7.4", "typed property"),
  "arrow-functions": rule("7.4", "arrow function"),
  "null-coalescing-assignment": rule("7.4", "??= operator"),
  "array-spread": rule("7.4", "spread in an array"),
  // PHP 8.0
  match: rule("8.0", "match"),
  attributes: rule("8.0", "attribute"),
  "named-arguments": rule("8.0", "named argument"),
  nullsafe: rule("8.0", "?-> operator"),
  "union-types": rule("8.0", "union type"),
  "constructor-promotion": rule("8.0", "constructor property promotion"),
  "mixed-type": rule("8.0", "mixed type"),
  "static-return-type": rule("8.0", "static return type"),
  // PHP 8.1
  enums: rule("8.1", "enum"),
  "readonly-properties": rule("8.1", "readonly property"),
  "never-type": rule("8.1", "never return type"),
  "first-class-callables": rule("8.1", "first-class callable f(...)"),
  "new-in-initializers": rule("8.1", "new in an initializer"),
  "intersection-types": rule("8.1", "intersection type"),
  // PHP 8.2
  "readonly-classes": rule("8.2", "readonly class"),
  "dnf-types": rule("8.2", "DNF type"),
  // PHP 8.3
  "typed-class-constants": rule("8.3", "typed class constant"),
} as const satisfies Record<string, PhpSyntaxRule>;

export type PhpSyntaxRuleId = keyof typeof SYNTAX_RULES;

const COMPAT_QUERY = "compat";
const PREFIX = "compat.";

/** Type keywords, lower-cased, and the rule each sets. */
const TYPE_KEYWORDS: ReadonlyMap<string, PhpSyntaxRuleId> = new Map([
  ["int", "scalar-type-declarations"],
  ["float", "scalar-type-declarations"],
  ["string", "scalar-type-declarations"],
  ["bool", "scalar-type-declarations"],
  ["void", "void-type"],
  ["iterable", "iterable-type"],
  ["object", "object-type"],
  ["mixed", "mixed-type"],
]);

const isRule = (id: string): id is PhpSyntaxRuleId => Object.hasOwn(SYNTAX_RULES, id);

/** An ERROR holding a whole declaration the grammar refuses: `class String`, `abstract class Object`, `interface Int`. */
const RESERVED_DECLARATION = /^(?:(?:abstract|final|readonly)\s+){0,3}(?:class|interface|trait)\s+([A-Za-z_]\w*)/i;
/** An ERROR in a declaration the grammar recovered, its first word the name: `Object extends`. */
const LEADING_NAME = /^[A-Za-z_]\w*/;

/** A class, interface or trait declared under a type keyword: its file, the line it starts on, and its name as written. */
export interface ReservedNameDeclaration {
  readonly path: string;
  readonly line: number;
  readonly written: string;
  /** The name lower-cased: a type keyword. */
  readonly keyword: string;
}

/**
 * Each class, interface or trait `files` declare under a type keyword
 * (`class String`, CakePHP 1.x's `class Object`), in any namespace, once per
 * file, line and name. The grammar reserves these names, so such a
 * declaration is read from the ERROR it parses as (`@compat.error`,
 * `@compat.reserved-name`).
 */
export function reservedNameDeclarations(files: readonly PackSourceFile[]): ReservedNameDeclaration[] {
  const found = new Map<string, ReservedNameDeclaration>();
  for (const file of files) {
    for (const c of file.captures[COMPAT_QUERY] ?? []) {
      const written =
        c.name === `${PREFIX}error` ? RESERVED_DECLARATION.exec(c.text)?.[1] : c.name === `${PREFIX}reserved-name` ? LEADING_NAME.exec(c.text)?.[0] : undefined;
      const keyword = written?.toLowerCase();
      if (written === undefined || keyword === undefined || !TYPE_KEYWORDS.has(keyword)) continue;
      const key = `${file.path}\0${c.start.line}\0${keyword}`;
      if (!found.has(key)) found.set(key, { path: file.path, line: c.start.line, written, keyword });
    }
  }
  return [...found.values()];
}

/**
 * The type keywords, lower-cased, that `files` declare as a class, interface
 * or trait ({@link reservedNameDeclarations}). Before PHP reserved the name,
 * a type hint so named meant that class, so it dates nothing
 * ({@link syntaxHits}).
 */
export function declaredTypeKeywords(files: readonly PackSourceFile[]): Set<string> {
  return new Set(reservedNameDeclarations(files).map((d) => d.keyword));
}

/**
 * The application a file belongs to, as a directory: the parent of the
 * deepest docroot ({@link phpDocroots}) above it (`apps/shop` for
 * `apps/shop/public/`), else the repository root (`""`). A declaration under
 * a type keyword exempts the hints of its own application only, so a PHP 5
 * library in one directory leaves a separate application's floor alone.
 */
export function phpApplications(paths: readonly string[]): (path: string) => string {
  const roots = [...new Set(phpDocroots(paths).map(dirOf))].sort((a, b) => b.length - a.length);
  return (path) => roots.find((root) => root !== "" && isWithin(path, root)) ?? "";
}

/**
 * The `[php-reserved-class-name]` notice for one declaration: from the
 * version that reserved its name the file is a fatal error, and a hint so
 * named in its application dates nothing.
 */
function reservedNameNotice(d: ReservedNameDeclaration, application: string): string {
  const { version } = SYNTAX_RULES[TYPE_KEYWORDS.get(d.keyword)!];
  const where = application === "" ? "in the repository's root application" : `under ${application}/`;
  return `PHP: [php-reserved-class-name] ${d.path}:${d.line} declares ${d.written}, a name PHP ${version} reserves, so the file cannot run on PHP ${version} or later; a type hint naming ${d.written} ${where} means that class and dates nothing.`;
}

const NONE_DECLARED: ReadonlySet<string> = new Set();

const before = (a: SourcePosition, b: SourcePosition): number => a.line - b.line || a.column - b.column;

const within = (inner: Capture, outer: Capture): boolean => before(outer.start, inner.start) <= 0 && before(inner.end, outer.end) <= 0;

const nodeKey = (c: Capture): string => `${c.nodeType}@${c.start.line}:${c.start.column}-${c.end.line}:${c.end.column}`;

/**
 * The captures parse recovery did not make: none inside an ERROR node, and
 * none that is the node recovery built beside or around an ERROR or MISSING
 * node (`@compat.recovered`).
 */
function parsedCaptures(captures: readonly Capture[]): Capture[] {
  const errors = captures.filter((c) => c.name === `${PREFIX}error`);
  if (errors.length === 0) return captures.filter((c) => c.name !== `${PREFIX}recovered`);
  const recovered = new Set(captures.filter((c) => c.name === `${PREFIX}recovered`).map(nodeKey));
  return captures.filter(
    (c) => c.name !== `${PREFIX}error` && c.name !== `${PREFIX}recovered` && !recovered.has(nodeKey(c)) && !errors.some((e) => within(c, e)),
  );
}

/**
 * Attribute groups split into those that date the file and those PHP before
 * 8.0 reads as a `#` line comment: a group on one line with nothing after it
 * on that line but whitespace, a comment or another such group.
 */
function attributeGroups(captures: readonly Capture[]): { readonly dating: Capture[]; readonly comments: Capture[] } {
  const code = captures.filter((c) => c.name === `${PREFIX}attribute-next` && c.nodeType !== "comment");
  const dating: Capture[] = [];
  const comments: Capture[] = [];
  for (const group of captures) {
    if (group.name !== `${PREFIX}attribute-group`) continue;
    const followed = code.some((c) => c.start.line === group.end.line && before(group.end, c.start) <= 0);
    (group.start.line !== group.end.line || followed ? dating : comments).push(group);
  }
  return { dating, comments };
}

/**
 * Every rule a file's captures match, each at the capture's start. A type
 * keyword in `declared` ({@link declaredTypeKeywords}) names the
 * repository's class and dates nothing.
 */
export function syntaxHits(
  file: PackSourceFile,
  declared: ReadonlySet<string> = NONE_DECLARED,
): { readonly rule: PhpSyntaxRuleId; readonly position: SourcePosition }[] {
  const parsed = parsedCaptures(file.captures[COMPAT_QUERY] ?? []);
  const { dating, comments } = attributeGroups(parsed);
  const hits: { rule: PhpSyntaxRuleId; position: SourcePosition }[] = dating.map((group) => ({ rule: "attributes", position: group.start }));
  const thisReads: Capture[] = [];
  const bodies: Capture[] = [];
  for (const capture of parsed) {
    // What an attribute read as a comment holds dates nothing either.
    if (comments.some((group) => within(capture, group))) continue;
    const name = capture.name.slice(PREFIX.length);
    if (isRule(name)) hits.push({ rule: name, position: capture.start });
    else if (name === "primitive-type") {
      const type = capture.text.toLowerCase();
      const id = declared.has(type) ? undefined : TYPE_KEYWORDS.get(type);
      if (id !== undefined) hits.push({ rule: id, position: capture.start });
    } else if (name === "heredoc-end") {
      if (capture.start.column > 0) hits.push({ rule: "flexible-heredoc", position: capture.start });
    } else if (name === "this") thisReads.push(capture);
    else if (name === "closure-body" || name === "function-body") bodies.push(capture);
  }
  innermostEach(bodies, thisReads).forEach((body, i) => {
    if (body?.name === `${PREFIX}closure-body`) hits.push({ rule: "this-in-closures", position: thisReads[i]!.start });
  });
  return hits;
}

/** A file's version floor, or undefined when it matches no rule; `declared` as for {@link syntaxHits}. */
export function versionFloor(file: PackSourceFile, declared: ReadonlySet<string> = NONE_DECLARED): VersionFloorFact | undefined {
  let best: { rule: PhpSyntaxRuleId; position: SourcePosition } | undefined;
  for (const hit of syntaxHits(file, declared)) {
    const order = best === undefined ? 1 : compareLanguageVersions(SYNTAX_RULES[hit.rule].version, SYNTAX_RULES[best.rule].version);
    if (order > 0 || (order === 0 && before(hit.position, best!.position) < 0)) best = hit;
  }
  if (best === undefined) return undefined;
  const { version, construct, source } = SYNTAX_RULES[best.rule];
  return { version, rule: best.rule, construct, source, position: best.position };
}

const GRAMMAR = "tree-sitter-php@0.25.1";

/** Each rule's provenance is its php.net page; the query was checked against the grammar's node types. */
const PROVENANCE: Readonly<Record<string, RuleProvenance>> = {
  [COMPAT_QUERY]: {
    verifiedAgainst: [GRAMMAR],
    verifiedOn: "2026-11-16",
    source: "https://github.com/tree-sitter/tree-sitter-php/blob/v0.25.1/php/src/node-types.json",
  },
  ...Object.fromEntries(
    Object.entries(SYNTAX_RULES).map(([id, r]) => [id, { verifiedAgainst: [GRAMMAR, phpVersionSourceName(r.version)], verifiedOn: "2026-11-16", source: r.source }]),
  ),
};

export const phpCompat: FrameworkPack = {
  id: "php-compat",
  produces: ["versionFloor"],
  // A getter, so the path is computed on first use rather than at import.
  get queries() {
    return [{ name: COMPAT_QUERY, path: join(PHP_PACKAGE.queryDir("php-compat"), `${COMPAT_QUERY}.scm`) }];
  },
  provenance: PROVENANCE,
  read(files: readonly PackSourceFile[], kinds: readonly FactKind[]): FrameworkFacts {
    const facts = new Map<string, Omit<FileFacts, "path">>();
    if (!kinds.includes("versionFloor")) return { facts, notices: [] };
    const applicationOf = phpApplications(files.map((f) => f.path));
    const declarations = reservedNameDeclarations(files);
    const declared = new Map<string, Set<string>>();
    for (const d of declarations) {
      const application = applicationOf(d.path);
      declared.set(application, (declared.get(application) ?? new Set()).add(d.keyword));
    }
    for (const file of files) {
      const floor = versionFloor(file, declared.get(applicationOf(file.path)) ?? NONE_DECLARED);
      if (floor !== undefined) facts.set(file.path, { versionFloor: floor });
    }
    return { facts, notices: declarations.map((d) => reservedNameNotice(d, applicationOf(d.path))) };
  },
};
