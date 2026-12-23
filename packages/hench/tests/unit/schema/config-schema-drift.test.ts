import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { HenchConfigSchema } from "../../../src/schema/validate.js";

/**
 * Every persisted field of the `HenchConfig` type must be declared on
 * `HenchConfigSchema`.
 *
 * `loadConfig` returns the zod-parsed `.hench/config.json`, and zod strips
 * keys the schema does not declare. So a field `ndx config` writes to that
 * file is gone by the time a run reads it: `hench.skipFullTestGate`,
 * `planOnlyMaxRetries` and `selfHeal` all did nothing from that file until
 * this test existed (the `.n-dx.json` override path merged them unparsed, so
 * the same key worked from one file and not the other).
 *
 * Same approach as run-record-schema-drift.test.ts: the type side is read out
 * of the source text, the schema side off the live zod object.
 */

const HENCH_SRC = resolve(fileURLToPath(import.meta.url), "../../../../src");

/**
 * Fields set on the in-memory config at run time and never written to a
 * file, so a parse has nothing to keep. Each needs a reason.
 */
const RUNTIME_ONLY = new Set([
  // Set by applyRepoTrust (store/trust.ts) on a restricted checkout.
  "repositoryTestCommandsWithheld",
]);

function henchConfigTypeKeys(): string[] {
  const source = readFileSync(join(HENCH_SRC, "schema", "v1.ts"), "utf-8");
  const declaration = source.indexOf("export interface HenchConfig {");
  if (declaration === -1) {
    throw new Error("export interface HenchConfig not found in schema/v1.ts — this test needs updating");
  }
  const open = source.indexOf("{", declaration);
  let depth = 0;
  let close = open;
  for (let i = open; i < source.length; i++) {
    if (source[i] === "{") depth++;
    else if (source[i] === "}") {
      depth--;
      if (depth === 0) { close = i; break; }
    }
  }
  const body = source.slice(open + 1, close);
  return [...body.matchAll(/^ {2}([A-Za-z_][A-Za-z0-9_]*)\??\s*:/gm)].map((m) => m[1]);
}

describe("HenchConfig schema drift", () => {
  const typeKeys = henchConfigTypeKeys();
  const schemaKeys = Object.keys(HenchConfigSchema.shape);

  it("reads a plausible set of fields out of the type (guards the parser itself)", () => {
    expect(typeKeys.length).toBeGreaterThan(30);
    expect(typeKeys).toEqual([...new Set(typeKeys)]);
    for (const known of ["schema", "provider", "guard", "retry", "fullTestCommand", "skipFullTestGate"]) {
      expect(typeKeys, `${known} missing — the type parser is broken`).toContain(known);
    }
  });

  it("declares every persisted HenchConfig field, so none is stripped on load", () => {
    const undeclared = typeKeys.filter((key) => !schemaKeys.includes(key) && !RUNTIME_ONLY.has(key));
    expect(
      undeclared,
      `HenchConfigSchema (schema/validate.ts) does not declare: ${undeclared.join(", ")}.\n` +
        "zod strips undeclared keys, so loadConfig drops these from .hench/config.json.\n" +
        "Declare each one, optional, or add it to RUNTIME_ONLY with the reason it is never persisted.",
    ).toEqual([]);
  });

  it("declares nothing the type does not have, and no runtime-only field", () => {
    const unknown = schemaKeys.filter((key) => !typeKeys.includes(key) || RUNTIME_ONLY.has(key));
    expect(unknown).toEqual([]);
  });
});
