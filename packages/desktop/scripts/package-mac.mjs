/**
 * Package n-dx Desktop for macOS: a .dmg to install from and a .zip to update
 * from, one pair per CPU architecture.
 *
 *   pnpm --filter @n-dx/desktop package:mac [--arch=arm64|x64|all] [--out=<dir>] [--dir | --archive]
 *
 * `--dir` stops at the signed app; `--archive` makes the zip and dmg from the
 * app a `--dir` run left. .github/workflows/desktop-release.yml notarizes and
 * staples the app between the two, so the app inside each archive carries its ticket.
 *
 * macOS only, and no packaging dependency: Electron comes from `@electron/get`
 * (the downloader electron's own install.js uses, reached through the `electron`
 * package and checked against its checksums.json) and the rest is what macOS
 * ships: ditto, plutil, sips, iconutil, codesign, hdiutil. `node_modules/electron/dist`
 * is never touched, so a developer's `pnpm dev` binary is unaffected.
 *
 * Signing: ad-hoc by default (runs on Apple silicon, cannot be distributed).
 * With NDX_DESKTOP_SIGN_IDENTITY set (a "Developer ID Application: …" name),
 * every nested binary, framework, helper and then the app is signed inside out
 * with the hardened runtime, a timestamp and build/entitlements.mac.plist.
 * Notarization is the release workflow's job, not this script's
 * (see packages/desktop/RELEASING.md).
 *
 * Self-contained: `Contents/MacOS/ndx` is build-exe's sealed n-dx executable
 * (scripts/standalone-ndx.mjs), with Node.js inside, so the app needs neither
 * Node.js nor n-dx installed. Its runtime is unpacked into
 * `Contents/Resources/ndx-runtime/` before signing, so the bundle's seal covers
 * it, and checked after (scripts/sealed-runtime.mjs): the build fails if it is
 * missing, differs from what the ndx expects, or if running the ndx writes a
 * runtime cache or changes the bundle.
 *
 * The decisions that do not need a Mac live in package-mac-model.mjs, tested
 * on every OS. This file is the macOS side and is exercised by the operator:
 * `package:mac --dir`, then `node tests/smoke/desktop.smoke.mjs --app=<the .app>`.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  closeSync,
  cpSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
  createReadStream,
} from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { disableFuses, readFuses } from "./electron-fuses.mjs";
import { checkSealedRuntime, installSealedRuntime, readRuntimeSource } from "./sealed-runtime.mjs";
import { ensureStandaloneNdx, runtimeSource } from "./standalone-ndx.mjs";
import {
  APP_EXECUTABLE,
  APP_NAME,
  BUNDLED_NDX,
  ELECTRON_FRAMEWORK_BINARY,
  appPackageJson,
  artifactName,
  codesignArgs,
  forbiddenAppEntries,
  helperApps,
  helperPlistEdits,
  MAIN_PLIST_JSON_EDITS,
  PLIST_REMOVALS,
  includeDistFile,
  mainPlistEdits,
  parseArgs,
  signOrder,
  teamIdFromIdentity,
} from "./package-mac-model.mjs";

const PKG = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const REPO = resolve(PKG, "../..");
const ENTITLEMENTS = join(PKG, "build", "entitlements.mac.plist");
const NDX_ENTITLEMENTS = join(PKG, "build", "entitlements.ndx.plist");
const ICON_PNG = join(PKG, "build", "icon.png");
const APP_DIR = `${APP_NAME}.app`;

const log = (msg) => console.log(`[package:mac] ${msg}`);

/** Run a macOS tool with an argument array; throw with its output on failure. */
function run(cmd, args, { capture = false } = {}) {
  const res = spawnSync(cmd, args, {
    encoding: "utf-8",
    windowsHide: true,
    stdio: capture ? ["ignore", "pipe", "pipe"] : ["ignore", "inherit", "inherit"],
  });
  if (res.error) throw new Error(`${cmd} could not run: ${res.error.message}`);
  if (res.status !== 0) {
    throw new Error(`${cmd} ${args.join(" ")} exited with ${res.status}${capture ? `: ${(res.stderr || res.stdout).trim()}` : ""}`);
  }
  return capture ? res.stdout.trim() : "";
}

// ── Electron ────────────────────────────────────────────────────────────────

/** The zip for `arch`, through `@electron/get` and electron's own checksums. */
async function downloadElectron(arch) {
  const require = createRequire(import.meta.url);
  const electronPkgFile = require.resolve("electron/package.json");
  const { version } = JSON.parse(readFileSync(electronPkgFile, "utf-8"));
  const checksums = JSON.parse(readFileSync(join(dirname(electronPkgFile), "checksums.json"), "utf-8"));
  const getEntry = createRequire(electronPkgFile).resolve("@electron/get");
  const { downloadArtifact } = await import(pathToFileURL(getEntry).href);
  log(`Electron ${version} for ${arch}`);
  const zip = await downloadArtifact({
    version,
    artifactName: "electron",
    platform: "darwin",
    arch,
    checksums,
    cacheRoot: process.env.electron_config_cache,
  });
  return { zip, version };
}

// ── the app ────────────────────────────────────────────────────────────────

/** Whether the plist has a top-level key. */
const hasKey = (file, key) => spawnSync("plutil", ["-type", key, file], { stdio: "ignore" }).status === 0;

const plist = (file) => ({
  set(key, value) {
    run("plutil", ["-replace", key, "-string", value, file]);
  },
  setJson(key, value) {
    run("plutil", ["-replace", key, "-json", JSON.stringify(value), file]);
  },
  /** Remove a key; one the Electron template no longer has is already gone. */
  remove(key) {
    if (hasKey(file, key)) run("plutil", ["-remove", key, file]);
  },
  read(key) {
    return run("plutil", ["-extract", key, "raw", "-o", "-", file], { capture: true });
  },
});

/** Unpack Electron and turn it into `<stage>/n-dx Desktop.app`; returns the app path and Electron's top-level files. */
function buildApp({ zip, stage, pkg, year, identity, ndx, runtime }) {
  rmSync(stage, { recursive: true, force: true });
  mkdirSync(stage, { recursive: true });
  run("ditto", ["-x", "-k", zip, stage]);

  const app = join(stage, APP_DIR);
  renameSync(join(stage, "Electron.app"), app);
  const contents = join(app, "Contents");

  // Main binary and its Info.plist entries.
  renameSync(join(contents, "MacOS", "Electron"), join(contents, "MacOS", APP_EXECUTABLE));
  const main = plist(join(contents, "Info.plist"));
  const minimumSystem = main.read("LSMinimumSystemVersion"); // Electron's own floor, kept
  for (const [key, value] of mainPlistEdits({ version: pkg.version, year })) main.set(key, value);
  for (const [key, value] of MAIN_PLIST_JSON_EDITS) main.setJson(key, value);
  for (const key of PLIST_REMOVALS) main.remove(key);

  // Before signing, so the signature covers the fuses as set: the signed app
  // must not run someone else's script as Node.js (scripts/electron-fuses.mjs).
  const framework = join(app, ELECTRON_FRAMEWORK_BINARY);
  writeFileSync(framework, disableFuses(readFileSync(framework)));
  log(`fuses ${readFuses(readFileSync(framework))}: RunAsNode, NODE_OPTIONS and --inspect off`);

  // Helper apps.
  for (const helper of helperApps()) {
    const from = join(contents, "Frameworks", helper.fromApp);
    renameSync(join(from, "Contents", "MacOS", helper.fromExecutable), join(from, "Contents", "MacOS", helper.toExecutable));
    const info = plist(join(from, "Contents", "Info.plist"));
    for (const [key, value] of helperPlistEdits(helper)) info.set(key, value);
    for (const key of PLIST_REMOVALS) info.remove(key);
    renameSync(from, join(contents, "Frameworks", helper.toApp));
  }

  // The app: dist/ without maps and declarations, and the few fields Electron reads.
  const resources = join(contents, "Resources");
  rmSync(join(resources, "default_app.asar"), { force: true });
  rmSync(join(resources, "electron.icns"), { force: true });
  const appCode = join(resources, "app");
  const dist = join(PKG, "dist");
  if (!existsSync(join(dist, pkg.main.replace(/^dist\//, "")))) throw new Error(`${pkg.main} is missing: build first (pnpm --filter @n-dx/desktop build)`);
  cpSync(dist, join(appCode, "dist"), { recursive: true, filter: (src) => includeDistFile(relative(dist, src)) });
  writeFileSync(join(appCode, "package.json"), `${JSON.stringify(appPackageJson(pkg, { teamId: identity ? teamIdFromIdentity(identity) : null }), null, 2)}\n`);

  // n-dx itself, with Node.js inside: the user installs nothing else. The
  // sealed ndx carries no runtime of its own; it runs only the one unpacked
  // here, which the signature then covers (scripts/sealed-runtime.mjs).
  cpSync(ndx, join(app, BUNDLED_NDX));
  const runtimeDir = installSealedRuntime(app, runtime);
  log(`n-dx runtime sealed at ${relative(app, runtimeDir)}`);

  // Licenses: n-dx's own, then Electron's and Chromium's from its zip.
  cpSync(join(REPO, "LICENSE"), join(resources, "LICENSE"));
  cpSync(join(stage, "LICENSE"), join(resources, "LICENSE.electron"));
  cpSync(join(stage, "LICENSES.chromium.html"), join(resources, "LICENSES.chromium.html"));

  makeIcon(join(resources, "icon.icns"), join(stage, "icon.iconset"));

  const leftovers = forbiddenAppEntries(listFiles(appCode).map((f) => relative(appCode, f)));
  if (leftovers.length > 0) throw new Error(`the app would ship files it must not: ${leftovers.slice(0, 5).join(", ")}`);
  log(`built ${APP_DIR} (macOS ${minimumSystem} or later)`);
  return app;
}

/** `icon.icns` from build/icon.png with sips and iconutil. */
function makeIcon(icns, iconset) {
  mkdirSync(iconset, { recursive: true });
  for (const size of [16, 32, 128, 256, 512]) {
    run("sips", ["-z", String(size), String(size), ICON_PNG, "--out", join(iconset, `icon_${size}x${size}.png`)], { capture: true });
    run("sips", ["-z", String(size * 2), String(size * 2), ICON_PNG, "--out", join(iconset, `icon_${size}x${size}@2x.png`)], { capture: true });
  }
  run("iconutil", ["-c", "icns", iconset, "-o", icns]);
}

// ── signing ────────────────────────────────────────────────────────────────

/** Files under `dir`, not following symlinks. */
function listFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listFiles(full));
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

const MACH_O_MAGIC = new Set(["feedface", "feedfacf", "cafebabe", "cefaedfe", "cffaedfe", "bebafeca"]);

function isMachO(file) {
  const fd = openSync(file, "r");
  try {
    const head = Buffer.alloc(4);
    return readSync(fd, head, 0, 4, 0) === 4 && MACH_O_MAGIC.has(head.toString("hex"));
  } finally {
    closeSync(fd);
  }
}

/** Every nested code node of the bundle, as paths relative to it: nested bundles and Mach-O files. */
function codeNodes(app) {
  const nodes = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      const rel = relative(app, full).split("\\").join("/");
      if (entry.isDirectory()) {
        if (/\.(app|framework)$/.test(entry.name)) nodes.push(rel);
        walk(full);
      } else if (entry.isFile() && !/\.app\/Contents\/MacOS\//.test(rel) && isMachO(full)) {
        nodes.push(rel); // an app's own executable is sealed with its bundle
      }
    }
  };
  walk(app);
  return nodes;
}

function sign(app, identity) {
  for (const relPath of signOrder(codeNodes(app))) {
    run("codesign", [...codesignArgs({ identity, entitlements: ENTITLEMENTS, ndxEntitlements: NDX_ENTITLEMENTS, relPath }), join(app, relPath)]);
  }
  run("codesign", ["--verify", "--deep", "--strict", app]);
  log(identity ? `signed with "${identity}" (hardened runtime)` : "ad-hoc signed (not distributable)");
}

// ── archives ───────────────────────────────────────────────────────────────

function makeZip(app, file) {
  rmSync(file, { force: true });
  run("ditto", ["-c", "-k", "--keepParent", app, file]);
}

function makeDmg(app, file, stage, identity) {
  const root = join(stage, "dmg");
  rmSync(root, { recursive: true, force: true });
  mkdirSync(root, { recursive: true });
  run("ditto", [app, join(root, APP_DIR)]);
  symlinkSync("/Applications", join(root, "Applications"));
  rmSync(file, { force: true });
  run("hdiutil", ["create", "-volname", APP_NAME, "-srcfolder", root, "-fs", "HFS+", "-format", "UDZO", "-ov", file]);
  if (identity) run("codesign", ["--force", "--sign", identity, "--timestamp", file]);
}

function sha256(file) {
  return new Promise((ok, fail) => {
    const hash = createHash("sha256");
    createReadStream(file).on("data", (c) => hash.update(c)).on("error", fail).on("end", () => ok(hash.digest("hex")));
  });
}

// ── main ───────────────────────────────────────────────────────────────────

async function main() {
  const options = parseArgs(process.argv.slice(2), { platform: process.platform, defaultOut: join(PKG, "release") });
  const out = resolve(options.out);
  const identity = process.env.NDX_DESKTOP_SIGN_IDENTITY || undefined;
  const pkg = JSON.parse(readFileSync(join(PKG, "package.json"), "utf-8"));
  const year = new Date().getFullYear();
  mkdirSync(out, { recursive: true });

  const ndxByArch = options.archiveOnly ? {} : ensureStandaloneNdx({ repo: REPO, platform: "darwin", arches: options.arches, reuse: options.reuseNdx, log });
  const runtime = readRuntimeSource(runtimeSource(REPO));
  const checkRuntime = (app) => {
    // Opened by macOS, the app must get NODE_DISABLE_COMPILE_CACHE (Info.plist LSEnvironment).
    const compileCache = plist(join(app, "Contents", "Info.plist")).read("LSEnvironment.NODE_DISABLE_COMPILE_CACHE");
    if (compileCache !== "1") throw new Error(`${app}: Info.plist LSEnvironment does not set NODE_DISABLE_COMPILE_CACHE=1 (found "${compileCache}")`);
    const problems = checkSealedRuntime(app, runtime, { log });
    if (problems.length > 0) throw new Error(`${app}: the sealed n-dx runtime is wrong:\n  ${problems.join("\n  ")}`);
    log("n-dx runs only its sealed runtime, and running it wrote nothing");
  };
  const artifacts = [];
  for (const arch of options.arches) {
    const stage = join(out, ".stage", arch);
    if (options.archiveOnly) {
      // The app an earlier --dir run left, possibly stapled since: archive it untouched.
      const app = join(out, arch, APP_DIR);
      if (!existsSync(app)) throw new Error(`${app} is missing: run package:mac --dir --out=${options.out} first`);
      run("codesign", ["--verify", "--deep", "--strict", app]);
      checkRuntime(app);
      rmSync(stage, { recursive: true, force: true });
      mkdirSync(stage, { recursive: true });
      artifacts.push(join(out, artifactName(pkg.version, arch, "zip")), join(out, artifactName(pkg.version, arch, "dmg")));
      makeZip(app, artifacts.at(-2));
      makeDmg(app, artifacts.at(-1), stage, identity);
      rmSync(stage, { recursive: true, force: true });
      continue;
    }
    const { zip } = await downloadElectron(arch);
    const app = buildApp({ zip, stage, pkg, year, identity, ndx: ndxByArch[arch], runtime });
    sign(app, identity);
    checkRuntime(app);
    if (options.dirOnly) {
      const kept = join(out, arch, APP_DIR);
      rmSync(join(out, arch), { recursive: true, force: true });
      mkdirSync(join(out, arch), { recursive: true });
      run("ditto", [app, kept]);
      log(`app: ${kept}`);
    } else {
      artifacts.push(join(out, artifactName(pkg.version, arch, "zip")), join(out, artifactName(pkg.version, arch, "dmg")));
      makeZip(app, artifacts.at(-2));
      makeDmg(app, artifacts.at(-1), stage, identity);
    }
    rmSync(stage, { recursive: true, force: true });
  }
  rmSync(join(out, ".stage"), { recursive: true, force: true });

  for (const file of artifacts) {
    const mb = (statSync(file).size / 1024 / 1024).toFixed(1);
    console.log(`${(await sha256(file))}  ${mb.padStart(7)} MB  ${file}`);
  }
}

main().catch((err) => {
  console.error(`[package:mac] ${err instanceof Error ? err.message : err}`);
  process.exit(1);
});
