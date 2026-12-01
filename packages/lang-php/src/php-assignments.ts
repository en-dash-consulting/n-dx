/**
 * Assignments to plain variables and the scopes they live in, read from the
 * `imports` and `guards` captures (`queries/php/`): what a variable in an
 * include's path held, for autoloader patterns (`php-autoloaders.ts`) and
 * host-based includes (`php-include-notices.ts`), and what a variable passed
 * to an outbound call (`php-outbound.ts`) or a database call (`php-sql.ts`)
 * held.
 *
 * @module lang-php/php-assignments
 */

import type { SourcePosition } from "@n-dx/lang-kit";
import type { Capture, PackSourceFile } from "@n-dx/lang-runtime";
import { EVALUATED_CALLS, owned } from "./php-includes.js";

/**
 * The calls whose assignment keeps its right-hand side (`$x = f(…)`), lower
 * case, as `queries/php/imports.scm`'s function-name predicate lists them:
 * those `evaluatePath` computes, and `getenv`, which `php-outbound.ts` names
 * as an environment target. An assignment from any other call (an
 * `array_merge` of a 5000-line array) keeps only its variable, so its text is
 * never copied; the variable's value is then unknown. The exception is a
 * plain `=` from a call whose text reads the request's host name
 * (`preg_replace('/^www\./', '', $_SERVER['HTTP_HOST'])`), kept for
 * `php-include-notices.ts`; nothing evaluates it. A `.=` from any other call
 * still appends: it gets {@link UNKNOWN_CALL} as its value. An `=` or `.=`
 * from any other call also keeps the names of the variables it passes the
 * call ({@link Assignment.takes}), never their text, so a host name passed on
 * (`sprintf('sites/%s.php', $host)`) stays host-based.
 */
export const ASSIGNED_CALLS: ReadonlySet<string> = new Set([...EVALUATED_CALLS, "getenv"]);

/**
 * The value of a `.=` from a call not in {@link ASSIGNED_CALLS}
 * (`$url .= http_build_query($params)`), whose text the query never copies:
 * a call `evaluatePath` refuses, so the variable's value becomes unknown and
 * `php-sql.ts` reads a placeholder, while what was assigned before it still
 * counts (an outbound target's literal prefix, SQL text, a host name).
 */
export const UNKNOWN_CALL = "f()";

export const before = (a: SourcePosition, b: SourcePosition): boolean => a.line < b.line || (a.line === b.line && a.column < b.column);

export const inside = (span: Capture, at: SourcePosition): boolean => !before(at, span.start) && before(at, span.end);

/** A variable's name without its `$`. */
export const variableName = (text: string): string => text.replace(/^\$/, "");

export interface Assignment {
  readonly name: string;
  /** A compound operator (`.=`); undefined for `=`. */
  readonly operator?: string;
  /**
   * The right-hand side as written; {@link UNKNOWN_CALL} for a `.=` from a
   * call not in {@link ASSIGNED_CALLS}; undefined when it cannot build a path
   * (an array, a closure, `new`, an `=` from a call not in
   * {@link ASSIGNED_CALLS} that reads no host name).
   */
  readonly value?: string;
  /**
   * For an `=` or `.=` from a call not in {@link ASSIGNED_CALLS}, the
   * variables passed to it as arguments, or as arguments of a call passed to
   * it (`sprintf('%s.php', $host)` takes `host`), without `$`; read only for
   * whether they hold the request's host name (`php-include-notices.ts`).
   */
  readonly takes?: readonly string[];
  readonly start: SourcePosition;
}

/** A file's assignments to plain variables, in document order. */
export function readAssignments(file: PackSourceFile): Assignment[] {
  const imports = file.captures.imports ?? [];
  const names = owned(imports, "include.assign", "include.assigned");
  const values = owned(imports, "include.assign", "include.assign_value");
  const operators = owned(imports, "include.assign", "include.assign_operator");
  const key = (at: SourcePosition): string => `${at.line}:${at.column}`;
  // The variables a call not in ASSIGNED_CALLS is passed, keyed by where its assignment starts (where its variable does):
  // each argument follows its own assignment's variable, the nearest one before it in document order.
  const takes = new Map<string, string[]>();
  let taker: string | undefined;
  for (const c of imports) {
    if (c.name === "include.call_assigned") {
      taker = key(c.start);
      if (!takes.has(taker)) takes.set(taker, []);
    } else if (c.name === "include.call_argument" && taker !== undefined) {
      const list = takes.get(taker)!;
      const name = variableName(c.text);
      if (!list.includes(name)) list.push(name);
    }
  }
  const withTakes = (assignment: Assignment): Assignment => {
    const taken = takes.get(key(assignment.start));
    return taken === undefined ? assignment : { ...assignment, takes: taken };
  };
  const assignments: Assignment[] = [];
  const valued = new Set<string>();
  for (const [assign, name] of names) {
    const value = values.get(assign);
    if (value === undefined) continue;
    const operator = operators.get(assign)?.text;
    valued.add(key(assign.start));
    assignments.push(withTakes({ name: variableName(name.text), value: value.text, start: assign.start, ...(operator !== undefined && { operator }) }));
  }
  // A `.=` from a call the pack does not evaluate (its variable alone, which starts where the assignment does) appends an unknown part.
  for (const target of imports) {
    if (target.name !== "include.appended_call") continue;
    valued.add(key(target.start));
    assignments.push(withTakes({ name: variableName(target.text), operator: ".=", value: UNKNOWN_CALL, start: target.start }));
  }
  // Any other assignment (its variable alone, which starts where the assignment does) leaves the value unknown.
  for (const target of imports) {
    if (target.name === "include.reassigned" && !valued.has(key(target.start))) {
      assignments.push(withTakes({ name: variableName(target.text), start: target.start }));
    }
  }
  return assignments.sort((a, b) => (before(a.start, b.start) ? -1 : before(b.start, a.start) ? 1 : 0));
}

/**
 * The variable scope at `at`: the innermost function, method, closure or
 * arrow function body holding it, undefined for the file's own scope.
 */
export function scopeAt(file: PackSourceFile, at: SourcePosition): Capture | undefined {
  let found: Capture | undefined;
  for (const body of file.captures.guards ?? []) {
    if (body.name === "guard.function" && inside(body, at) && (found === undefined || before(found.start, body.start))) found = body;
  }
  return found;
}

/**
 * Where a scope takes a variable from outside it, read from the `imports`
 * captures: `global $x;` (from the file's scope, when the function runs),
 * a closure's `use ($x)` and an arrow function's implicit capture of every
 * variable that is not one of its parameters (from the enclosing scope, where
 * the closure is created).
 */
export interface ScopeLinks {
  /** Each `global $x;` statement's variables, in document order. */
  readonly globals: ReadonlyArray<{ readonly name: string; readonly start: SourcePosition }>;
  /** A closure's body, and where its `use` list is written with the names it takes. */
  readonly closures: ReadonlyMap<Capture, { readonly at: SourcePosition; readonly names: ReadonlySet<string> }>;
  /** An arrow function's body, and where its parameters are written with their names. */
  readonly arrows: ReadonlyMap<Capture, { readonly at: SourcePosition; readonly parameters: ReadonlySet<string> }>;
}

/** The variable names an expression writes, without `$`. */
const namesIn = (text: string): Set<string> => new Set([...text.matchAll(/\$([A-Za-z_\x80-\uffff][\w\x80-\uffff]*)/g)].map((m) => m[1]!));

export function readScopeLinks(file: PackSourceFile): ScopeLinks {
  const imports = file.captures.imports ?? [];
  const bodies = (file.captures.guards ?? [])
    .filter((c) => c.name === "guard.function")
    .sort((a, b) => (before(a.start, b.start) ? -1 : before(b.start, a.start) ? 1 : 0));
  /** The body written right after `at` (a `use` list or parameters; only a return type lies between). */
  const bodyAfter = (at: SourcePosition): Capture | undefined => {
    let low = 0;
    let high = bodies.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (before(bodies[mid]!.start, at)) low = mid + 1;
      else high = mid;
    }
    return bodies[low];
  };
  const globals: Array<{ name: string; start: SourcePosition }> = [];
  const closures = new Map<Capture, { at: SourcePosition; names: Set<string> }>();
  const arrows = new Map<Capture, { at: SourcePosition; parameters: Set<string> }>();
  for (const c of imports) {
    if (c.name === "include.global") globals.push({ name: variableName(c.text), start: c.start });
    else if (c.name === "include.closure_use" || c.name === "include.arrow_parameters") {
      const body = bodyAfter(c.end);
      if (body === undefined) continue;
      if (c.name === "include.closure_use") closures.set(body, { at: c.start, names: namesIn(c.text) });
      else arrows.set(body, { at: c.start, parameters: namesIn(c.text) });
    }
  }
  return { globals, closures, arrows };
}
