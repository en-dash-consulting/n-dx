/**
 * The calls an assignment keeps its right-hand side for: `imports.scm`'s
 * function-name predicate, `ASSIGNED_CALLS` and the calls `evaluatePath`
 * computes must agree, or a call the evaluator learns is never captured (or
 * a large value nobody reads is copied again).
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ASSIGNED_CALLS } from "../../src/php-assignments.js";
import { EVALUATED_CALLS, evaluatePath } from "../../src/php-includes.js";

const query = readFileSync(join(import.meta.dirname, "..", "..", "queries", "php", "imports.scm"), "utf8");

/** Every `#match?` regex the query gives `@_assign_call`, as tree-sitter compiles them. */
const predicates = [...query.matchAll(/\(#match\? @_assign_call "((?:[^"\\]|\\.)*)"\)/g)].map(
  (m) => JSON.parse(`"${m[1]}"`) as string,
);

/** The function names a predicate's alternatives spell, lower case: `[dD][iI]…` is `di…`. */
function namesOf(source: string): string[] {
  const body = /^\^\\\\\?\((.*)\)\$$/.exec(source);
  if (!body) throw new Error(`unexpected predicate ${source}`);
  return body[1]!.split("|").map((alternative) => alternative.replace(/\[([a-z])([A-Z])\]/g, (_, lower: string) => lower));
}

/** One call each function the evaluator computes, with its value. */
const SAMPLES: Record<string, [string, string]> = {
  dirname: ["dirname('a/b.php')", "a"],
  get_include_path: ["'x' . get_include_path()", "x\u0002"],
  str_replace: ["str_replace('_', '/', 'A_B')", "A/B"],
  strtolower: ["strtolower('AB')", "ab"],
  strtoupper: ["strtoupper('ab')", "AB"],
  strtr: ["strtr('a_b', '_', '/')", "a/b"],
  ltrim: ["ltrim('/a/', '/')", "a/"],
  rtrim: ["rtrim('/a/', '/')", "/a"],
  trim: ["trim('/a/', '/')", "a"],
};

describe("assignments from calls", () => {
  it("captures exactly the calls ASSIGNED_CALLS lists, in an `=` and a compound assignment alike", () => {
    expect(predicates).toHaveLength(2);
    for (const source of predicates) expect(namesOf(source).sort()).toEqual([...ASSIGNED_CALLS].sort());
  });

  it("keeps any other call reading the host name, marks a `.=` from any other call and the variables passed to one, only past the same list", () => {
    const excluded = [...query.matchAll(/\(#not-match\? @_assign_call "((?:[^"\\]|\\.)*)"\)/g)].map((m) => JSON.parse(`"${m[1]}"`) as string);
    // The host-reading `=` and compound patterns, the `.=` marker, and the variables passed in an `=` and a `.=`.
    expect(excluded).toHaveLength(5);
    for (const source of excluded) expect(namesOf(source).sort()).toEqual([...ASSIGNED_CALLS].sort());
  });

  it("marks a `.=` exactly when its call reads no host name", () => {
    const quoted = (re: RegExp): string[] => [...query.matchAll(re)].map((m) => JSON.parse(`"${m[1]}"`) as string);
    const host = quoted(/\(#match\? @include\.assign_value "((?:[^"\\]|\\.)*)"\)/g);
    const notHost = quoted(/\(#not-match\? @_assign_value "((?:[^"\\]|\\.)*)"\)/g);
    expect(host).toHaveLength(2);
    expect(notHost).toEqual([host[0]]);
    expect(host[1]).toBe(host[0]);
  });

  it("matches each name in any case and with a leading \\, and no other", () => {
    const re = new RegExp(predicates[0]!);
    for (const name of ASSIGNED_CALLS) {
      expect(re.test(name), name).toBe(true);
      expect(re.test(name.toUpperCase()), name).toBe(true);
      expect(re.test(`\\${name}`), name).toBe(true);
    }
    expect(re.test("array_merge")).toBe(false);
    expect(re.test("Ns\\strtolower")).toBe(false);
  });

  it("keeps every call the include evaluator computes, and the evaluator computes no other", () => {
    for (const name of EVALUATED_CALLS) expect(ASSIGNED_CALLS.has(name), name).toBe(true);
    expect(Object.keys(SAMPLES).sort()).toEqual([...EVALUATED_CALLS].sort());
    for (const [name, [text, value]] of Object.entries(SAMPLES)) expect(evaluatePath(text, "f.php", () => undefined), name).toBe(value);
    expect(evaluatePath("array_merge('a')", "f.php", () => undefined)).toBeUndefined();
    expect(evaluatePath("basename('a/b')", "f.php", () => undefined)).toBeUndefined();
  });
});
