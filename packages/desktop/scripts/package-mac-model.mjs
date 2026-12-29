/**
 * The pure decisions behind `package-mac.mjs`: argument parsing, bundle names
 * and Info.plist values, the file filter, signing order and artifact names.
 * No I/O, so the unit tests run them on every OS; the script does the macOS work.
 */
import { posix } from "node:path";

export const APP_NAME = "n-dx Desktop";
export const BUNDLE_ID = "dev.n-dx.desktop";
export const APP_CATEGORY = "public.app-category.developer-tools";
export const ARCHES = ["arm64", "x64"];
/** The executable inside the bundle; Electron's own is `Electron`. */
export const APP_EXECUTABLE = APP_NAME;

/**
 * The standalone n-dx (Node.js inside) in the bundle; see scripts/standalone-ndx.mjs.
 * Beside the app's executable, where Apple puts helper tools: code under
 * `Resources` is not expected and can fail notarization.
 */
export const BUNDLED_NDX = "Contents/MacOS/ndx";
/**
 * The runtime that ndx runs, unpacked before signing so the bundle's seal
 * covers it (scripts/sealed-runtime.mjs). The launcher uses only this one.
 */
export const SEALED_RUNTIME_ROOT = "Contents/Resources/ndx-runtime";
/** Where Electron's fuse wire is in the app; patched before signing (scripts/electron-fuses.mjs). */
export const ELECTRON_FRAMEWORK_BINARY = "Contents/Frameworks/Electron Framework.framework/Versions/A/Electron Framework";

/** Electron's helper apps, by their suffix after `Electron Helper`. "" is the plain helper. */
export const HELPER_SUFFIXES = ["", " (GPU)", " (Plugin)", " (Renderer)"];

/**
 * @param {string[]} argv arguments after the script name
 * @param {{ platform: string, defaultOut: string }} env
 * `--dir` stops after the signed app (`<out>/<arch>/n-dx Desktop.app`);
 * `--archive` starts from that app and only makes the zip and dmg, so the
 * release workflow can notarize and staple the app in between. `--reuse-ndx`
 * takes the standalone `ndx` an earlier build left in `dist-exe/`.
 * @returns {{ arches: string[], out: string, dirOnly: boolean, archiveOnly: boolean, reuseNdx: boolean }}
 */
export function parseArgs(argv, { platform, defaultOut }) {
  if (platform !== "darwin") {
    throw new Error(`package:mac builds a macOS app and runs only on macOS (this is ${platform}).`);
  }
  let arch = "all";
  let out = defaultOut;
  let dirOnly = false;
  let archiveOnly = false;
  let reuseNdx = false;
  for (const arg of argv) {
    if (arg === "--dir") dirOnly = true;
    else if (arg === "--archive") archiveOnly = true;
    else if (arg === "--reuse-ndx") reuseNdx = true;
    else if (arg.startsWith("--arch=")) arch = arg.slice("--arch=".length);
    else if (arg.startsWith("--out=")) out = arg.slice("--out=".length);
    else throw new Error(`Unknown option "${arg}". Options: --arch=arm64|x64|all, --out=<dir>, --dir, --archive, --reuse-ndx`);
  }
  if (out === "") throw new Error("--out needs a directory");
  if (dirOnly && archiveOnly) throw new Error("--dir and --archive are two halves of one build; pass one");
  if (arch !== "all" && !ARCHES.includes(arch)) {
    throw new Error(`--arch must be arm64, x64 or all, got "${arch}"`);
  }
  return { arches: arch === "all" ? [...ARCHES] : [arch], out, dirOnly, archiveOnly, reuseNdx };
}

/** `n-dx-Desktop-<version>-<arch>.<ext>`: no spaces, so it is safe in a URL and a feed. */
export function artifactName(version, arch, ext) {
  return `${APP_NAME.replace(/[^A-Za-z0-9.-]+/g, "-")}-${version}-${arch}.${ext}`;
}

/** The bundle name for each of Electron's helpers: old and new `.app` names and executables. */
export function helperApps() {
  return HELPER_SUFFIXES.map((suffix) => {
    const from = `Electron Helper${suffix}`;
    const to = `${APP_NAME} Helper${suffix}`;
    const role = suffix.replace(/[^A-Za-z]/g, "");
    return {
      fromApp: `${from}.app`,
      toApp: `${to}.app`,
      fromExecutable: from,
      toExecutable: to,
      /** `com.github.Electron.helper.GPU` becomes `dev.n-dx.desktop.helper.GPU`. */
      bundleId: role ? `${BUNDLE_ID}.helper.${role}` : `${BUNDLE_ID}.helper`,
      name: to,
    };
  });
}

/**
 * Info.plist keys to set on the main app, as [key, value] strings for
 * `plutil -replace key -string value`. `LSMinimumSystemVersion` is deliberately
 * absent: Electron's own plist carries the right floor for its Chromium.
 */
export function mainPlistEdits({ version, year }) {
  return [
    ["CFBundleExecutable", APP_EXECUTABLE],
    ["CFBundleName", APP_NAME],
    ["CFBundleDisplayName", APP_NAME],
    ["CFBundleIdentifier", BUNDLE_ID],
    ["CFBundleShortVersionString", version],
    ["CFBundleVersion", version],
    ["CFBundleIconFile", "icon.icns"],
    ["LSApplicationCategoryType", APP_CATEGORY],
    ["NSHumanReadableCopyright", `Copyright © ${year} En Dash Consulting`],
  ];
}

/**
 * Keys of Electron's template that n-dx Desktop does not use: it asks for no
 * camera, microphone, audio capture or Bluetooth, and `ElectronAsarIntegrity`
 * describes the `default_app.asar` the script deletes. Removed from the main
 * app and each helper (`plutil -remove`, skipping a key a newer Electron lacks).
 */
export const PLIST_REMOVALS = [
  "NSAudioCaptureUsageDescription",
  "NSBluetoothAlwaysUsageDescription",
  "NSBluetoothPeripheralUsageDescription",
  "NSCameraUsageDescription",
  "NSMicrophoneUsageDescription",
  "ElectronAsarIntegrity",
];

/**
 * Environment macOS gives the app when it opens it (`LSEnvironment`). Electron's
 * main process honours `NODE_COMPILE_CACHE` from the environment and would read
 * compiled code from outside the bundle; this turns Node's compile cache off.
 * It does not apply to a binary run directly, so the app also strips the
 * variable itself (src/main/sealed-app.ts).
 */
export const LS_ENVIRONMENT = { NODE_DISABLE_COMPILE_CACHE: "1" };

/**
 * Main-app keys replaced by a JSON value (`plutil -replace key -json`). The hub
 * is plain HTTP on 127.0.0.1 and everything else is HTTPS, so App Transport
 * Security allows local networking, not arbitrary loads.
 */
export const MAIN_PLIST_JSON_EDITS = [
  ["NSAppTransportSecurity", { NSAllowsLocalNetworking: true }],
  ["LSEnvironment", LS_ENVIRONMENT],
];

/** Info.plist keys for one helper (an entry of {@link helperApps}). */
export function helperPlistEdits(helper) {
  return [
    ["CFBundleExecutable", helper.toExecutable],
    ["CFBundleName", helper.name],
    ["CFBundleDisplayName", helper.name],
    ["CFBundleIdentifier", helper.bundleId],
  ];
}

/**
 * Whether a path under the checkout's `dist/` goes into the app. Source maps,
 * type declarations and the build stamp (test-gate bookkeeping written by the
 * root `scripts/write-build-stamp.mjs`) stay out; everything else tsc and
 * copy-assets emitted is the app.
 */
export function includeDistFile(relPath) {
  const p = relPath.split("\\").join("/");
  return !(
    p.endsWith(".map") ||
    p.endsWith(".d.ts") ||
    p.endsWith(".d.mts") ||
    p.endsWith(".d.cts") ||
    p.endsWith(".tsbuildinfo") ||
    isBuildStamp(p)
  );
}

/** `dist/.build-stamp.json` (see `scripts/lib/stale-dist.mjs`), at any depth of a relative path. */
function isBuildStamp(p) {
  return p.split("/").at(-1) === ".build-stamp.json";
}

/**
 * The generated `Contents/Resources/app/package.json`: only what Electron reads
 * to start, plus `ndxDesktop.releaseSigned` on a release-signed build. The app
 * reads that marker (inside the sealed bundle) to ignore a test update feed.
 * A Developer ID build also records its `teamId`, which the Mac app requires of
 * its own signature before it starts n-dx; an ad-hoc build has neither.
 * @param {{ name: string, version: string, main: string, type: string }} pkg
 * @param {{ releaseSigned?: boolean, teamId?: string | null }} [opts]
 */
export function appPackageJson(pkg, { releaseSigned = false, teamId = null } = {}) {
  const marker = releaseSigned || teamId ? { ndxDesktop: { releaseSigned: true, ...(teamId && { teamId }) } } : {};
  return { name: pkg.name, version: pkg.version, main: pkg.main, type: pkg.type, ...marker };
}

/**
 * The team ID in a Developer ID identity name, `Developer ID Application: Name (TEAMID)`.
 * The app checks its own signature against it, so a build without one is refused.
 * @param {string} identity
 */
export function teamIdFromIdentity(identity) {
  const match = /\(([A-Z0-9]{10})\)\s*$/.exec(identity);
  if (!match) throw new Error(`NDX_DESKTOP_SIGN_IDENTITY must be the full identity name ending in the team ID, "Developer ID Application: <name> (<TEAMID>)", got "${identity}"`);
  return match[1];
}

/**
 * Entries of `Contents/Resources/app` that must not ship: source maps, tests,
 * scripts, fixtures, TypeScript sources and the build stamp.
 * @param {string[]} relPaths paths relative to `Contents/Resources/app`
 */
export function forbiddenAppEntries(relPaths) {
  return relPaths.filter((raw) => {
    const p = raw.split("\\").join("/");
    const segments = p.split("/");
    if (p.endsWith(".map") || isBuildStamp(p)) return true;
    if (/\.(ts|mts|cts)$/.test(p) && !/\.d\.(ts|mts|cts)$/.test(p)) return true;
    return segments.some((s) => ["tests", "test", "scripts", "fixtures", "src", "__tests__"].includes(s));
  });
}

/**
 * Order in which to sign the nodes of a bundle: deepest first, so a nested
 * dylib, framework or helper is sealed before the bundle that contains it, and
 * the app itself (".") last. Ties keep the order given.
 * @param {string[]} relPaths bundle-relative paths of every nested code node
 */
export function signOrder(relPaths) {
  const depth = (p) => (p === "." ? -1 : p.split("/").length);
  return [...relPaths.filter((p) => p !== "."), "."]
    .map((p, i) => ({ p, i }))
    .sort((a, b) => depth(b.p) - depth(a.p) || a.i - b.i)
    .map(({ p }) => p);
}

/**
 * Entitlements apply to the executables in an app, not to a dylib or a
 * framework: the app, its helpers, and the bundled `ndx`, whose V8 needs
 * `allow-jit` just as Electron's does.
 */
export function takesEntitlements(relPath) {
  return relPath === "." || posix.extname(relPath) === ".app" || relPath === BUNDLED_NDX;
}

/**
 * `codesign` arguments for one node. Without an identity the result is an
 * ad-hoc signature (enough to run on Apple silicon, never distributable); with
 * one it is a release signature: hardened runtime, secure timestamp, and an
 * entitlements file: `ndxEntitlements` for the built-in ndx, which is stock
 * Node.js and needs more than Electron does, `entitlements` for the apps.
 */
export function codesignArgs({ identity, entitlements, ndxEntitlements, relPath }) {
  if (!identity) return ["--force", "--sign", "-"];
  const args = ["--force", "--sign", identity, "--options", "runtime", "--timestamp"];
  if (relPath === BUNDLED_NDX) {
    if (!ndxEntitlements) throw new Error(`${BUNDLED_NDX} needs its own entitlements (build/entitlements.ndx.plist)`);
    args.push("--entitlements", ndxEntitlements);
  } else if (entitlements && takesEntitlements(relPath)) args.push("--entitlements", entitlements);
  return args;
}
