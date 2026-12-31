/**
 * Regression: prevents the @n-dx/core publish from shipping without its asset
 * data. The data directory must live inside the package (so npm's `files` can
 * include it) and must actually appear in the npm pack manifest.
 *
 * If this test fails, a published install will throw ENOENT in
 * `packages/core/assistant-assets.js` when it tries to read `manifest.json`.
 */

import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "fs";
import { join } from "path";
// execFileSyncCli, not execFileSync: `pnpm` on Windows is a `.CMD` shim, which a
// raw execFileSync cannot launch (`spawnSync pnpm ENOENT`). The helper routes
// through cmd.exe on win32 and calls execFileSync directly elsewhere.
import { execFileSyncCli } from "../../packages/core/win-spawn.js";

const CORE_DIR = join(import.meta.dirname, "../../packages/core");
const ASSET_DIR = join(CORE_DIR, "assistant-assets");

const WEB_DIR = join(import.meta.dirname, "../../packages/web");

/**
 * The desktop pages are a private package's build that @n-dx/web copies to
 * dist/app/. A tarball without it answers /app/ with "not in this copy", and
 * one that named React or Graview would pull them into every install.
 */
describe("@n-dx/web publishes the desktop pages, built", () => {
  it("ships the page and every file it names, and no build stamp of theirs", () => {
    const out = execFileSyncCli(
      "pnpm",
      ["pack", "--dry-run", "--json"],
      { cwd: WEB_DIR, encoding: "utf-8", stdio: ["ignore", "pipe", "ignore"] },
    );
    const report = JSON.parse(out.slice(out.indexOf("{"), out.lastIndexOf("}") + 1));
    const shipped = new Set(report.files.map((f) => f.path));
    expect(shipped).toContain("dist/app/index.html");
    const page = readFileSync(join(WEB_DIR, "dist/app/index.html"), "utf-8");
    const named = [...page.matchAll(/"\.\/(assets\/[^"]+)"/g)].map((m) => `dist/app/${m[1]}`);
    expect(named.length).toBeGreaterThan(1);
    expect(named.filter((file) => !shipped.has(file))).toEqual([]);
    expect([...shipped].filter((file) => file.endsWith(".build-stamp.json"))).toEqual([]);
  });

  it("names neither React, Graview nor the pages among what an install fetches", () => {
    const pkg = JSON.parse(readFileSync(join(WEB_DIR, "package.json"), "utf-8"));
    const fetched = Object.keys({ ...pkg.dependencies, ...pkg.peerDependencies, ...pkg.optionalDependencies });
    expect(fetched.filter((name) => /^(react|react-dom|graview|@graview\/.*|@n-dx\/app)$/.test(name))).toEqual([]);
  });
});

describe("@n-dx/core publishes assistant-assets/", () => {
  it("asset directory is colocated inside the package", () => {
    expect(existsSync(ASSET_DIR)).toBe(true);
    expect(existsSync(join(ASSET_DIR, "manifest.json"))).toBe(true);
    expect(existsSync(join(ASSET_DIR, "skills"))).toBe(true);
    expect(existsSync(join(ASSET_DIR, "project-guidance.md"))).toBe(true);
    expect(existsSync(join(ASSET_DIR, "claude-addendum.md"))).toBe(true);
    expect(existsSync(join(ASSET_DIR, "codex-troubleshooting.md"))).toBe(true);
    expect(existsSync(join(ASSET_DIR, "consumer-guidance.md"))).toBe(true);
    expect(existsSync(join(ASSET_DIR, "consumer-claude-addendum.md"))).toBe(true);
  });

  it("package.json `files` array includes the asset directory", () => {
    const pkg = JSON.parse(readFileSync(join(CORE_DIR, "package.json"), "utf-8"));
    const includesAssets = pkg.files.some(
      (entry) => entry === "assistant-assets" || entry === "assistant-assets/",
    );
    expect(includesAssets).toBe(true);
  });

  it("`pnpm pack --dry-run` ships manifest.json and at least one skill", () => {
    // pnpm (not npm): npm rebuilds shared dist via the `prepare` lifecycle on
    // pack even with ignore-scripts, racing other root tests. pnpm honors
    // .npmrc ignore-scripts=true. `pnpm pack --json` prints a single object.
    const out = execFileSyncCli(
      "pnpm",
      ["pack", "--dry-run", "--json"],
      { cwd: CORE_DIR, encoding: "utf-8", stdio: ["ignore", "pipe", "ignore"] },
    );
    const report = JSON.parse(out.slice(out.indexOf("{"), out.lastIndexOf("}") + 1));
    const shipped = new Set(report.files.map((f) => f.path));
    expect(shipped.has("assistant-assets/manifest.json")).toBe(true);
    expect(
      [...shipped].some((p) => p.startsWith("assistant-assets/skills/") && p.endsWith(".md")),
    ).toBe(true);
    expect(shipped.has("assistant-assets/project-guidance.md")).toBe(true);
    expect(shipped.has("assistant-assets/claude-addendum.md")).toBe(true);
    expect(shipped.has("assistant-assets/codex-troubleshooting.md")).toBe(true);
    expect(shipped.has("assistant-assets/consumer-guidance.md")).toBe(true);
    expect(shipped.has("assistant-assets/consumer-claude-addendum.md")).toBe(true);
  });

  it("ASSET_DIR resolves to a path inside the core package", () => {
    const src = readFileSync(join(CORE_DIR, "assistant-assets.js"), "utf-8");
    // The resolver must point at a sibling directory of assistant-assets.js,
    // not a path that escapes packages/core/. ../../assistant-assets is the
    // historical bug — it works from the monorepo root but ENOENTs when the
    // package is installed at node_modules/@n-dx/core/.
    expect(src).not.toMatch(/resolve\(\s*__dir\s*,\s*["']\.\.\/\.\.\/assistant-assets/);
  });
});
