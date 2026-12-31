#!/usr/bin/env node
/**
 * Build n-dx as a standalone executable for Windows, macOS and Linux.
 *
 *   node scripts/build-exe.mjs                      # this machine's platform
 *   node scripts/build-exe.mjs --target=linux-x64,darwin-arm64,win-x64
 *   node scripts/build-exe.mjs --target=all --skip-build
 *
 * Output: `dist-exe/<target>/ndx` (`ndx.exe` on Windows). Copy or rename it to
 * `rex`, `hench`, `sourcevision` or `sv` and it runs that tool directly.
 * For macOS targets it also writes `dist-exe/<target>/app/ndx`, n-dx Desktop's
 * sealed copy with no payload, and every run writes the payload and manifest
 * to `dist-exe/runtime/` for the app's packaging to unpack into the bundle.
 *
 * How it works (see scripts/exe/launcher.cjs for the runtime half):
 *
 *  1. `pnpm build`, then `pnpm deploy --prod` of @n-dx/core: the same files an
 *     npm install of @n-dx/core would contain.
 *  2. Lay them out as an npm install (`node_modules/@n-dx/core` beside its
 *     hoisted dependencies), replace the rex and hench CLI entries with
 *     esbuild bundles (scripts/bundle-clis.mjs: faster starts, most of all in
 *     the sealed Mac app, which checks every module it loads), drop files
 *     nothing runs (source maps, type declarations, third-party Markdown),
 *     and pack them into one brotli-compressed payload.
 *  3. Build a Node SEA blob from the launcher, the payload and a manifest, and
 *     inject it into a Node binary for each target. The blob is portable, but
 *     it must be injected into the same Node version that made it, so other
 *     targets' binaries are downloaded from nodejs.org at this Node's version
 *     and checked against its SHASUMS256.txt.
 *
 * macOS: a binary must be signed to run on Apple silicon. On a Mac this script
 * signs it ad hoc (`codesign --sign -`); built elsewhere, sign it on a Mac
 * before running or shipping it. Windows: node.exe's own Authenticode
 * signature is removed before the payload goes in (stripAuthenticode), since
 * injecting would leave it corrupt and signtool refuses to sign over a
 * corrupt one; the result is unsigned, so sign it with your own certificate
 * to ship (n-dx Desktop's package-win.mjs does).
 */

import { createHash } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import * as nodeModule from "node:module";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync, brotliCompressSync, constants as zlibConstants } from "node:zlib";
import { execFileSyncCli, spawnSyncCli } from "../packages/core/win-spawn.js";
import { bundleClis } from "./bundle-clis.mjs";
import { invokedDirectly } from "./lib/invoked-directly.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const WORK = join(ROOT, ".sea-build");
const OUT = join(ROOT, "dist-exe");
const LAUNCHER = join(ROOT, "scripts", "exe", "launcher.cjs");
const SEA_FUSE = "NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2";

/** Targets nodejs.org publishes a plain binary for, named `<platform>-<arch>`. */
export const TARGETS = ["win-x64", "win-arm64", "linux-x64", "linux-arm64", "darwin-x64", "darwin-arm64"];

/** Scripts the launcher runs, by command name, relative to the runtime root. */
const ENTRIES = {
  ndx: "node_modules/@n-dx/core/cli.js",
  rex: "node_modules/@n-dx/core/bin/rex.js",
  hench: "node_modules/@n-dx/core/bin/hench.js",
  sourcevision: "node_modules/@n-dx/core/bin/sourcevision.js",
};

export function hostTarget() {
  const platform = process.platform === "win32" ? "win" : process.platform;
  return `${platform}-${process.arch}`;
}

function log(message) {
  process.stdout.write(`build-exe: ${message}\n`);
}

function run(cmd, args, opts = {}) {
  execFileSyncCli(cmd, args, { cwd: ROOT, stdio: "inherit", windowsHide: true, ...opts });
}

// ── Stage the install ────────────────────────────────────────────────────────

/**
 * Should a staged file be left out of the payload? Only files no runtime path
 * reads: source maps, type declarations (except TypeScript's own lib files,
 * which the compiler API loads) and third-party Markdown. n-dx's own Markdown
 * stays — assistant-assets are Markdown read at run time.
 *
 * @param {string} rel  Path relative to the runtime root, `/`-separated.
 */
export function isPrunable(rel) {
  if (rel.endsWith(".map")) return true;
  if (/\.d\.[cm]?ts$/.test(rel)) return !rel.startsWith("node_modules/typescript/lib/");
  const ours = rel.startsWith("node_modules/@n-dx/");
  if (!ours && /\.(md|markdown)$/i.test(rel)) return true;
  return false;
}

function stageInstall() {
  const deployDir = join(WORK, "deploy");
  const stageDir = join(WORK, "stage");
  rmSync(deployDir, { recursive: true, force: true });
  rmSync(stageDir, { recursive: true, force: true });
  mkdirSync(WORK, { recursive: true });

  log("deploying @n-dx/core with production dependencies");
  // Injected workspace packages let deploy install from pnpm-lock.yaml (the
  // legacy deploy re-resolves every version). Hoisted, so the tree has no
  // symlinks to carry. Relative output path: pnpm mis-joins an absolute path
  // on another Windows drive.
  run("pnpm", [
    "--filter", "@n-dx/core", "deploy", "--prod",
    "--config.inject-workspace-packages=true",
    "--config.node-linker=hoisted",
    relative(ROOT, deployDir),
  ]);

  // An npm install's layout: core in node_modules/@n-dx/core, its
  // dependencies hoisted beside it. Package-manager bookkeeping (.bin,
  // .pnpm, .modules.yaml) is dropped; nothing at run time reads it.
  const modules = join(stageDir, "node_modules");
  mkdirSync(join(modules, "@n-dx"), { recursive: true });
  for (const name of readdirSync(join(deployDir, "node_modules"))) {
    if (name.startsWith(".")) continue;
    if (name === "@n-dx") {
      for (const pkg of readdirSync(join(deployDir, "node_modules", "@n-dx"))) {
        renameSync(join(deployDir, "node_modules", "@n-dx", pkg), join(modules, "@n-dx", pkg));
      }
      continue;
    }
    renameSync(join(deployDir, "node_modules", name), join(modules, name));
  }
  rmSync(join(deployDir, "node_modules"), { recursive: true, force: true });
  renameSync(deployDir, join(modules, "@n-dx", "core"));

  for (const rel of Object.values(ENTRIES)) {
    if (!existsSync(join(stageDir, rel))) throw new Error(`staged install is missing ${rel}`);
  }
  ensureGrammars(modules);
  return stageDir;
}

/**
 * A language pack publishes its prebuilt tree-sitter grammars
 * (`build/grammars/*.wasm`), but the build directory is gitignored, so a fresh
 * checkout has none and the deploy copies none. Build each staged pack's
 * grammars that are missing (the build is pinned and cached; see
 * packages/lang-runtime/scripts/build-grammars.mjs) and copy them in.
 */
function ensureGrammars(modules) {
  const scope = join(modules, "@n-dx");
  for (const pkg of readdirSync(scope)) {
    const manifest = JSON.parse(readFileSync(join(scope, pkg, "package.json"), "utf8"));
    if (!(manifest.files ?? []).some((f) => f.startsWith("build/grammars"))) continue;
    const source = join(ROOT, "packages", pkg, "build", "grammars");
    const wasm = () => (existsSync(source) ? readdirSync(source).filter((f) => f.endsWith(".wasm")) : []);
    if (wasm().length === 0) {
      log(`building tree-sitter grammars for ${manifest.name}`);
      run("pnpm", ["--filter", manifest.name, "run", "build:grammars"]);
    }
    if (wasm().length === 0) throw new Error(`${manifest.name} built no grammars into ${relative(ROOT, source)}`);
    const target = join(scope, pkg, "build", "grammars");
    mkdirSync(target, { recursive: true });
    for (const file of wasm()) copyFileSync(join(source, file), join(target, file));
  }
}

function listFiles(dir, base = dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) listFiles(full, base, out);
    else if (entry.isFile()) out.push(relative(base, full).split(sep).join("/"));
    else throw new Error(`unsupported file type in staged install (symlink?): ${full}`);
  }
  return out;
}

/**
 * Pack files in the format scripts/exe/launcher.cjs unpacks: brotli of
 * `u32le indexLength | index JSON | file bytes`. A file that starts with a
 * shebang is marked executable.
 *
 * @param {{ rel: string, data: Buffer }[]} files  `rel` is `/`-separated.
 * @returns {Buffer}
 */
export function packFiles(files) {
  const index = files.map(({ rel, data }) => [rel, data.length, data[0] === 0x23 && data[1] === 0x21 ? 1 : 0]);
  const indexJson = Buffer.from(JSON.stringify({ files: index }), "utf8");
  const header = Buffer.alloc(4);
  header.writeUInt32LE(indexJson.length, 0);
  const total = files.reduce((n, f) => n + f.data.length, 0);
  return brotliCompressSync(Buffer.concat([header, indexJson, ...files.map((f) => f.data)]), {
    params: {
      [zlibConstants.BROTLI_PARAM_QUALITY]: 9,
      [zlibConstants.BROTLI_PARAM_LGWIN]: 24,
      [zlibConstants.BROTLI_PARAM_SIZE_HINT]: total,
    },
  });
}

function packPayload(stageDir) {
  const files = listFiles(stageDir)
    .filter((rel) => !isPrunable(rel))
    .sort()
    .map((rel) => ({ rel, data: readFileSync(join(stageDir, rel)) }));
  const total = files.reduce((n, f) => n + f.data.length, 0);
  log(`packing ${files.length} files (${(total / 1e6).toFixed(1)} MB)`);
  const payload = packFiles(files);
  log(`payload is ${(payload.length / 1e6).toFixed(1)} MB compressed`);
  return payload;
}

// ── SEA blob ─────────────────────────────────────────────────────────────────

/**
 * The SEA blob. `sealed` builds n-dx Desktop's Mac copy: the manifest says
 * `sealed: true` and the payload is left out, because that copy runs only the
 * runtime its app bundle carries (scripts/exe/launcher.cjs) and never unpacks.
 */
function buildBlob(payload, { sealed = false } = {}) {
  const seaDir = join(WORK, sealed ? "sea-app" : "sea");
  rmSync(seaDir, { recursive: true, force: true });
  mkdirSync(seaDir, { recursive: true });

  const version = JSON.parse(readFileSync(join(ROOT, "packages", "core", "package.json"), "utf8")).version;
  const manifest = {
    name: "@n-dx/core",
    version,
    hash: createHash("sha256").update(payload).digest("hex"),
    node: process.version,
    entries: ENTRIES,
    ...(sealed && { sealed: true }),
  };
  if (!sealed) writeFileSync(join(seaDir, "payload.br"), payload);
  writeFileSync(join(seaDir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  copyFileSync(LAUNCHER, join(seaDir, "launcher.cjs"));
  if (sealed) {
    assertSealedLoaderSupport();
    assertSealedSeaSupport(seaDir);
  }
  writeFileSync(join(seaDir, "sea-config.json"), JSON.stringify(seaConfig({ sealed }), null, 2));
  run(process.execPath, ["--experimental-sea-config", "sea-config.json"], { cwd: seaDir });
  return { blob: readFileSync(join(seaDir, "sea-prep.blob")), manifest };
}

/**
 * The SEA config. The sealed copy sets `execArgvExtension: "none"`, so
 * `NODE_OPTIONS` cannot load a script into the signed program; the standalone ndx keeps Node's default and honours it.
 */
export function seaConfig({ sealed = false } = {}) {
  return {
    main: "launcher.cjs",
    output: "sea-prep.blob",
    disableExperimentalSEAWarning: true,
    // Both tie the blob to one platform; without them it injects into any target.
    useSnapshot: false,
    useCodeCache: false,
    ...(sealed && { execArgvExtension: "none" }),
    assets: sealed ? { "manifest.json": "manifest.json" } : { "manifest.json": "manifest.json", "payload.br": "payload.br" },
  };
}

/**
 * Fail the sealed build when this Node, which the executables are built from,
 * has no `module.registerHooks`: the sealed launcher's hooks are what keep
 * code from outside the app's runtime out, and without them it refuses to run.
 */
export function assertSealedLoaderSupport(moduleApi = nodeModule, version = process.version) {
  if (typeof moduleApi.registerHooks !== "function") {
    throw new Error(
      `The sealed ndx needs a Node.js with module.registerHooks (22.15 or newer on 22, 23.5 or newer) to keep code from outside the app's runtime out; Node ${version} has none.`,
    );
  }
}

/**
 * Fail the sealed build when this Node would ignore `execArgvExtension`: an
 * older Node skips unknown SEA config fields, which would leave `NODE_OPTIONS`
 * working in the signed program without a word. A Node that knows the field
 * rejects a value it does not allow, so a bogus one tells the two apart.
 */
function assertSealedSeaSupport(dir) {
  const probe = join(dir, "probe-config.json");
  writeFileSync(probe, JSON.stringify({ main: "launcher.cjs", output: "probe.blob", execArgvExtension: "unsupported-probe" }));
  const res = spawnSyncCli(process.execPath, ["--experimental-sea-config", probe], { cwd: dir, encoding: "utf8" });
  if (res.status === 0 || !String(res.stderr).includes("execArgvExtension")) {
    throw new Error(
      `The sealed ndx needs a Node.js whose SEA config supports "execArgvExtension" (it stops NODE_OPTIONS loading code into the signed program); Node ${process.version} does not. ` +
        `Build with Node 22.23.5 or newer (the version this was verified on), or a Node that accepts that field.`,
    );
  }
}

/**
 * `dist-exe/runtime/{manifest.json,payload.br}`: what the executables carry,
 * for n-dx Desktop's packaging to unpack into the app without running an
 * executable of another architecture (packages/desktop/scripts/sealed-runtime.mjs).
 */
function writeRuntimeSource(payload, manifest) {
  const dir = join(OUT, "runtime");
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "payload.br"), payload);
  writeFileSync(join(dir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
}

// ── Node binaries ────────────────────────────────────────────────────────────

/** Read one regular file out of a tar archive. Handles ustar, pax and GNU long names. */
export function extractFromTar(tar, wantedSuffix) {
  let offset = 0;
  let longName = null;
  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every((b) => b === 0)) break;
    const field = (start, len) => header.subarray(start, start + len).toString("utf8").replace(/\0.*$/s, "");
    const size = parseInt(field(124, 12).trim() || "0", 8);
    const type = field(156, 1) || "0";
    const prefix = field(345, 155);
    const name = longName ?? (prefix ? `${prefix}/${field(0, 100)}` : field(0, 100));
    const body = tar.subarray(offset + 512, offset + 512 + size);
    longName = null;
    if (type === "L") longName = body.toString("utf8").replace(/\0.*$/s, "");
    else if (type === "x") {
      const match = /\d+ path=([^\n]*)\n/.exec(body.toString("utf8"));
      if (match) longName = match[1];
    } else if ((type === "0" || type === "") && name.endsWith(wantedSuffix)) {
      return Buffer.from(body);
    }
    offset += 512 + Math.ceil(size / 512) * 512;
  }
  throw new Error(`${wantedSuffix} not found in archive`);
}

async function fetchBuffer(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`GET ${url} → ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

/** A Node binary for `target` at this Node's exact version. */
async function nodeBinaryFor(target) {
  if (target === hostTarget()) return readFileSync(process.execPath);

  const version = process.version;
  const cached = join(WORK, "node", version, target, target.startsWith("win") ? "node.exe" : "node");
  if (existsSync(cached)) return readFileSync(cached);

  const base = `https://nodejs.org/dist/${version}`;
  const file = target.startsWith("win") ? `${target}/node.exe` : `node-${version}-${target}.tar.gz`;
  log(`downloading Node ${version} for ${target}`);
  const sums = (await fetchBuffer(`${base}/SHASUMS256.txt`)).toString("utf8");
  const expected = sums.split("\n").map((l) => l.trim().split(/\s+/)).find(([, name]) => name === file)?.[0];
  if (!expected) throw new Error(`${file} is not listed in ${base}/SHASUMS256.txt`);
  const download = await fetchBuffer(`${base}/${file}`);
  const actual = createHash("sha256").update(download).digest("hex");
  if (actual !== expected) throw new Error(`checksum mismatch for ${file}: expected ${expected}, got ${actual}`);

  const binary = target.startsWith("win") ? download : extractFromTar(gunzipSync(download), "/bin/node");
  mkdirSync(dirname(cached), { recursive: true });
  writeFileSync(cached, binary);
  return binary;
}

// ── Assemble ─────────────────────────────────────────────────────────────────

/**
 * A Windows PE image without its Authenticode signature: the security data
 * directory zeroed, the certificate table cut off the end of the file, and the
 * optional header's checksum zeroed (only drivers need it). The same as
 * `signtool remove /s`, without needing the Windows SDK, so a cross-build works
 * too. An image with no signature comes back unchanged.
 * @param {Buffer} image
 * @returns {Buffer}
 */
export function stripAuthenticode(image) {
  if (image.length < 0x40 || image.toString("latin1", 0, 2) !== "MZ") throw new Error("not a PE image (no MZ header)");
  const pe = image.readUInt32LE(0x3c);
  if (pe + 24 > image.length || image.toString("latin1", pe, pe + 4) !== "PE\0\0") throw new Error("not a PE image (no PE signature)");
  const optional = pe + 24;
  const magic = image.readUInt16LE(optional);
  const directories = magic === 0x20b ? optional + 112 : magic === 0x10b ? optional + 96 : -1;
  if (directories < 0) throw new Error(`unknown PE optional header magic 0x${magic.toString(16)}`);
  const security = directories + 4 * 8; // IMAGE_DIRECTORY_ENTRY_SECURITY
  const offset = image.readUInt32LE(security);
  const size = image.readUInt32LE(security + 4);
  if (offset === 0 && size === 0) return image;
  if (offset + size > image.length) throw new Error("the PE certificate table runs past the end of the file");
  // The table is normally the file's tail (8-byte aligned); keep anything after it.
  const out = Buffer.from(offset + size === image.length ? image.subarray(0, offset) : image);
  out.writeUInt32LE(0, security);
  out.writeUInt32LE(0, security + 4);
  out.writeUInt32LE(0, optional + 64); // CheckSum
  return out;
}

const LC_SEGMENT_64 = 0x19;
const LC_CODE_SIGNATURE = 0x1d;
/** Read only by debuggers and profilers; ld can leave each out (-no_function_starts and the like). */
const LC_FUNCTION_STARTS = 0x26;
const LC_DATA_IN_CODE = 0x29;
const LC_SOURCE_VERSION = 0x2a;
const DISPENSABLE_COMMANDS = new Set([LC_FUNCTION_STARTS, LC_DATA_IN_CODE, LC_SOURCE_VERSION]);
/** postject's LC_SEGMENT_64 with its one section (72 + 80). */
const PAYLOAD_SEGMENT_SIZE = 152;
/** codesign's LC_CODE_SIGNATURE, added when the image has none. */
const CODE_SIGNATURE_SIZE = 16;

/**
 * A thin 64-bit Mach-O image with room in its header for the payload's load
 * command and, when it has none, codesign's LC_CODE_SIGNATURE. With too little,
 * LIEF moves the sections but not __thread_bss (dyld refuses the program), or
 * codesign writes over the first section (SIGBUS at run time); nodejs/node#68460.
 * An image with room comes back unchanged. One without loses LC_FUNCTION_STARTS,
 * LC_DATA_IN_CODE and LC_SOURCE_VERSION; every other command keeps its bytes
 * and order, and nothing from the first section on moves.
 * @param {Buffer} image
 * @param {string} [nodeVersion]  For the error when that is still not enough.
 * @returns {Buffer}
 */
export function makeMachoHeaderRoom(image, nodeVersion = process.version) {
  if (image.length < 32) throw new Error("not a Mach-O image (shorter than its header)");
  const magic = image.readUInt32LE(0);
  if (magic === 0xbebafeca || magic === 0xcafebabe) throw new Error("a universal Mach-O image is not supported; expected a thin 64-bit one");
  if (magic !== 0xfeedfacf) throw new Error(`not a 64-bit little-endian Mach-O image (magic 0x${magic.toString(16)})`);
  const ncmds = image.readUInt32LE(16);
  const sizeofcmds = image.readUInt32LE(20);
  const end = 32 + sizeofcmds;
  if (end > image.length) throw new Error("the Mach-O load commands run past the end of the file");

  const commands = [];
  let firstSection = Infinity;
  for (let i = 0, at = 32; i < ncmds; i += 1) {
    if (at + 8 > end) throw new Error("the Mach-O load commands run past their declared size");
    const cmd = image.readUInt32LE(at);
    const size = image.readUInt32LE(at + 4);
    if (size < 8 || at + size > end) throw new Error(`Mach-O load command ${i} runs past the load commands`);
    if (cmd === LC_SEGMENT_64) {
      const nsects = size >= 72 ? image.readUInt32LE(at + 64) : 0;
      if (72 + nsects * 80 > size) throw new Error(`Mach-O segment command ${i} is shorter than its sections`);
      for (let s = 0; s < nsects; s += 1) {
        const offset = image.readUInt32LE(at + 72 + s * 80 + 48);
        if (offset !== 0) firstSection = Math.min(firstSection, offset);
      }
    }
    commands.push({ cmd, start: at, size });
    at += size;
  }
  if (firstSection === Infinity) throw new Error("the Mach-O image has no section with file content");
  if (firstSection < end) throw new Error("a Mach-O section starts inside the load commands");

  const needed = PAYLOAD_SEGMENT_SIZE + (commands.some((c) => c.cmd === LC_CODE_SIGNATURE) ? 0 : CODE_SIGNATURE_SIZE);
  if (firstSection - end >= needed) return image;

  const kept = commands.filter((c) => !DISPENSABLE_COMMANDS.has(c.cmd));
  const keptSize = kept.reduce((n, c) => n + c.size, 0);
  const free = firstSection - (32 + keptSize);
  if (free < needed) {
    throw new Error(
      `Node ${nodeVersion}'s Mac binary has ${free} bytes free in its Mach-O header, even without its debugging load commands; ` +
        `the n-dx payload needs ${needed}. Build with another Node version (https://github.com/nodejs/node/issues/68460).`,
    );
  }
  const out = Buffer.from(image);
  out.fill(0, 32, end);
  let at = 32;
  for (const c of kept) at += image.copy(out, at, c.start, c.start + c.size);
  out.writeUInt32LE(kept.length, 16);
  out.writeUInt32LE(keptSize, 20);
  return out;
}

/** The Node image `target` gets the payload injected into: Mac images go through makeMachoHeaderRoom. */
export function imageForInjection(target, image) {
  return target.startsWith("darwin") ? makeMachoHeaderRoom(image) : image;
}

/** `app` builds n-dx Desktop's sealed copy into `dist-exe/<target>/app/`, after the plain one. */
async function buildTarget(target, blob, { app = false } = {}) {
  const { inject } = (await import("postject")).default;
  const isMac = target.startsWith("darwin");
  const outDir = app ? join(OUT, target, "app") : join(OUT, target);
  const outFile = join(outDir, target.startsWith("win") ? "ndx.exe" : "ndx");
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  const binary = await nodeBinaryFor(target);
  writeFileSync(outFile, target.startsWith("win") ? stripAuthenticode(binary) : binary);
  chmodSync(outFile, 0o755);

  const signHere = isMac && process.platform === "darwin";
  if (signHere) run("codesign", ["--remove-signature", outFile]);
  // After the signature goes, so its LC_CODE_SIGNATURE no longer counts as room.
  const image = readFileSync(outFile);
  const ready = imageForInjection(target, image);
  if (ready !== image) writeFileSync(outFile, ready);
  await inject(outFile, "NODE_SEA_BLOB", blob, {
    sentinelFuse: SEA_FUSE,
    ...(isMac ? { machoSegmentName: "NODE_SEA" } : {}),
  });
  if (signHere) run("codesign", ["--sign", "-", outFile]);
  else if (isMac) log(`${target}: not signed — run \`codesign --sign - ndx\` on a Mac before using it`);

  log(`${target}: ${relative(ROOT, outFile)} (${(statSync(outFile).size / 1e6).toFixed(1)} MB)`);
}

export function parseTargets(argv) {
  const flag = argv.find((a) => a.startsWith("--target="));
  if (!flag) return [hostTarget()];
  const value = flag.slice("--target=".length);
  const targets = value === "all" ? TARGETS : value.split(",").map((t) => t.trim()).filter(Boolean);
  // An empty value (`--target=` from an unset variable) must not build nothing and say done.
  if (targets.length === 0) throw new Error(`--target names no target — expected one or more of: ${TARGETS.join(", ")}, all`);
  for (const t of targets) {
    if (!TARGETS.includes(t)) throw new Error(`unknown target "${t}" — expected one of: ${TARGETS.join(", ")}, all`);
  }
  return targets;
}

async function main(argv) {
  const targets = parseTargets(argv);
  if (!argv.includes("--skip-build")) {
    log("building workspace packages");
    run("pnpm", ["build"]);
  }
  const stageDir = stageInstall();
  log("bundling the rex and hench CLIs");
  await bundleClis(join(stageDir, "node_modules"));
  const payload = packPayload(stageDir);
  const { blob, manifest } = buildBlob(payload);
  writeRuntimeSource(payload, manifest);
  const appBlob = targets.some((t) => t.startsWith("darwin")) ? buildBlob(payload, { sealed: true }).blob : null;
  for (const target of targets) {
    await buildTarget(target, blob);
    if (appBlob && target.startsWith("darwin")) await buildTarget(target, appBlob, { app: true });
  }
  if (targets.includes(hostTarget())) checkHostExecutable(manifest);
  log(`done — n-dx ${manifest.version} on Node ${manifest.node}`);
}

/**
 * Run the executable built for this machine once, from an empty runtime
 * cache, and refuse to say done unless it prints n-dx's version. A Node whose
 * single executables cannot load n-dx (Node 26's `import()` loads only
 * built-ins there) builds a file that fails on every command.
 */
function checkHostExecutable(manifest) {
  const target = hostTarget();
  const exe = join(OUT, target, target.startsWith("win") ? "ndx.exe" : "ndx");
  const cache = join(WORK, "check-cache");
  rmSync(cache, { recursive: true, force: true });
  let printed;
  try {
    printed = execFileSyncCli(exe, ["--version"], {
      cwd: ROOT,
      encoding: "utf-8",
      env: { ...process.env, NDX_EXE_CACHE: cache },
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 180_000,
    }).trim();
  } catch (err) {
    const detail = String(err.stderr ?? err.message).trim().split("\n").slice(-3).join(" | ");
    throw new Error(`${relative(ROOT, exe)} does not run on Node ${manifest.node} (${detail})`);
  } finally {
    rmSync(cache, { recursive: true, force: true });
  }
  if (printed !== manifest.version) throw new Error(`${relative(ROOT, exe)} --version printed "${printed}", expected ${manifest.version}`);
  log(`${target}: runs, n-dx ${printed}`);
}

if (invokedDirectly(import.meta.url)) {
  main(process.argv.slice(2)).catch((err) => {
    process.stderr.write(`build-exe: ${err.message}\n`);
    process.exit(1);
  });
}
