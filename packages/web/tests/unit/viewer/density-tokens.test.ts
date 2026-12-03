/**
 * The S / M / L density control (components/density-selector.ts) writes
 * `data-density` on the root element. It does something only because
 * tokens.css redefines the shared type, spacing and tile tokens under that
 * attribute; for a while no stylesheet read it and the control changed
 * nothing on screen. Views never key on the attribute themselves: density is
 * a property of the tokens, not a per-view override.
 */
import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const STYLES_DIR = join(import.meta.dirname, "../../../src/viewer/styles");
const DENSITY_SCALED = /^--(font|space|tile)-/;

function sheet(file: string): string {
  return readFileSync(join(STYLES_DIR, file), "utf8");
}

/** The declarations of every rule whose selector is exactly `selector`. */
function block(css: string, selector: string): Map<string, number> {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const out = new Map<string, number>();
  for (const m of css.matchAll(new RegExp(`(?:^|\\})\\s*${escaped}\\s*\\{([^}]*)\\}`, "gm"))) {
    for (const d of m[1].matchAll(/(--[a-z0-9-]+)\s*:\s*([\d.]+)px/g)) out.set(d[1], Number(d[2]));
  }
  return out;
}

describe("density tokens", () => {
  const tokens = sheet("tokens.css");
  const medium = new Map([...block(tokens, ":root")].filter(([name]) => DENSITY_SCALED.test(name) && name !== "--space-0"));
  const small = block(tokens, ':root[data-density="small"]');
  const large = block(tokens, ':root[data-density="large"]');

  it("some stylesheet rule depends on data-density", () => {
    const keyed = readdirSync(STYLES_DIR)
      .filter((f) => f.endsWith(".css"))
      .filter((f) => /\[data-density=/.test(sheet(f)));
    expect(keyed).not.toEqual([]);
  });

  it("scales the shared type, spacing and tile tokens, not a view's own rules", () => {
    const keyed = readdirSync(STYLES_DIR)
      .filter((f) => f.endsWith(".css"))
      .filter((f) => /\[data-density=/.test(sheet(f)));
    expect(keyed).toEqual(["tokens.css"]);
  });

  it("overrides every type, spacing and tile token at both ends, smaller to larger", () => {
    expect(medium.size).toBeGreaterThan(15);
    for (const [name, value] of medium) {
      expect(small.get(name), `${name} small`).toBeLessThan(value);
      expect(large.get(name), `${name} large`).toBeGreaterThan(value);
    }
  });

  it("the stage tile grid reads the tile tokens", () => {
    const tiles = sheet("stage-tiles.css");
    expect(tiles).toMatch(/grid-auto-rows:\s*var\(--tile-unit\)/);
    expect(tiles).toMatch(/column-gap:\s*var\(--tile-gap\)/);
  });

  it("table rows take their padding and type from the tokens", () => {
    const td = /\.data-table td\s*\{([^}]*)\}/.exec(sheet("tables.css"))?.[1] ?? "";
    expect(td).toMatch(/padding:\s*var\(--space-[\d-]+\)\s+var\(--space-[\d-]+\)/);
  });
});
