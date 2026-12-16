import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { bundledName, standaloneBinary, standaloneTarget } from "../../scripts/standalone-ndx.mjs";

describe("the standalone ndx each app carries", () => {
  it("uses build-exe's target names", () => {
    expect(standaloneTarget("win32", "x64")).toBe("win-x64");
    expect(standaloneTarget("win32", "arm64")).toBe("win-arm64");
    expect(standaloneTarget("darwin", "arm64")).toBe("darwin-arm64");
    expect(standaloneTarget("linux", "x64")).toBe("linux-x64");
    expect(() => standaloneTarget("win32", "ia32")).toThrow();
    expect(() => standaloneTarget("freebsd", "x64")).toThrow();
  });

  it("finds it where build-exe writes it", () => {
    expect(standaloneBinary("/repo", "win32", "x64")).toBe(join("/repo", "dist-exe", "win-x64", "ndx.exe"));
    expect(standaloneBinary("/repo", "darwin", "arm64")).toBe(join("/repo", "dist-exe", "darwin-arm64", "ndx"));
    expect(bundledName("win32")).toBe("ndx.exe");
    expect(bundledName("darwin")).toBe("ndx");
  });
});
