/**
 * Parity guard: every true/false field of hench's config schema is a boolean
 * setting to `ndx config`.
 *
 * `ndx config` coerces a value by the type the file holds today. A boolean it
 * does not know is stored as typed the first time (`yes` stays a string), and
 * after that every `ndx config <key> false` keeps the string type and stores
 * "false" — which hench refuses, so the repair its error points at never
 * repairs the file. `BOOLEAN_SETTINGS` in packages/core/config.js reads these
 * keys as booleans whatever the file holds; core cannot import hench (spawn-only
 * orchestration tier), so this test holds the list to the schema instead.
 *
 * Both sides are imported from SOURCE, as in local-endpoint-parity.test.js.
 */
import { describe, it, expect } from "vitest";
import { HenchConfigSchema } from "../../packages/hench/src/schema/validate.ts";
import { BOOLEAN_SETTINGS } from "../../packages/core/config.js";

/** Wrappers that do not change what a value is. */
const WRAPPERS = new Set(["optional", "default", "prefault", "nullable", "readonly", "catch"]);

/** Dotted paths of every boolean leaf under `schema`, prefixed with `prefix`. */
function booleanPaths(schema, prefix) {
  let def = schema._zod.def;
  while (WRAPPERS.has(def.type)) def = def.innerType._zod.def;
  if (def.type === "boolean") return [prefix];
  if (def.type === "object") {
    return Object.entries(def.shape).flatMap(([key, child]) => booleanPaths(child, `${prefix}.${key}`));
  }
  return [];
}

describe("BOOLEAN_SETTINGS covers hench's boolean config fields", () => {
  const schemaBooleans = booleanPaths(HenchConfigSchema, "hench");

  it("finds the fields this guard exists for", () => {
    expect(schemaBooleans).toEqual(expect.arrayContaining(["hench.autonomous", "hench.skipFullTestGate", "hench.selfHeal"]));
  });

  it("lists every boolean field of the hench schema", () => {
    expect(schemaBooleans.filter((key) => !BOOLEAN_SETTINGS.has(key))).toEqual([]);
  });

  it("lists no hench key the schema does not declare as a boolean", () => {
    const listed = [...BOOLEAN_SETTINGS].filter((key) => key.startsWith("hench."));
    expect(listed.filter((key) => !schemaBooleans.includes(key))).toEqual([]);
  });
});
