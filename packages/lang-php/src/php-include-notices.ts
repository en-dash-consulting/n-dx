/**
 * Dynamic includes: an include whose path is not computable
 * (`php-includes.ts`) gives no edge, so the pack counts it in a project
 * notice with its location, never guessing a target. One whose path reads
 * the request's host name (`$_SERVER['HTTP_HOST']` or
 * `$_SERVER['SERVER_NAME']`, the usual way a multi-tenant legacy site picks
 * its tenant's configuration) is counted under its own code instead, whether
 * it reads it in the path or through a variable (`$host = $_SERVER['HTTP_HOST'];
 * include "config/$host.php";`).
 *
 * @module lang-php/php-include-notices
 */

import type { SourcePosition } from "@n-dx/lang-kit";
import { innermostEach, type Capture, type PackSourceFile } from "@n-dx/lang-runtime";
import { before, inside, readAssignments, readScopeLinks, scopeAt, type Assignment } from "./php-assignments.js";
import { MAX_INCLUDE_CANDIDATES, type PhpIncludeCandidates } from "./php-includes.js";

/** The notice code of includes whose path is not computable. */
export const PHP_DYNAMIC_INCLUDE = "php-dynamic-include";
/** The notice code of includes whose path reads the request's host name. */
export const PHP_HOST_INCLUDE = "php-host-include";

/** One include whose path is not computable. */
export interface DynamicInclude {
  readonly path: string;
  readonly position: SourcePosition;
  /** The path expression as written. */
  readonly specifier: string;
  readonly candidates?: PhpIncludeCandidates;
  /** Whether the path reads the request's host name (`hostReader`). */
  readonly host: boolean;
}

/** `$_SERVER['HTTP_HOST']`, `$_SERVER["SERVER_NAME"]`, or `$_SERVER[HTTP_HOST]` inside a double-quoted string. */
const HOST = /\$_SERVER\s*\[\s*(['"]?)(HTTP_HOST|SERVER_NAME)\1\s*\]/;

/** The variables an expression reads, without `$`: `$name`, `{$name}`, `${name}`. */
const VARIABLE = /\$\{?([A-Za-z_]\w*)/g;

/**
 * Whether an include of `file`, its path expression `specifier` at `at`,
 * reads the request's host name: in the path itself, or through a variable
 * whose last assignment before the include, in the include's scope (the
 * function, method or closure body holding it, or the file), reads it —
 * directly, through a call (`strtolower($_SERVER['SERVER_NAME'])`) or through
 * another such variable, written in the value or passed to a call whose text
 * the pack does not keep (`$conf = sprintf('sites/%s.php', $host);`,
 * `Assignment.takes`). `.=` keeps what the variable held, and so does an
 * assignment in a conditional region (`guards.scm`) the include is not in,
 * which may not have run: `if (…) { $host = $_SERVER['HTTP_HOST']; } else
 * { $host = 'localhost'; }` reads the host in either order.
 *
 * A variable can come from outside its scope: `global $host;` takes the
 * file's `$host` as it stands at the end of the file (PHP binds it when the
 * function runs, which is unknown here, so the file's last assignment is the
 * approximation), a closure's `use ($host)` and an arrow function (which
 * captures every variable that is not its parameter) take the enclosing
 * scope's `$host` where the closure is written. Otherwise another variable
 * named alike in another scope, or a host read elsewhere in the file, does
 * not count.
 */
export function hostReader(file: PackSourceFile): (specifier: string, at: SourcePosition) => boolean {
  const links = readScopeLinks(file);
  const assigned: Array<Assignment & { readonly global?: true }> = [
    ...readAssignments(file),
    ...links.globals.map((g) => ({ ...g, global: true as const })),
  ].sort((a, b) => (before(a.start, b.start) ? -1 : before(b.start, a.start) ? 1 : 0));
  const conditional = (file.captures.guards ?? []).filter((c) => c.name === "guard.conditional");
  // Each assignment's innermost conditional region, paired in one sweep.
  const regions = innermostEach(
    conditional,
    assigned.map((a): Capture => ({ name: "", nodeType: "", text: "", start: a.start, end: a.start })),
  );
  const assignments = assigned.map((a, i) => ({ ...a, scope: scopeAt(file, a.start), region: regions[i] }));
  /** After every position in the file: where `global` reads the file's variables. */
  const END: SourcePosition = { line: Number.MAX_SAFE_INTEGER, column: 0 };
  /** What a variable holds as its scope starts: taken by a closure's `use` or an arrow function from the enclosing scope. */
  const taken = (name: string, scope: Capture | undefined): boolean => {
    if (scope === undefined) return false;
    const closure = links.closures.get(scope);
    const arrow = links.arrows.get(scope);
    const from = closure?.names.has(name) ? closure.at : arrow !== undefined && !arrow.parameters.has(name) ? arrow.at : undefined;
    return from !== undefined && variable(name, from, scopeAt(file, from));
  };
  /** Keyed by name and position, which fix the scope: a variable reassigned from itself is read once per assignment. */
  const memo = new Map<string, boolean>();
  const variable = (name: string, at: SourcePosition, scope: Capture | undefined): boolean => {
    const key = `${name}@${at.line}:${at.column}`;
    const known = memo.get(key);
    if (known !== undefined) return known;
    let host = taken(name, scope);
    for (const a of assignments) {
      if (!before(a.start, at)) break;
      if (a.name !== name || a.scope !== scope) continue;
      // `global` in the file's own scope changes nothing.
      if (a.global && scope === undefined) continue;
      const value = a.global
        ? variable(name, END, undefined)
        : (a.value !== undefined && reads(a.value, a.start, scope)) || (a.takes ?? []).some((n) => variable(n, a.start, scope));
      // A region holding the assignment but not `at` may have been skipped: what the variable held may survive.
      const maybeSkipped = a.region !== undefined && !inside(a.region, at);
      host = a.operator === undefined && !maybeSkipped ? value : host || value;
    }
    memo.set(key, host);
    return host;
  };
  const reads = (text: string, at: SourcePosition, scope: Capture | undefined): boolean =>
    HOST.test(text) || [...text.matchAll(VARIABLE)].some((m) => variable(m[1]!, at, scope));
  return (specifier, at) => reads(specifier, at, scopeAt(file, at));
}

/** How many locations a notice names before the rest are counted. */
const NOTICE_LOCATIONS = 5;

/** The first locations of `found` as `file:line`, the rest counted: `a.php:3, b.php:9, and 4 more`. */
export function noticeLocations(found: readonly { readonly path: string; readonly position: SourcePosition }[]): string {
  const where = found.slice(0, NOTICE_LOCATIONS).map((d) => `${d.path}:${d.position.line}`);
  const more = found.length > NOTICE_LOCATIONS ? `, and ${found.length - NOTICE_LOCATIONS} more` : "";
  return `${where.join(", ")}${more}`;
}

/** `subject` says what one include, or several, do: "include builds its path", "includes build their path". */
function notice(code: string, found: readonly DynamicInclude[], subject: (one: boolean) => string): string | undefined {
  if (found.length === 0) return undefined;
  const one = found.length === 1;
  const listed = found.filter((d) => d.candidates !== undefined);
  const cut = listed.filter((d) => d.candidates!.total > d.candidates!.files.length).length;
  const cutNote = cut === 0 ? "" : ` (${cut} cut at ${MAX_INCLUDE_CANDIDATES} files)`;
  const candidates = listed.length === 0 ? "" : `; ${listed.length} with candidate files, never edges${cutNote}`;
  return `[${code}] ${found.length} ${subject(one)} and give${one ? "s" : ""} no edge: ${noticeLocations(found)}${candidates}.`;
}

/** The notices for a project's dynamic includes, host-based ones apart; empty when there are none. */
export function dynamicIncludeNotices(found: readonly DynamicInclude[]): string[] {
  const host = found.filter((d) => d.host);
  const other = found.filter((d) => !d.host);
  return [
    notice(PHP_DYNAMIC_INCLUDE, other, (one) => (one ? "include builds its path at run time" : "includes build their path at run time")),
    notice(PHP_HOST_INCLUDE, host, (one) => (one ? "include chooses its file by the request's host name" : "includes choose their file by the request's host name")),
  ].filter((n): n is string => n !== undefined);
}
