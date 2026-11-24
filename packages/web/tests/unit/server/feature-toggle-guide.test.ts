/**
 * The configuration guide's Feature Toggles section against FEATURE_REGISTRY.
 *
 * The guide is where a user learns which toggles exist and how to write one.
 * It once listed four of the registry's keys and showed a flat dotted key
 * (`{ "features": { "rex.placementDraft": true } }`) that no reader walks, so
 * a user who copied it kept the feature at its default without any error.
 */
import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { featureRegistryDefaults, isFeatureEnabled } from "../../../src/server/routes-features.js";

const GUIDE = resolve(fileURLToPath(import.meta.url), "../../../../../../docs/guide/configuration.md");

/** The text of the guide's `## Feature Toggles` section. */
function section(): string {
  const text = readFileSync(GUIDE, "utf-8").replace(/\r\n/g, "\n");
  const start = text.indexOf("\n## Feature Toggles\n");
  expect(start, "the guide has a Feature Toggles section").toBeGreaterThan(-1);
  const end = text.indexOf("\n## ", start + 1);
  return text.slice(start, end === -1 ? undefined : end);
}

/** Table rows: key → the Default cell. */
function tableRows(): Map<string, string> {
  const rows = new Map<string, string>();
  for (const line of section().split("\n")) {
    const cells = line.split("|").map((c) => c.trim());
    const key = /^`([\w.]+)`$/.exec(cells[1] ?? "")?.[1];
    if (key) rows.set(key, cells[3]);
  }
  return rows;
}

let dir: string | null = null;
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = null;
});

describe("configuration guide: Feature Toggles", () => {
  it("lists every registry key, and no other, with its default", () => {
    const rows = tableRows();
    const registry = featureRegistryDefaults();
    expect([...rows.keys()].sort()).toEqual(registry.map((d) => d.key).sort());
    for (const { key, defaultValue } of registry) {
      expect(rows.get(key), key).toBe(defaultValue ? "On" : "Off");
    }
  });

  it("gives an example that, copied into .n-dx.json, sets the toggles it names", () => {
    const example = /```json\n(\{[^\n]*"features"[^\n]*\})\n```/.exec(section())?.[1];
    expect(example, "the section has a one-line features example").toBeDefined();
    const features = (JSON.parse(example!) as { features: Record<string, Record<string, boolean>> }).features;

    dir = mkdtempSync(join(tmpdir(), "feature-guide-"));
    writeFileSync(join(dir, ".n-dx.json"), example!);
    let checked = 0;
    for (const [pkg, values] of Object.entries(features)) {
      // Nested, never a flat dotted key: no reader walks `"rex.x": true`.
      expect(pkg).not.toContain(".");
      for (const [name, value] of Object.entries(values)) {
        const key = `${pkg}.${name}`;
        const def = featureRegistryDefaults().find((d) => d.key === key);
        expect(def, `${key} is a registry key`).toBeDefined();
        expect(value, `${key} differs from its default, so the example shows an effect`).not.toBe(def!.defaultValue);
        expect(isFeatureEnabled(dir, key), key).toBe(value);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(0);
  });
});
