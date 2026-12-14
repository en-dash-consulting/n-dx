import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ensureElectron } from "../../scripts/ensure-electron.mjs";

const NOT_INSTALLED = "Electron failed to install correctly, please delete node_modules/electron and try installing again";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A `require` whose "electron" is missing until `install` runs, then resolves to a real file. */
function fakeRequire() {
  const dir = mkdtempSync(join(tmpdir(), "ensure-electron-"));
  dirs.push(dir);
  const binary = join(dir, "Electron");
  let installed = false;
  const require = Object.assign(
    (id: string) => {
      if (id !== "electron") throw new Error(`unexpected require ${id}`);
      if (!installed) throw new Error(NOT_INSTALLED);
      return binary;
    },
    { resolve: () => join(dir, "package.json") },
  ) as unknown as NodeJS.Require;
  return {
    require,
    install: () => {
      writeFileSync(binary, "");
      installed = true;
    },
  };
}

describe("ensureElectron", () => {
  it("does nothing when the binary is present", () => {
    const { require, install } = fakeRequire();
    install();
    const run = vi.fn();
    expect(ensureElectron({ require, run })).toBe(false);
    expect(run).not.toHaveBeenCalled();
  });

  it("runs electron's install.js when the binary is missing", () => {
    const { require, install } = fakeRequire();
    const run = vi.fn((file: string) => {
      expect(file.endsWith("install.js")).toBe(true);
      install();
      return 0;
    });
    expect(ensureElectron({ require, run })).toBe(true);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("fails when install.js exits non-zero", () => {
    const { require } = fakeRequire();
    expect(() => ensureElectron({ require, run: () => 1 })).toThrow(/status 1/);
  });

  it("fails when install.js succeeds but leaves no binary", () => {
    const { require } = fakeRequire();
    expect(() => ensureElectron({ require, run: () => 0 })).toThrow(/still missing/);
  });
});
