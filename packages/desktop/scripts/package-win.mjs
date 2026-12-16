/**
 * Package n-dx Desktop for Windows: a zip holding the `n-dx Desktop` folder
 * with `n-dx Desktop.exe`, one per CPU architecture. Unzip it anywhere and run
 * the exe; replacing the folder is how a new version goes in.
 *
 *   pnpm --filter @n-dx/desktop package:win [--arch=x64|arm64|all] [--out=<dir>] [--dir]
 *
 * `--dir` stops at the app folder (`<out>/win32-<arch>/n-dx Desktop/`) for the
 * smoke test: `node tests/smoke/desktop.smoke.mjs --app=<that folder>`.
 *
 * Windows only, and no packaging dependency, like package-mac.mjs: Electron
 * comes from `@electron/get` checked against electron's checksums.json, zips
 * are read and written by Windows' own `tar.exe`, and the executable's icon
 * and version resource are set by rcedit, downloaded from its GitHub release
 * and checked against the digest pinned in package-win-model.mjs. The icon is
 * drawn from the same pixels as build/icon.png (scripts/make-icon.mjs).
 *
 * Self-contained: `resources/ndx/ndx.exe` is the standalone n-dx executable
 * (scripts/standalone-ndx.mjs), with Node.js inside, so the app needs neither
 * Node.js nor n-dx installed. It is signed with the app.
 *
 * Signing: unsigned by default (SmartScreen warns, nothing else differs). With
 * NDX_DESKTOP_WIN_SIGN_THUMBPRINT set to a code-signing certificate's SHA-1
 * thumbprint in the user's certificate store, each executable is signed with
 * signtool (SHA-256, RFC 3161 timestamp from NDX_DESKTOP_WIN_TIMESTAMP_URL or
 * the default) and verified, and the app is marked release-signed. signtool is
 * found in the Windows SDK, or named by NDX_DESKTOP_SIGNTOOL.
 *
 * The decisions that do not need Windows live in package-win-model.mjs, tested
 * on every OS.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, createReadStream, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { CANVAS, encodePng, renderPixels } from "./make-icon.mjs";
import { appPackageJson, forbiddenAppEntries, includeDistFile } from "./package-mac-model.mjs";
import { disableFuses, readFuses } from "./electron-fuses.mjs";
import { bundledName, ensureStandaloneNdx } from "./standalone-ndx.mjs";
import {
  APP_NAME,
  ELECTRON_REMOVALS,
  ICO_SIZES,
  RCEDIT,
  WIN_EXECUTABLE,
  downscale,
  encodeIco,
  parseWinArgs,
  pickSigntool,
  rceditArgs,
  signableFiles,
  signtoolArgs,
  winArtifactName,
  winTarget,
} from "./package-win-model.mjs";

const PKG = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const REPO = resolve(PKG, "../..");
/** Windows' own bsdtar, which reads and writes zip; a Git Bash `tar` on PATH would not. */
const TAR = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe");

const log = (msg) => console.log(`[package:win] ${msg}`);

/** Run a tool with an argument array (never a shell); throw with its output on failure. */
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

function sha256File(file) {
  return new Promise((ok, fail) => {
    const hash = createHash("sha256");
    createReadStream(file).on("data", (c) => hash.update(c)).on("error", fail).on("end", () => ok(hash.digest("hex")));
  });
}

// ── tools ──────────────────────────────────────────────────────────────────

/** The Electron zip for `arch`, through `@electron/get` and electron's own checksums. */
async function downloadElectron(arch) {
  const require = createRequire(import.meta.url);
  const electronPkgFile = require.resolve("electron/package.json");
  const { version } = JSON.parse(readFileSync(electronPkgFile, "utf-8"));
  const checksums = JSON.parse(readFileSync(join(dirname(electronPkgFile), "checksums.json"), "utf-8"));
  const getEntry = createRequire(electronPkgFile).resolve("@electron/get");
  const { downloadArtifact } = await import(pathToFileURL(getEntry).href);
  log(`Electron ${version} for ${winTarget(arch)}`);
  return downloadArtifact({ version, artifactName: "electron", platform: "win32", arch, checksums, cacheRoot: process.env.electron_config_cache });
}

/** rcedit, downloaded once into the temp folder and checked against the pinned digest on every use. */
async function rcedit() {
  const file = join(tmpdir(), "n-dx-desktop-build", `rcedit-${RCEDIT.version}-${RCEDIT.sha256.slice(0, 12)}.exe`);
  if (!existsSync(file) || (await sha256File(file)) !== RCEDIT.sha256) {
    log(`rcedit ${RCEDIT.version}`);
    const res = await fetch(RCEDIT.url, { redirect: "follow", signal: AbortSignal.timeout(120_000) });
    if (!res.ok) throw new Error(`could not download rcedit: HTTP ${res.status}`);
    const bytes = Buffer.from(await res.arrayBuffer());
    const digest = createHash("sha256").update(bytes).digest("hex");
    if (digest !== RCEDIT.sha256) throw new Error(`rcedit's digest is ${digest}, expected ${RCEDIT.sha256}: refusing to run it`);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(`${file}.tmp`, bytes);
    renameSync(`${file}.tmp`, file);
  }
  return file;
}

/** signtool.exe: NDX_DESKTOP_SIGNTOOL, or the newest in the Windows SDK. */
function findSigntool() {
  if (process.env.NDX_DESKTOP_SIGNTOOL) return process.env.NDX_DESKTOP_SIGNTOOL;
  const root = join(process.env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)", "Windows Kits", "10", "bin");
  const candidates = existsSync(root)
    ? readdirSync(root).flatMap((ver) => ["x64", "arm64", "x86"].map((a) => join(root, ver, a, "signtool.exe"))).filter((p) => existsSync(p))
    : [];
  const hostArch = process.arch === "arm64" ? "arm64" : "x64";
  const found = pickSigntool(candidates, hostArch) ?? pickSigntool(candidates, "x64") ?? pickSigntool(candidates, "x86");
  if (!found) throw new Error("signtool.exe was not found: install the Windows SDK or set NDX_DESKTOP_SIGNTOOL");
  return found;
}

// ── the app ────────────────────────────────────────────────────────────────

/** Files under `dir`, as paths. */
function listFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listFiles(full));
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

/** `icon.ico` from the same pixels as build/icon.png. */
function writeIco(file) {
  const pixels = Buffer.from(renderPixels());
  const images = ICO_SIZES.map((size) => ({ size, png: encodePng(downscale(pixels, CANVAS, size), size, size) }));
  writeFileSync(file, encodeIco(images));
}

/** Unpack Electron and turn it into `<stage>/n-dx Desktop/`; returns that folder. */
function buildApp({ zip, stage, pkg, year, releaseSigned, rceditExe, ndx }) {
  rmSync(stage, { recursive: true, force: true });
  const app = join(stage, APP_NAME);
  mkdirSync(app, { recursive: true });
  run(TAR, ["-xf", zip, "-C", app]);

  renameSync(join(app, "electron.exe"), join(app, WIN_EXECUTABLE));
  for (const rel of ELECTRON_REMOVALS) rmSync(join(app, rel), { force: true });
  // Before rcedit and signing, so the signature covers the fuses as set.
  const exe = join(app, WIN_EXECUTABLE);
  writeFileSync(exe, disableFuses(readFileSync(exe)));
  log(`fuses ${readFuses(readFileSync(exe))}: RunAsNode, NODE_OPTIONS and --inspect off`);

  // The app: dist/ without maps and declarations, and the few fields Electron reads.
  const resources = join(app, "resources");
  const appCode = join(resources, "app");
  const dist = join(PKG, "dist");
  if (!existsSync(join(dist, pkg.main.replace(/^dist\//, "")))) throw new Error(`${pkg.main} is missing: build first (pnpm --filter @n-dx/desktop build)`);
  cpSync(dist, join(appCode, "dist"), { recursive: true, filter: (src) => includeDistFile(relative(dist, src)) });
  writeFileSync(join(appCode, "package.json"), `${JSON.stringify(appPackageJson(pkg, { releaseSigned }), null, 2)}\n`);

  // n-dx itself, with Node.js inside: the user installs nothing else.
  mkdirSync(join(resources, "ndx"), { recursive: true });
  cpSync(ndx, join(resources, "ndx", bundledName("win32")));

  // Licenses: n-dx's own, then Electron's and Chromium's from its zip.
  cpSync(join(REPO, "LICENSE"), join(resources, "LICENSE"));
  renameSync(join(app, "LICENSE"), join(resources, "LICENSE.electron"));
  renameSync(join(app, "LICENSES.chromium.html"), join(resources, "LICENSES.chromium.html"));

  const ico = join(stage, "icon.ico");
  writeIco(ico);
  run(rceditExe, rceditArgs({ exe: join(app, WIN_EXECUTABLE), ico, version: pkg.version, year }));

  const leftovers = forbiddenAppEntries(listFiles(appCode).map((f) => relative(appCode, f)));
  if (leftovers.length > 0) throw new Error(`the app would ship files it must not: ${leftovers.slice(0, 5).join(", ")}`);
  log(`built ${APP_NAME}\\${WIN_EXECUTABLE}`);
  return app;
}

function sign(app, thumbprint) {
  const signtool = findSigntool();
  const timestampUrl = process.env.NDX_DESKTOP_WIN_TIMESTAMP_URL || undefined;
  for (const rel of signableFiles(listFiles(app).map((f) => relative(app, f)))) {
    const file = join(app, rel);
    run(signtool, signtoolArgs({ thumbprint, timestampUrl, file }));
    run(signtool, ["verify", "/pa", "/tw", file]);
  }
  log(`signed with certificate ${thumbprint}`);
}

function makeZip(stage, file) {
  rmSync(file, { force: true });
  // `-a` picks the zip format from the .zip name; the archive holds the `n-dx Desktop` folder.
  run(TAR, ["-a", "-cf", file, "-C", stage, APP_NAME]);
}

// ── main ───────────────────────────────────────────────────────────────────

async function main() {
  const options = parseWinArgs(process.argv.slice(2), { platform: process.platform, defaultOut: join(PKG, "release") });
  const out = resolve(options.out);
  const thumbprint = process.env.NDX_DESKTOP_WIN_SIGN_THUMBPRINT || undefined;
  const pkg = JSON.parse(readFileSync(join(PKG, "package.json"), "utf-8"));
  const year = new Date().getFullYear();
  if (!existsSync(TAR)) throw new Error(`${TAR} is missing (Windows 10 1803 or later ships it)`);
  mkdirSync(out, { recursive: true });
  const rceditExe = await rcedit();
  const ndxByArch = ensureStandaloneNdx({ repo: REPO, platform: "win32", arches: options.arches, reuse: options.reuseNdx, log });

  const artifacts = [];
  for (const arch of options.arches) {
    const stage = join(out, ".stage", winTarget(arch));
    const zip = await downloadElectron(arch);
    const app = buildApp({ zip, stage, pkg, year, releaseSigned: Boolean(thumbprint), rceditExe, ndx: ndxByArch[arch] });
    if (thumbprint) sign(app, thumbprint);
    else log("unsigned (SmartScreen will warn; set NDX_DESKTOP_WIN_SIGN_THUMBPRINT to sign)");
    if (options.dirOnly) {
      const kept = join(out, winTarget(arch), APP_NAME);
      rmSync(join(out, winTarget(arch)), { recursive: true, force: true });
      mkdirSync(join(out, winTarget(arch)), { recursive: true });
      renameSync(app, kept);
      log(`app: ${kept}`);
    } else {
      artifacts.push(join(out, winArtifactName(pkg.version, arch)));
      makeZip(stage, artifacts.at(-1));
    }
    rmSync(stage, { recursive: true, force: true });
  }
  rmSync(join(out, ".stage"), { recursive: true, force: true });

  for (const file of artifacts) {
    const mb = (statSync(file).size / 1024 / 1024).toFixed(1);
    console.log(`${await sha256File(file)}  ${mb.padStart(7)} MB  ${file}`);
  }
}

main().catch((err) => {
  console.error(`[package:win] ${err instanceof Error ? err.message : err}`);
  process.exit(1);
});
