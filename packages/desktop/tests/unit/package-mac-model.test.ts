import { describe, expect, it } from "vitest";
import {
  BUNDLED_NDX,
  takesEntitlements,
  APP_CATEGORY,
  APP_EXECUTABLE,
  BUNDLE_ID,
  appPackageJson,
  artifactName,
  codesignArgs,
  forbiddenAppEntries,
  helperApps,
  helperPlistEdits,
  includeDistFile,
  MAIN_PLIST_JSON_EDITS,
  mainPlistEdits,
  PLIST_REMOVALS,
  parseArgs,
  SEALED_RUNTIME_ROOT,
  signOrder,
  teamIdFromIdentity,
} from "../../scripts/package-mac-model.mjs";

const mac = { platform: "darwin", defaultOut: "/pkg/release" };

describe("parseArgs", () => {
  it("defaults to both architectures and the default output", () => {
    expect(parseArgs([], mac)).toEqual({ arches: ["arm64", "x64"], out: "/pkg/release", dirOnly: false, archiveOnly: false, reuseNdx: false });
  });
  it("takes one architecture, an output directory and --dir", () => {
    expect(parseArgs(["--arch=x64", "--out=/tmp/o", "--dir"], mac)).toEqual({ arches: ["x64"], out: "/tmp/o", dirOnly: true, archiveOnly: false, reuseNdx: false });
  });
  it("takes --archive, to pack apps an earlier --dir run left (the release workflow staples in between)", () => {
    expect(parseArgs(["--archive"], mac)).toMatchObject({ dirOnly: false, archiveOnly: true });
    expect(() => parseArgs(["--dir", "--archive"], mac)).toThrow(/--dir and --archive/);
  });
  it("refuses off macOS", () => {
    expect(() => parseArgs([], { ...mac, platform: "linux" })).toThrow(/only on macOS/);
    expect(() => parseArgs([], { ...mac, platform: "win32" })).toThrow(/only on macOS/);
  });
  it("refuses an unknown architecture, option or empty --out", () => {
    expect(() => parseArgs(["--arch=universal"], mac)).toThrow(/arm64, x64 or all/);
    expect(() => parseArgs(["--zip"], mac)).toThrow(/Unknown option/);
    expect(() => parseArgs(["--out="], mac)).toThrow(/--out needs/);
  });
});

describe("artifactName", () => {
  it("has no spaces and names version and architecture", () => {
    expect(artifactName("1.0.1", "arm64", "dmg")).toBe("n-dx-Desktop-1.0.1-arm64.dmg");
    expect(artifactName("1.0.1", "x64", "zip")).toBe("n-dx-Desktop-1.0.1-x64.zip");
  });
});

describe("bundle names", () => {
  it("renames every Electron helper with its own bundle id", () => {
    const helpers = helperApps();
    expect(helpers.map((h) => h.toApp)).toEqual([
      "n-dx Desktop Helper.app",
      "n-dx Desktop Helper (GPU).app",
      "n-dx Desktop Helper (Plugin).app",
      "n-dx Desktop Helper (Renderer).app",
    ]);
    expect(helpers.map((h) => h.fromApp)).toContain("Electron Helper (Renderer).app");
    expect(helpers.map((h) => h.bundleId)).toEqual([
      `${BUNDLE_ID}.helper`,
      `${BUNDLE_ID}.helper.GPU`,
      `${BUNDLE_ID}.helper.Plugin`,
      `${BUNDLE_ID}.helper.Renderer`,
    ]);
    expect(new Set(helpers.map((h) => h.bundleId)).size).toBe(helpers.length);
  });

  it("sets identity, version, category and copyright on the main app, and leaves the system floor alone", () => {
    const edits = Object.fromEntries(mainPlistEdits({ version: "1.2.3", year: 2026 }));
    expect(edits).toMatchObject({
      CFBundleExecutable: APP_EXECUTABLE,
      CFBundleName: "n-dx Desktop",
      CFBundleDisplayName: "n-dx Desktop",
      CFBundleIdentifier: "dev.n-dx.desktop",
      CFBundleShortVersionString: "1.2.3",
      CFBundleVersion: "1.2.3",
      CFBundleIconFile: "icon.icns",
      LSApplicationCategoryType: APP_CATEGORY,
    });
    expect(edits.NSHumanReadableCopyright).toContain("2026");
    expect(edits).not.toHaveProperty("LSMinimumSystemVersion");
  });

  it("removes Electron's unused permission and asar keys, and keeps them out of the edits", () => {
    expect(PLIST_REMOVALS).toEqual([
      "NSAudioCaptureUsageDescription",
      "NSBluetoothAlwaysUsageDescription",
      "NSBluetoothPeripheralUsageDescription",
      "NSCameraUsageDescription",
      "NSMicrophoneUsageDescription",
      "ElectronAsarIntegrity",
    ]);
    const set = mainPlistEdits({ version: "1.2.3", year: 2026 }).map(([key]) => key);
    for (const key of PLIST_REMOVALS) expect(set).not.toContain(key);
  });

  it("allows local networking only, in place of arbitrary loads", () => {
    expect(Object.fromEntries(MAIN_PLIST_JSON_EDITS)).toMatchObject({ NSAppTransportSecurity: { NSAllowsLocalNetworking: true } });
  });

  it("turns Node's compile cache off for the app macOS opens", () => {
    expect(Object.fromEntries(MAIN_PLIST_JSON_EDITS).LSEnvironment).toEqual({ NODE_DISABLE_COMPILE_CACHE: "1" });
  });

  it("points each helper's plist at its renamed executable", () => {
    const [helper] = helperApps();
    expect(Object.fromEntries(helperPlistEdits(helper))).toMatchObject({
      CFBundleExecutable: "n-dx Desktop Helper",
      CFBundleIdentifier: "dev.n-dx.desktop.helper",
    });
  });
});

describe("what goes into the app", () => {
  it("drops source maps and declarations from dist, keeps the rest", () => {
    expect(includeDistFile("main.js.map")).toBe(false);
    expect(includeDistFile("shared/addresses.d.ts")).toBe(false);
    expect(includeDistFile("tsconfig.tsbuildinfo")).toBe(false);
    expect(includeDistFile(".build-stamp.json")).toBe(false);
    expect(includeDistFile("main.js")).toBe(true);
    expect(includeDistFile("preload/shell.cjs")).toBe(true);
    expect(includeDistFile("renderer/index.html")).toBe(true);
    expect(includeDistFile("renderer\\shell.css")).toBe(true);
  });

  it("writes only the fields Electron reads, and marks a Developer ID build as release-signed", () => {
    const pkg = { name: "@n-dx/desktop", version: "1.0.1", main: "dist/main.js", type: "module", scripts: {}, devDependencies: {} } as never;
    const fields = { name: "@n-dx/desktop", version: "1.0.1", main: "dist/main.js", type: "module" };
    expect(appPackageJson(pkg)).toEqual(fields);
    expect(appPackageJson(pkg, { releaseSigned: false })).toEqual(fields);
    expect(appPackageJson(pkg, { releaseSigned: true })).toEqual({ ...fields, ndxDesktop: { releaseSigned: true } });
    // A Developer ID Mac build records the team the app requires of its own signature.
    expect(appPackageJson(pkg, { teamId: "ABCDE12345" })).toEqual({ ...fields, ndxDesktop: { releaseSigned: true, teamId: "ABCDE12345" } });
  });

  it("takes the team ID from the Developer ID identity, and refuses an identity without one", () => {
    expect(teamIdFromIdentity("Developer ID Application: En Dash Consulting (ABCDE12345)")).toBe("ABCDE12345");
    expect(() => teamIdFromIdentity("Developer ID Application: En Dash Consulting")).toThrow(/team ID/);
  });

  it("seals the runtime under Resources, beside the ndx in MacOS", () => {
    expect(SEALED_RUNTIME_ROOT).toBe("Contents/Resources/ndx-runtime");
    // Mach-O files in it are signed inside out, before the bundle.
    expect(signOrder([".", "Contents/MacOS/ndx", `${SEALED_RUNTIME_ROOT}/1.0.0-ab/node_modules/x/build/x.node`]).slice(0, 2)).toEqual([
      `${SEALED_RUNTIME_ROOT}/1.0.0-ab/node_modules/x/build/x.node`,
      "Contents/MacOS/ndx",
    ]);
  });

  it("flags maps, the build stamp, tests, scripts, fixtures and sources, not the app", () => {
    expect(
      forbiddenAppEntries([
        "package.json",
        "dist/main.js",
        "dist/main.js.map",
        "dist/.build-stamp.json",
        "dist/renderer/index.html",
        "tests/unit/a.test.js",
        "scripts/package-mac.mjs",
        "dist/fixtures/x.json",
        "src/main.ts",
        "dist/shared/x.d.ts",
      ]),
    ).toEqual(["dist/main.js.map", "dist/.build-stamp.json", "tests/unit/a.test.js", "scripts/package-mac.mjs", "dist/fixtures/x.json", "src/main.ts"]);
  });
});

describe("signing", () => {
  it("signs deepest first and the app last", () => {
    const order = signOrder([
      "Contents/Frameworks/Electron Framework.framework",
      "Contents/Frameworks/n-dx Desktop Helper.app",
      "Contents/Frameworks/Electron Framework.framework/Versions/A/Libraries/libffmpeg.dylib",
      "Contents/Frameworks/Electron Framework.framework/Versions/A/Frameworks/Mantle.framework",
    ]);
    expect(order.at(-1)).toBe(".");
    expect(order[0]).toBe("Contents/Frameworks/Electron Framework.framework/Versions/A/Libraries/libffmpeg.dylib");
    expect(order.indexOf("Contents/Frameworks/Electron Framework.framework/Versions/A/Frameworks/Mantle.framework")).toBeLessThan(
      order.indexOf("Contents/Frameworks/Electron Framework.framework"),
    );
  });

  it("gives the bundled ndx its own entitlements, never the app's: stock Node on x64 needs more than Electron", () => {
    expect(BUNDLED_NDX).toBe("Contents/MacOS/ndx");
    expect(takesEntitlements(BUNDLED_NDX)).toBe(true);
    const base = { identity: "Developer ID Application: X", entitlements: "/app.plist", ndxEntitlements: "/ndx.plist" };
    const ndx = codesignArgs({ ...base, relPath: BUNDLED_NDX });
    expect(ndx.slice(ndx.indexOf("--entitlements"), ndx.indexOf("--entitlements") + 2)).toEqual(["--entitlements", "/ndx.plist"]);
    expect(ndx).not.toContain("/app.plist");
    expect(codesignArgs({ ...base, relPath: "." })).toContain("/app.plist");
    expect(() => codesignArgs({ identity: "X", entitlements: "/app.plist", relPath: BUNDLED_NDX })).toThrow(/its own entitlements/);
    expect(codesignArgs({ relPath: BUNDLED_NDX })).toEqual(["--force", "--sign", "-"]);
    expect(takesEntitlements("Contents/MacOS/other")).toBe(false);
  });

  it("signs ad hoc without an identity", () => {
    expect(codesignArgs({ relPath: "." })).toEqual(["--force", "--sign", "-"]);
  });

  it("signs for release with the hardened runtime, a timestamp and entitlements on apps only", () => {
    const base = { identity: "Developer ID Application: X", entitlements: "/e.plist" };
    const app = codesignArgs({ ...base, relPath: "Contents/Frameworks/n-dx Desktop Helper.app" });
    expect(app).toEqual(expect.arrayContaining(["--options", "runtime", "--timestamp", "--entitlements", "/e.plist"]));
    expect(codesignArgs({ ...base, relPath: "." })).toContain("--entitlements");
    const dylib = codesignArgs({ ...base, relPath: "Contents/Frameworks/X.framework/Versions/A/Libraries/a.dylib" });
    expect(dylib).toContain("runtime");
    expect(dylib).not.toContain("--entitlements");
  });
});
