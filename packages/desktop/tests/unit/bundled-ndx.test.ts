import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { bundledNdxPath, localDataDir, prepareBundledNdx, stagedNdxPath } from "../../src/main/bundled-ndx.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function layout() {
  const root = mkdtempSync(join(tmpdir(), "ndx-bundled-"));
  dirs.push(root);
  const resourcesPath = join(root, "resources");
  const userData = join(root, "userData");
  mkdirSync(join(resourcesPath, "ndx"), { recursive: true });
  return { root, resourcesPath, userData };
}

describe("bundledNdxPath", () => {
  it("is resources/ndx/ndx(.exe) in a packaged app, and nothing from a checkout", () => {
    expect(bundledNdxPath({ isPackaged: true, resourcesPath: "/A.app/Contents/Resources", platform: "darwin" })).toBe(join("/A.app/Contents/MacOS", "ndx"));
    expect(bundledNdxPath({ isPackaged: true, resourcesPath: "/r", platform: "linux" })).toBe(join("/r", "ndx", "ndx"));
    expect(bundledNdxPath({ isPackaged: true, resourcesPath: "C:\\r", platform: "win32" })).toBe(join("C:\\r", "ndx", "ndx.exe"));
    expect(bundledNdxPath({ isPackaged: false, resourcesPath: "/r", platform: "darwin" })).toBeNull();
  });
});

describe("localDataDir", () => {
  it("is LOCALAPPDATA on Windows, not the roaming userData, and userData everywhere else", () => {
    const roaming = "C:\\Users\\u\\AppData\\Roaming\\n-dx Desktop";
    expect(localDataDir("win32", { LOCALAPPDATA: "C:\\Users\\u\\AppData\\Local" }, roaming)).toBe("C:\\Users\\u\\AppData\\Local\\n-dx Desktop");
    expect(localDataDir("win32", {}, roaming)).toBe(roaming);
    expect(localDataDir("win32", { LOCALAPPDATA: "relative\\dir" }, roaming)).toBe(roaming);
    expect(localDataDir("darwin", { LOCALAPPDATA: "C:\\x" }, "/Users/u/Library/Application Support/n-dx Desktop")).toBe("/Users/u/Library/Application Support/n-dx Desktop");
  });
});

describe("prepareBundledNdx", () => {
  it("runs the one in the Mac app in place, since it runs only the runtime sealed beside it, and removes the copies earlier versions made", async () => {
    const { root, userData } = layout();
    const app = join(root, "n-dx Desktop.app");
    const resourcesPath = join(app, "Contents", "Resources");
    mkdirSync(join(app, "Contents", "MacOS"), { recursive: true });
    writeFileSync(join(app, "Contents", "MacOS", "ndx"), "sealed");
    mkdirSync(join(userData, "ndx", "1.0.0"), { recursive: true });
    writeFileSync(join(userData, "ndx", "1.0.0", "ndx"), "old copy");
    const path = await prepareBundledNdx({ isPackaged: true, resourcesPath, platform: "darwin", userData, appVersion: "1.0.1" });
    expect(path).toBe(join(resourcesPath, "..", "MacOS", "ndx"));
    expect(existsSync(join(userData, "ndx"))).toBe(false);
    expect(await prepareBundledNdx({ isPackaged: true, resourcesPath: join(root, "none", "Contents", "Resources"), platform: "darwin", userData, appVersion: "1.0.1" })).toBeNull();
  });

  it("runs a per-user copy on Linux, so the hub outlives the app being moved", async () => {
    const { resourcesPath, userData } = layout();
    writeFileSync(join(resourcesPath, "ndx", "ndx"), "binary");
    const input = { isPackaged: true, resourcesPath, platform: "linux" as const, userData, appVersion: "1.0.1" };
    const path = await prepareBundledNdx(input);
    expect(path).toBe(join(userData, "ndx", "1.0.1", "ndx"));
    expect(path).not.toContain(resourcesPath);
    expect(readFileSync(path!, "utf-8")).toBe("binary");
    // The app moves: the copy the hub runs is still there.
    rmSync(resourcesPath, { recursive: true, force: true });
    expect(existsSync(path!)).toBe(true);
  });

  // Runs on any POSIX host; the platform is "linux" because the fixture uses the
  // resources/ndx layout, and "darwin" would look in Contents/MacOS instead.
  it.runIf(process.platform !== "win32")("keeps the copy executable", async () => {
    const { resourcesPath, userData } = layout();
    writeFileSync(join(resourcesPath, "ndx", "ndx"), "binary", { mode: 0o644 });
    const path = await prepareBundledNdx({ isPackaged: true, resourcesPath, platform: "linux", userData, appVersion: "1.0.1" });
    expect(path).toBe(join(userData, "ndx", "1.0.1", "ndx"));
    expect(statSync(path!).mode & 0o111).not.toBe(0);
  });

  it("copies it per user and per version on Windows, so a running hub never locks the app folder", async () => {
    const { resourcesPath, userData } = layout();
    writeFileSync(join(resourcesPath, "ndx", "ndx.exe"), "version one");
    const input = { isPackaged: true, resourcesPath, platform: "win32" as const, userData, appVersion: "1.0.1" };
    const path = await prepareBundledNdx(input);
    expect(path).toBe(stagedNdxPath(input));
    expect(readFileSync(path!, "utf-8")).toBe("version one");

    // An update brings a new version: a new copy, and the old one goes once nothing holds it.
    writeFileSync(join(resourcesPath, "ndx", "ndx.exe"), "version two!");
    const next = await prepareBundledNdx({ ...input, appVersion: "1.0.2" });
    expect(readFileSync(next!, "utf-8")).toBe("version two!");
    expect(readdirSync(join(userData, "ndx"))).toEqual(["1.0.2"]);
  });

  it("leaves no 100 MB temporary file behind when its copy cannot go in, and fails so the usual lookup applies", async () => {
    const { resourcesPath, userData } = layout();
    writeFileSync(join(resourcesPath, "ndx", "ndx.exe"), "version one");
    const input = { isPackaged: true, resourcesPath, platform: "win32" as const, userData, appVersion: "1.0.1" };
    // Something this copy cannot replace (a folder, standing in for a file a hub holds open) is in the way.
    const staged = stagedNdxPath(input);
    mkdirSync(staged, { recursive: true });
    writeFileSync(join(staged, "x"), "");
    await expect(prepareBundledNdx(input)).rejects.toThrow();
    expect(readdirSync(join(userData, "ndx", "1.0.1"))).toEqual(["ndx.exe"]);
  });

  it("is null when the app carries none, so the usual lookup applies", async () => {
    const { resourcesPath, userData } = layout();
    expect(await prepareBundledNdx({ isPackaged: true, resourcesPath, platform: "win32", userData, appVersion: "1.0.1" })).toBeNull();
    expect(await prepareBundledNdx({ isPackaged: false, resourcesPath, platform: "win32", userData, appVersion: "1.0.1" })).toBeNull();
  });
});
