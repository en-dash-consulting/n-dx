"use strict";

/**
 * n-dx standalone executable — the Node SEA entry point.
 *
 * `scripts/build-exe.mjs` injects this file, a manifest and a compressed copy
 * of a production install into a Node binary (Node's Single Executable
 * Application support). The result is one file, `ndx` / `ndx.exe`, that needs
 * no Node.js and no npm on the machine it runs on.
 *
 * ## Why the binary unpacks a runtime instead of running from memory
 *
 * n-dx is many programs, not one: the orchestrator spawns rex, sourcevision,
 * hench and the web server as `process.execPath <script.js> ...args`, and
 * those spawn further children the same way. A SEA can only run its one
 * embedded script, so the install is unpacked once per version into a cache
 * directory and run from there, unchanged, exactly as an npm install would.
 *
 * ## Why this binary also behaves like `node`
 *
 * Inside the executable `process.execPath` is the executable itself, so every
 * `spawn(process.execPath, [script, ...args])` in n-dx comes back here. When
 * the first argument is an existing `.js` / `.mjs` / `.cjs` file, the binary
 * runs that script as `node` would. Anything else is an n-dx command. n-dx
 * never passes Node flags to its own children, so plain `<script> args` is
 * the whole contract.
 *
 * ## Payload format (written by scripts/build-exe.mjs)
 *
 * Asset `manifest.json`: `{ name, version, hash, node, entries }`, where
 * `hash` is the sha256 of the `payload.br` asset and `entries` maps a command
 * name to its script, relative to the runtime root.
 *
 * Asset `payload.br`: brotli of `u32le indexLength | index JSON | file bytes`,
 * where the index is `{ files: [[relPath, size, executable], ...] }` and the
 * file bytes follow in index order.
 *
 * A build for n-dx Desktop's Mac app (`dist-exe/<target>/app/ndx`) has
 * `sealed: true` in its manifest and no payload: it runs only the runtime the
 * app carries.
 *
 * ## Sealed runtime (n-dx Desktop for macOS)
 *
 * Inside `<name>.app/Contents/MacOS/` beside `Contents/Resources/ndx-runtime/`,
 * the runtime is the one the app's packaging unpacked and signed there, at
 * `ndx-runtime/<version>-<hash16>/` with its marker. That one only: the cache
 * and `NDX_EXE_CACHE` are ignored, a missing or different runtime is an error
 * and never a reason to unpack, and Node mode runs only scripts inside it, so
 * every n-dx process the app's hub starts runs code the bundle's signature
 * covers. Nothing here writes to it.
 *
 * Inside each such process, module hooks (`module.registerHooks`, installed
 * before the entry loads) refuse every `import`, `require` and worker whose
 * file is outside the runtime, and every scheme but `file:` and `node:`, with
 * `ERR_NDX_SEALED_OUTSIDE_RUNTIME` ({@link installSealedLoader}). The hooks
 * also see the launcher's own `vm` import of the entry, which is inside the
 * runtime by construction. Hooks are per thread, so `worker_threads.Worker`
 * is wrapped to install them first in every worker. `NDX_SEALED_RUNTIME=1`
 * tells n-dx code it runs sealed (sourcevision then skips the user's pack
 * directory); every child comes back through this launcher, which sets it again.
 *
 * Builtins only: a SEA's embedded script cannot `require` from disk.
 */

const sea = require("node:sea");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { fileURLToPath, pathToFileURL } = require("node:url");
const vm = require("node:vm");
const zlib = require("node:zlib");

const COMPLETE_MARKER = ".ndx-runtime-complete";
const SCRIPT_EXTENSION = /\.(c|m)?js$/i;

/** Executable basenames that run a single tool, busybox-style. */
const TOOL_ALIASES = { rex: "rex", hench: "hench", sourcevision: "sourcevision", sv: "sourcevision" };

function fail(message) {
  process.stderr.write(`n-dx: ${message}\n`);
  process.exit(1);
}

function readManifest() {
  try {
    return JSON.parse(sea.getAsset("manifest.json", "utf8"));
  } catch (err) {
    fail(`this executable is damaged: its manifest cannot be read (${err.message})`);
  }
}

/** The directory name of a runtime, in the cache or in an app bundle. */
function runtimeDirName(manifest) {
  return `${manifest.version}-${manifest.hash.slice(0, 16)}`;
}

/**
 * The app bundle's runtime root (`<name>.app/Contents/Resources/ndx-runtime`)
 * when this executable is `<name>.app/Contents/MacOS/<exe>` on macOS and the
 * bundle has one; null otherwise, and on every other OS.
 * @param {string} execPath
 * @param {{ platform?: string, isDirectory?: (p: string) => boolean }} [opts]
 */
function sealedRuntimeRoot(execPath, opts = {}) {
  if ((opts.platform || process.platform) !== "darwin") return null;
  // Only macOS paths get here, so they are POSIX whatever host runs the check.
  const posix = path.posix;
  const macos = posix.dirname(execPath);
  const contents = posix.dirname(macos);
  if (posix.basename(macos) !== "MacOS" || posix.basename(contents) !== "Contents" || !/\.app$/i.test(posix.basename(posix.dirname(contents)))) return null;
  const root = posix.join(contents, "Resources", "ndx-runtime");
  return (opts.isDirectory || isDirectory)(root) ? root : null;
}

/**
 * The bundle's runtime for this executable, or why it cannot be used. Never
 * unpacks: the bundle is signed, and a runtime that is not the one this
 * executable was built with means the app was changed.
 * @param {{ version: string, hash: string }} manifest
 * @param {string} root
 * @param {{ readFile?: (p: string) => string }} [opts]
 * @returns {{ dir: string } | { error: string }}
 */
function sealedRuntime(manifest, root, opts = {}) {
  // `root` is a macOS path (see sealedRuntimeRoot), so POSIX on any host.
  const dir = path.posix.join(root, runtimeDirName(manifest));
  let marker;
  try {
    marker = (opts.readFile || ((p) => fs.readFileSync(p, "utf8")))(path.posix.join(dir, COMPLETE_MARKER));
  } catch {
    return { error: `the app's n-dx runtime ${dir} is missing` };
  }
  if (marker.trim() !== manifest.hash) return { error: `the app's n-dx runtime ${dir} is not the one this ndx was built with` };
  return { dir };
}

/** Whether `file` is inside `dir`, after following links in both. */
function isInsideReal(file, dir, realpath = fs.realpathSync) {
  let realFile;
  let realDir;
  try {
    realFile = realpath(file);
    realDir = realpath(dir);
  } catch {
    return false;
  }
  const rel = path.relative(realDir, realFile);
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

// ── Sealed loader ─────────────────────────────────────────────────────────────
// Every function from here to the end of the section runs in two places: in
// this launcher, and as source text in each worker's bootstrap
// (sealedWorkerSource), where sealedPrologue defines the names they share. Keep
// them free of any other module-level name.

const SEALED_REFUSAL_CODE = "ERR_NDX_SEALED_OUTSIDE_RUNTIME";

/**
 * Whether the sealed runtime may load `url`: a builtin (`node:`), or a
 * `file:` URL whose real path is inside `runtimeDir`. Any other scheme
 * (`data:`, `http:`, ...) is refused.
 * @param {string} url
 * @param {string} runtimeDir
 * @param {{ realpath?: (p: string) => string }} [opts]
 */
function sealedLoadAllowed(url, runtimeDir, opts = {}) {
  if (typeof url !== "string") return false;
  if (url.startsWith("node:")) return true;
  if (!url.startsWith("file:")) return false;
  let file;
  try {
    file = fileURLToPath(url);
  } catch {
    return false;
  }
  return isInsideReal(file, runtimeDir, opts.realpath);
}

/** The error a refused load throws, naming the file (or the URL when it is not a file). */
function sealedRefusal(url) {
  let what = String(url);
  try {
    if (what.startsWith("file:")) what = fileURLToPath(what);
  } catch {
    // A file: URL that does not convert is named as given.
  }
  const err = new Error(`n-dx Desktop's ndx loads only its own code, not ${what}. Code from elsewhere needs an ndx you installed: start its hub from a terminal and the app joins it.`);
  err.code = SEALED_REFUSAL_CODE;
  return err;
}

/** A Worker's `filename` (path, `file:` string or URL) as a URL string. */
function workerUrl(filename) {
  if (typeof filename !== "string") return String(filename && filename.href ? filename.href : filename);
  // A path; a Windows drive letter looks like a one-letter scheme.
  if (/^[a-z]:[\\/]/i.test(filename) || !/^[a-z][a-z0-9+.-]*:/i.test(filename)) return pathToFileURL(path.resolve(filename)).href;
  return filename;
}

/**
 * Run an `eval` worker's source, after the hooks are in, as CommonJS. A
 * source that is an ES module fails to compile rather than having its static
 * imports load ahead of the hooks.
 */
function runEvalSource(source) {
  const Module = process.getBuiltinModule("node:module");
  const filename = path.join(process.cwd(), "[worker eval]");
  const fn = vm.compileFunction(source, ["exports", "require", "module", "__filename", "__dirname"], { filename });
  const mod = { exports: {} };
  fn.call(mod.exports, mod.exports, Module.createRequire(filename), mod, filename, process.cwd());
}

/**
 * Install the sealed loader on this thread: resolve and load hooks that
 * refuse what {@link sealedLoadAllowed} does not allow, and a
 * `worker_threads.Worker` that starts every worker through the same
 * bootstrap. False, and nothing installed, when this Node has no
 * `module.registerHooks` (before Node 22.15 / 23.5).
 * @param {string} runtimeDir
 */
function installSealedLoader(runtimeDir) {
  const Module = process.getBuiltinModule("node:module");
  if (typeof Module.registerHooks !== "function") return false;
  // Only allowed URLs are remembered: a refusal stays a refusal whatever changes on disk.
  const allowed = new Set();
  const check = (url) => {
    if (allowed.has(url)) return;
    if (!sealedLoadAllowed(url, runtimeDir)) throw sealedRefusal(url);
    allowed.add(url);
  };
  Module.registerHooks({
    resolve(specifier, context, nextResolve) {
      const resolved = nextResolve(specifier, context);
      check(resolved.url);
      return resolved;
    },
    load(url, context, nextLoad) {
      check(url);
      return nextLoad(url, context);
    },
  });
  const threads = process.getBuiltinModule("node:worker_threads");
  const Base = threads.Worker;
  class SealedWorker extends Base {
    constructor(filename, options) {
      super(sealedWorkerSource(filename, options || {}, runtimeDir), { ...(options || {}), eval: true });
    }
  }
  threads.Worker = SealedWorker;
  // `import { Worker } from "node:worker_threads"` reads the ES module's copy.
  Module.syncBuiltinESMExports();
  return true;
}

/** The functions a worker's bootstrap carries as source. */
function sealedLoaderFunctions() {
  return [isInsideReal, sealedLoadAllowed, sealedRefusal, workerUrl, runEvalSource, importFromDisk, installSealedLoader, sealedWorkerSource, sealedLoaderFunctions, sealedPrologue];
}

/** The module-level names the sealed loader's functions use, defined for a worker's bootstrap. */
function sealedPrologue() {
  return [
    'const fs = process.getBuiltinModule("node:fs");',
    'const path = process.getBuiltinModule("node:path");',
    'const vm = process.getBuiltinModule("node:vm");',
    'const { fileURLToPath, pathToFileURL } = process.getBuiltinModule("node:url");',
    `const SEALED_REFUSAL_CODE = ${JSON.stringify(SEALED_REFUSAL_CODE)};`,
  ].join("\n");
}

/**
 * The `eval` source a sealed Worker starts with: it installs the hooks, then
 * runs the worker's own code. A file worker must be inside the runtime and is
 * refused here, in the thread that creates it.
 */
function sealedWorkerSource(filename, options, runtimeDir) {
  let run;
  if (options.eval) {
    run = `runEvalSource(${JSON.stringify(String(filename))});`;
  } else {
    const url = workerUrl(filename);
    if (!sealedLoadAllowed(url, runtimeDir)) throw sealedRefusal(url);
    run = `importFromDisk(${JSON.stringify(url)}).catch((err) => process.nextTick(() => { throw err; }));`;
  }
  return [
    "(() => {",
    sealedPrologue(),
    ...sealedLoaderFunctions().map((fn) => fn.toString()),
    `if (!installSealedLoader(${JSON.stringify(runtimeDir)})) throw new Error("n-dx: this worker's Node has no module.registerHooks; it does not run unsealed");`,
    run,
    "})();",
  ].join("\n");
}

/**
 * Try to load `file` by `import()`, by `require` and from an `eval` worker,
 * and say what each did: the error code, or "loaded". The sealed app's
 * packaging check (`--sealed-load-check`) passes only when all three are
 * refused with ERR_NDX_SEALED_OUTSIDE_RUNTIME.
 * @param {string} file
 * @returns {Promise<{ import: string, require: string, worker: string }>}
 */
async function sealedLoadCheck(file) {
  const Module = require("node:module");
  const outcome = (err) => (err && err.code) || String(err);
  const result = {};
  try {
    await importFromDisk(pathToFileURL(file).href);
    result.import = "loaded";
  } catch (err) {
    result.import = outcome(err);
  }
  try {
    Module.createRequire(path.join(process.cwd(), "[sealed load check]"))(file);
    result.require = "loaded";
  } catch (err) {
    result.require = outcome(err);
  }
  result.worker = await new Promise((resolve) => {
    const source = `const { parentPort } = require("node:worker_threads");
try { require(${JSON.stringify(file)}); parentPort.postMessage("loaded"); } catch (err) { parentPort.postMessage((err && err.code) || String(err)); }`;
    const worker = new (require("node:worker_threads").Worker)(source, { eval: true });
    worker.once("message", (m) => {
      resolve(m);
      worker.terminate();
    });
    worker.once("error", (err) => resolve(outcome(err)));
  });
  return result;
}

/** Where unpacked runtimes live. `NDX_EXE_CACHE` overrides the OS default. */
function cacheRoot() {
  if (process.env.NDX_EXE_CACHE) return path.resolve(process.env.NDX_EXE_CACHE);
  const home = os.homedir();
  if (process.platform === "win32") {
    return path.join(process.env.LOCALAPPDATA || path.join(home, "AppData", "Local"), "n-dx", "runtime");
  }
  if (process.platform === "darwin") return path.join(home, "Library", "Caches", "n-dx", "runtime");
  return path.join(process.env.XDG_CACHE_HOME || path.join(home, ".cache"), "n-dx", "runtime");
}

/**
 * Why the cache root cannot be trusted with code this process will run, or
 * null when it can. On macOS and Linux, a root another user owns, or one that
 * others may write to, would let them plant a runtime that runs as this user
 * (an `NDX_EXE_CACHE` under /tmp, say). Group write is refused only for a group
 * other than the user's own, since a umask of 002 with a per-user group (Ubuntu's
 * default) gives every directory the user makes group write. Windows'
 * per-user LOCALAPPDATA is protected by its ACL instead.
 * @param {string} root
 * @param {{ platform?: string, uid?: number, gid?: number, stat?: (p: string) => { uid: number, gid: number, mode: number, isDirectory(): boolean } }} [opts]
 */
function untrustedCacheRoot(root, opts = {}) {
  const platform = opts.platform || process.platform;
  if (platform === "win32") return null;
  const uid = opts.uid !== undefined ? opts.uid : process.getuid();
  const gid = opts.gid !== undefined ? opts.gid : process.getgid();
  const st = (opts.stat || fs.statSync)(root);
  if (!st.isDirectory()) return `${root} is not a directory`;
  if (st.uid !== uid) return `${root} belongs to another user (uid ${st.uid})`;
  if ((st.mode & 0o002) !== 0 || ((st.mode & 0o020) !== 0 && st.gid !== gid)) return `${root} can be written by other users (mode ${(st.mode & 0o777).toString(8)})`;
  return null;
}

function unpack(payload, targetDir) {
  const data = zlib.brotliDecompressSync(payload);
  const indexLength = data.readUInt32LE(0);
  const index = JSON.parse(data.subarray(4, 4 + indexLength).toString("utf8"));
  let offset = 4 + indexLength;
  const made = new Set();
  for (const [relPath, size, executable] of index.files) {
    const target = path.join(targetDir, relPath);
    // The payload is ours, but a path that escapes the runtime is refused
    // rather than trusted.
    if (path.relative(targetDir, target).startsWith("..")) {
      throw new Error(`payload entry escapes the runtime directory: ${relPath}`);
    }
    const dir = path.dirname(target);
    if (!made.has(dir)) {
      fs.mkdirSync(dir, { recursive: true });
      made.add(dir);
    }
    fs.writeFileSync(target, data.subarray(offset, offset + size), { mode: executable ? 0o755 : 0o644 });
    offset += size;
  }
  if (offset !== data.length) throw new Error("payload is truncated or has trailing bytes");
}

/**
 * Unpack the runtime on first use of this build. Unpacking goes to a sibling
 * directory that is renamed into place, so a concurrent first run, or one
 * interrupted part-way, never leaves a half-written runtime that looks done.
 */
function ensureRuntime(manifest) {
  if (manifest.sealed) fail("this ndx is n-dx Desktop's own and runs only inside the app; install the standalone ndx to use n-dx elsewhere");
  const root = cacheRoot();
  const runtimeDir = path.join(root, runtimeDirName(manifest));
  try {
    fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  } catch (err) {
    fail(`could not create the runtime cache ${root} (${err.code || err.message}) — make it writable, or set NDX_EXE_CACHE to a directory that is`);
  }
  const untrusted = untrustedCacheRoot(root);
  if (untrusted) fail(`refusing to run code from the runtime cache: ${untrusted}. Set NDX_EXE_CACHE to a directory only you can write.`);
  if (fs.existsSync(path.join(runtimeDir, COMPLETE_MARKER))) return runtimeDir;

  const payload = Buffer.from(sea.getRawAsset("payload.br"));
  const actual = createHash("sha256").update(payload).digest("hex");
  if (actual !== manifest.hash) fail("this executable is damaged: its payload checksum does not match");

  if (process.stderr.isTTY) process.stderr.write(`n-dx: unpacking runtime ${manifest.version} to ${runtimeDir} (first run only)\n`);
  const staging = `${runtimeDir}.partial-${process.pid}-${Date.now().toString(36)}`;
  try {
    unpack(payload, staging);
    fs.writeFileSync(path.join(staging, COMPLETE_MARKER), `${manifest.hash}\n`);
    try {
      fs.renameSync(staging, runtimeDir);
    } catch (err) {
      if (fs.existsSync(path.join(runtimeDir, COMPLETE_MARKER))) {
        // Another process finished first; its copy is identical.
        fs.rmSync(staging, { recursive: true, force: true });
      } else {
        // A directory without the marker is an interrupted or tampered unpack.
        fs.rmSync(runtimeDir, { recursive: true, force: true });
        fs.renameSync(staging, runtimeDir);
      }
    }
  } catch (err) {
    fs.rmSync(staging, { recursive: true, force: true });
    fail(`could not unpack the runtime into ${root} (${err.code || err.message}) — make it writable, or set NDX_EXE_CACHE to a directory that is`);
  }
  return runtimeDir;
}

/**
 * `import()` of a file on disk. A plain `import()` in a single executable's
 * script uses the embedder's loader, which from Node 26 loads only built-in
 * modules (ERR_UNKNOWN_BUILTIN_MODULE for a file: URL). A function compiled
 * with the main context's default loader loads files as `node` does, on
 * Node 22 through 26.
 * @param {string} url
 */
function importFromDisk(url) {
  // Node calls the option experimental and warns on every run; that one
  // warning says nothing to an ndx user, so it alone is dropped.
  const emitWarning = process.emitWarning;
  process.emitWarning = function (warning, ...rest) {
    const text = typeof warning === "string" ? warning : warning && warning.message;
    if (typeof text === "string" && text.includes("USE_MAIN_CONTEXT_DEFAULT_LOADER")) return;
    return emitWarning.call(process, warning, ...rest);
  };
  const load = new vm.Script("(url) => import(url)", {
    filename: "ndx-launcher-import.js",
    importModuleDynamically: vm.constants.USE_MAIN_CONTEXT_DEFAULT_LOADER,
  }).runInThisContext();
  return load(url);
}

function isDirectory(p) {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function isFile(p) {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

/** The runtime to run: the app bundle's when there is one, else the cache's. */
function resolveRuntime(manifest) {
  const sealedRoot = sealedRuntimeRoot(process.execPath);
  if (!sealedRoot) return { dir: ensureRuntime(manifest), sealed: false };
  const found = sealedRuntime(manifest, sealedRoot);
  if ("error" in found) fail(`${found.error}. The app has been changed; download n-dx Desktop again.`);
  return { dir: found.dir, sealed: true };
}

/**
 * Seal this process before it loads any n-dx code: the hooks, and the flag
 * n-dx reads. Exits rather than run unhooked on a Node without them.
 */
function sealProcess(runtimeDir) {
  if (!installSealedLoader(runtimeDir)) {
    fail(`this ndx needs Node.js 22.15 or newer (module.registerHooks) to keep code from outside the app out, and runs on ${process.version}. The app has been changed; download n-dx Desktop again.`);
  }
  process.env.NDX_SEALED_RUNTIME = "1";
}

function main() {
  const manifest = readManifest();
  const args = process.argv.slice(2);

  if (args[0] === "--sealed-load-check") {
    // Packaging's proof that the hooks hold (packages/desktop/scripts/sealed-runtime.mjs --check).
    const runtime = resolveRuntime(manifest);
    if (!runtime.sealed) fail("--sealed-load-check runs only in n-dx Desktop's sealed ndx");
    if (!args[1]) fail("--sealed-load-check needs a file");
    sealProcess(runtime.dir);
    sealedLoadCheck(path.resolve(args[1])).then((result) => {
      process.stdout.write(`${JSON.stringify(result)}\n`);
      process.exit(Object.values(result).every((code) => code === SEALED_REFUSAL_CODE) ? 0 : 1);
    });
    return;
  }

  if (args[0] === "--standalone-info") {
    const runtime = resolveRuntime(manifest);
    const info = { version: manifest.version, node: process.version, hash: manifest.hash, executable: process.execPath, runtime: runtime.dir, sealed: runtime.sealed };
    process.stdout.write(`${JSON.stringify(info, null, 2)}\n`);
    return;
  }

  const runtime = resolveRuntime(manifest);
  const runtimeDir = runtime.dir;
  let entry;
  let rest;
  if (args.length > 0 && SCRIPT_EXTENSION.test(args[0]) && isFile(path.resolve(args[0]))) {
    // Node mode: n-dx spawning one of its own scripts through process.execPath.
    entry = path.resolve(args[0]);
    rest = args.slice(1);
    if (runtime.sealed && !isInsideReal(entry, runtimeDir)) {
      fail(`n-dx Desktop's ndx runs only n-dx's own scripts, not ${entry}. Extensions and other scripts need an ndx you installed: start its hub from a terminal and the app joins it.`);
    }
  } else {
    const invokedAs = path.basename(process.execPath).replace(/\.exe$/i, "").toLowerCase();
    entry = path.join(runtimeDir, manifest.entries[TOOL_ALIASES[invokedAs] || "ndx"]);
    rest = args;
  }

  // Read by @n-dx/core to report the install kind and the right upgrade path.
  process.env.NDX_STANDALONE_ROOT = runtimeDir;
  process.env.NDX_STANDALONE_EXE = process.execPath;
  process.argv = [process.execPath, entry, ...rest];
  if (runtime.sealed) sealProcess(runtimeDir);

  importFromDisk(pathToFileURL(entry).href).catch((err) => {
    process.stderr.write(`${err && err.stack ? err.stack : err}\n`);
    process.exit(1);
  });
}

// Outside the executable the file is a module, so tests can unpack what
// scripts/build-exe.mjs packs.
if (sea.isSea()) main();
else {
  module.exports = {
    COMPLETE_MARKER,
    SEALED_REFUSAL_CODE,
    unpack,
    untrustedCacheRoot,
    runtimeDirName,
    sealedRuntimeRoot,
    sealedRuntime,
    isInsideReal,
    sealedLoadAllowed,
    installSealedLoader,
    sealedLoadCheck,
  };
}
