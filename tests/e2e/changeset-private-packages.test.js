/**
 * `changeset version` must consume a changeset that names only a private
 * package and bump that package. @changesets/cli 3 skips private packages
 * unless `privatePackages.version` is true, which leaves such a changeset in
 * the release PR and makes classifyVersionPr reject it (PR #1192: two
 * changesets naming only @n-dx/desktop). `privatePackages.tag` stays false:
 * the desktop release workflow makes its own desktop-v<version> tag.
 *
 * The behaviour check runs the installed CLI on a throwaway workspace (one
 * public and one private package) with this repository's real privatePackages
 * value, and again with the value mutated, so the test fails when the setting
 * is dropped or weakened.
 *
 * @see .changeset/config.json
 * @see packages/desktop/RELEASING.md — "Version scheme"
 */

import { describe, it, expect, afterEach } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { removeTempDirSync } from "../temp-dir.mjs";

const ROOT = join(import.meta.dirname, "../..");
const config = JSON.parse(readFileSync(join(ROOT, ".changeset/config.json"), "utf-8"));
const CLI = join(dirname(createRequire(join(ROOT, "package.json")).resolve("@changesets/cli/package.json")), "bin.js");

const dirs = [];
afterEach(() => {
  for (const d of dirs.splice(0)) removeTempDirSync(d);
});

function writeJson(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(value, null, 2) + "\n");
}

/**
 * Run `changeset version` on a workspace whose config carries `privatePackages`
 * and a changeset naming only the private package. Returns whether the
 * changeset was consumed and the private package's version afterwards.
 */
function versionPrivateOnly(privatePackages) {
  const dir = mkdtempSync(join(tmpdir(), "ndx-changeset-private-"));
  dirs.push(dir);
  // A pnpm workspace, as here: the CLI finds no packages from `workspaces` alone.
  writeJson(join(dir, "package.json"), { name: "ws", private: true });
  writeFileSync(join(dir, "pnpm-workspace.yaml"), 'packages:\n  - "packages/*"\n');
  writeJson(join(dir, "packages/pub/package.json"), { name: "@ws/pub", version: "1.0.0" });
  writeJson(join(dir, "packages/priv/package.json"), { name: "@ws/priv", version: "0.1.0", private: true });
  const cfg = { changelog: false, commit: false, fixed: [["@ws/pub"]], linked: [], access: "public", baseBranch: "main" };
  if (privatePackages !== undefined) cfg.privatePackages = privatePackages;
  writeJson(join(dir, ".changeset/config.json"), cfg);
  const changeset = join(dir, ".changeset/private-only.md");
  writeFileSync(changeset, '---\n"@ws/priv": patch\n---\n\nA private-only change.\n');
  execFileSync(process.execPath, [CLI, "version"], { cwd: dir, stdio: "pipe" });
  return {
    consumed: !existsSync(changeset),
    version: JSON.parse(readFileSync(join(dir, "packages/priv/package.json"), "utf-8")).version,
  };
}

describe("changesets versions private packages", () => {
  it("configures privatePackages to version and never tag", () => {
    expect(config.privatePackages).toEqual({ version: true, tag: false });
  });

  it("keeps @n-dx/desktop outside the fixed group", () => {
    expect(config.fixed.flat()).not.toContain("@n-dx/desktop");
  });

  it("consumes a private-only changeset and bumps the package with the repository's setting", () => {
    expect(versionPrivateOnly(config.privatePackages)).toEqual({ consumed: true, version: "0.1.1" });
  });

  it("leaves the changeset when privatePackages.version is removed or false", () => {
    const unversioned = { consumed: false, version: "0.1.0" };
    expect(versionPrivateOnly(undefined)).toEqual(unversioned);
    expect(versionPrivateOnly({ ...config.privatePackages, version: false })).toEqual(unversioned);
  });
});
