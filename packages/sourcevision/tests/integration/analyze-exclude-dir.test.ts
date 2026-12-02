/**
 * `sv analyze --exclude-dir=<dir>`: the run never enters the directory, so a
 * directory it cannot list (EACCES) no longer fails Phase 1, and its files are
 * left out of the inventory. A value outside the project is rejected before
 * anything is written. Invented fixture.
 */

import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { cmdAnalyze } from "../../src/cli/commands/analyze.js";
import { setStaticOnly } from "../../src/analyzers/claude-client.js";
import { CLIError } from "../../src/cli/errors.js";
import { setExcludedDirs } from "../../src/util/project-walk.js";

let dir: string | undefined;
afterEach(() => {
  setStaticOnly(false);
  if (dir) {
    if (existsSync(join(dir, "scripts"))) chmodSync(join(dir, "scripts"), 0o755);
    rmSync(dir, { recursive: true, force: true });
  }
  dir = undefined;
});

const FILES: Record<string, string> = {
  "package.json": JSON.stringify({ name: "exclude-dir-probe", version: "1.0.0" }),
  "src/index.ts": 'import { tax } from "./tax.js";\nexport default tax;\n',
  "src/tax.ts": "export const tax = () => 0.2;\n",
  "scripts/release.ts": 'import { tax } from "../src/tax.js";\nexport const release = () => tax();\n',
};

function project(): string {
  const root = mkdtempSync(join(tmpdir(), "sv-exclude-dir-"));
  for (const [path, text] of Object.entries(FILES)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

function inventoryPaths(root: string): string[] {
  const inventory = JSON.parse(readFileSync(join(root, ".sourcevision", "inventory.json"), "utf-8"));
  return inventory.files.map((f: { path: string }) => f.path);
}

describe("sv analyze --exclude-dir", () => {
  it("leaves the excluded directory's files out of the inventory, and only for this run", async () => {
    dir = project();
    await cmdAnalyze(dir, ["--fast", "--exclude-dir=scripts/"]);
    const paths = inventoryPaths(dir);
    expect(paths).toContain("src/tax.ts");
    expect(paths.some((p) => p.startsWith("scripts/"))).toBe(false);
    // Restored when the run returns: nothing leaks into a later walk.
    expect(setExcludedDirs([])).toEqual([]);

    await cmdAnalyze(dir, ["--fast"]);
    expect(inventoryPaths(dir)).toContain("scripts/release.ts");
  }, 60_000);

  it("rejects a directory outside the project before writing anything", async () => {
    dir = project();
    await expect(cmdAnalyze(dir, ["--fast", "--exclude-dir=../elsewhere"])).rejects.toThrow(CLIError);
    expect(existsSync(join(dir, ".sourcevision"))).toBe(false);
  });

  // POSIX only: chmod 000 does not stop the owner on Windows, and root reads anything.
  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "completes with a directory it cannot list when that directory is excluded",
    async () => {
      dir = project();
      chmodSync(join(dir, "scripts"), 0o000);
      await cmdAnalyze(dir, ["--fast", "--exclude-dir=scripts"]);
      const paths = inventoryPaths(dir);
      expect(paths).toContain("src/index.ts");
      expect(paths.some((p) => p.startsWith("scripts/"))).toBe(false);
    },
    60_000,
  );
});
