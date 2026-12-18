/**
 * Core runs its own rex: `resolveCoreRexCli` (pair-programming's PRD status)
 * and `bin/rex.js` resolve `@n-dx/rex` from core before any rex beside it. An
 * npm install with a project's direct `@n-dx/rex` of another version hoists
 * that one beside core and nests core's own under `@n-dx/core/node_modules`,
 * so "beside core" would run the project's rex. `bin/rex.js` needs no
 * fixture of its own: its first path is `<core>/../../packages/rex`, which is
 * `node_modules/packages/rex` in an install, so it already reaches core's
 * resolution there; this file checks that the source says so.
 */

import { afterEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { resolveCoreRexCli } from "../../packages/core/pair-programming.js";

const REPO_ROOT = resolve(import.meta.dirname, "../..");
const REX_ENTRY = join("dist", "cli", "index.js");

let dirs = [];
afterEach(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  dirs = [];
});

function tempRoot() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "core-rex-cli-")));
  dirs.push(dir);
  return dir;
}

function writeFile(path, content) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
  return path;
}

/** A core package root; returns the URL pair-programming.js would have in it. */
function corePkg(root) {
  writeFile(join(root, "package.json"), JSON.stringify({ name: "@n-dx/core", version: "1.0.1" }));
  return pathToFileURL(writeFile(join(root, "pair-programming.js"), "")).href;
}

/** A rex package whose exports reach its CLI, as the published one's do. */
function rexPkg(root, version) {
  writeFile(
    join(root, "package.json"),
    JSON.stringify({ name: "@n-dx/rex", version, exports: { "./dist/*": "./dist/*" } }),
  );
  return writeFile(join(root, REX_ENTRY), "");
}

function link(target, path) {
  mkdirSync(dirname(path), { recursive: true });
  symlinkSync(target, path, process.platform === "win32" ? "junction" : "dir");
}

describe("resolveCoreRexCli", () => {
  it("uses core's nested rex over a project's hoisted rex of another version in an npm install", () => {
    const root = tempRoot();
    const hoisted = join(root, "node_modules", "@n-dx");
    rexPkg(join(hoisted, "rex"), "0.9.0");
    const core = join(hoisted, "core");
    const moduleUrl = corePkg(core);
    const coreRexCli = rexPkg(join(core, "node_modules", "@n-dx", "rex"), "1.0.1");

    expect(resolveCoreRexCli({ moduleUrl })).toBe(coreRexCli);
  });

  it("uses the rex linked to core in a pnpm install", () => {
    const root = tempRoot();
    const store = join(root, "node_modules", ".pnpm");
    const rexCli = rexPkg(join(store, "@n-dx+rex@1.0.1", "node_modules", "@n-dx", "rex"), "1.0.1");
    const coreDeps = join(store, "@n-dx+core@1.0.1", "node_modules", "@n-dx");
    const moduleUrl = corePkg(join(coreDeps, "core"));
    link(join(store, "@n-dx+rex@1.0.1", "node_modules", "@n-dx", "rex"), join(coreDeps, "rex"));

    const resolved = resolveCoreRexCli({ moduleUrl });
    expect(resolved && realpathSync(resolved)).toBe(rexCli);
  });

  // These two inject the failed resolution: pnpm's `.bin` shims set NODE_PATH
  // to the workspace's hoisted modules, so a real lookup from any temp
  // directory would find the workspace rex under the test runner.
  it("falls back to the rex beside core when core cannot resolve one", () => {
    const root = tempRoot();
    const moduleUrl = corePkg(join(root, "packages", "core"));
    const sibling = writeFile(join(root, "packages", "rex", REX_ENTRY), "");

    expect(resolveCoreRexCli({ moduleUrl, resolveFrom: () => null })).toBe(sibling);
  });

  it("returns null when this install has no rex", () => {
    const moduleUrl = corePkg(join(tempRoot(), "core"));
    expect(resolveCoreRexCli({ moduleUrl, resolveFrom: () => null })).toBeNull();
  });

  it("resolves the workspace rex in this source checkout", () => {
    const resolved = resolveCoreRexCli();
    expect(resolved && realpathSync(resolved)).toBe(join(REPO_ROOT, "packages", "rex", REX_ENTRY));
  });
});

describe("bin/rex.js", () => {
  it("tries only the monorepo path before core's own resolution", () => {
    const source = readFileSync(join(REPO_ROOT, "packages", "core", "bin", "rex.js"), "utf-8");
    expect(source).toContain('resolve(dirname(fileURLToPath(import.meta.url)), "../../..")');
    expect(source).toContain('join(MONOREPO_ROOT, "packages/rex/dist/cli/index.js")');
    expect(source).toContain('_require.resolve("@n-dx/rex/dist/cli/index.js")');
    expect(source).not.toMatch(/["']\.\.\/rex["']|"\.\.", "rex"/);
  });
});
