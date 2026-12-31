#!/usr/bin/env node
/**
 * Replace the rex and hench CLI entries in an installed `node_modules` with
 * esbuild bundles, so a short command loads a few files instead of hundreds.
 *
 *   node scripts/bundle-clis.mjs <node_modules dir>
 *   node scripts/bundle-clis.mjs --checkout
 *
 * scripts/build-exe.mjs runs it on its staged install; the release workflow
 * runs `--checkout` on its built packages/rex and packages/hench before
 * publishing. It is a release step, never part of `pnpm build`: a hench
 * bundle carries its own copy of rex and llm-client, so in a checkout
 * rebuilding rex alone would leave hench on old rex code. So it refuses a
 * directory that resolves into the checkout's `packages/` unless asked with
 * `--checkout` (`allowCheckout`), meant only for a checkout that is thrown
 * away afterwards.
 *
 * Layout per package:
 *   dist/cli/index.js   the bundled entry, at the path every launcher spawns
 *   dist/bundle/*.js    shared chunks, two levels below the package root like
 *                       every other dist module, so hench's lookups relative to
 *                       its own file (version, package root, rex CLI) still land
 *   dist/**             the original modules, kept: web and sourcevision import
 *                       rex as a library
 *
 * Every `@n-dx/*` package is bundled in; leaving them out gains almost nothing.
 * Both CLIs are built before either is installed, and each is run with
 * `--help` once installed; any failure restores the originals and throws.
 *
 * esbuild resolves from the web package, as in scripts/build-iso-skill.mjs.
 */

import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSyncCli } from "../packages/core/win-spawn.js";
import { invokedDirectly } from "./lib/invoked-directly.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

/** The packages whose `dist/cli/index.js` is bundled. */
export const BUNDLED_CLIS = ["rex", "hench"];

/** Where the shared chunks go, relative to the package's `dist/`. */
export const CHUNK_DIR = "bundle";

/**
 * Defines `require`, `__filename` and `__dirname` for CommonJS dependencies
 * that esbuild converts to ESM. Each chunk gets its own copy, bound to its own
 * file. Aliased imports keep the names free for bundled code.
 */
export const BANNER = [
  'import { createRequire as __ndxCreateRequire } from "node:module";',
  'import { fileURLToPath as __ndxFileURLToPath } from "node:url";',
  'import { dirname as __ndxDirname } from "node:path";',
  "const require = __ndxCreateRequire(import.meta.url);",
  "const __filename = __ndxFileURLToPath(import.meta.url);",
  "const __dirname = __ndxDirname(__filename);",
].join("\n");

function log(message) {
  process.stdout.write(`bundle-clis: ${message}\n`);
}

export function loadEsbuild() {
  // esbuild is a devDependency of @n-dx/web; resolve from there rather than
  // adding a second copy to the tree.
  const require = createRequire(join(ROOT, "packages/web/package.json"));
  try {
    return require("esbuild");
  } catch {
    throw new Error("esbuild not found. Run `pnpm install` at the repo root — it is a devDependency of @n-dx/web.");
  }
}

function isInside(child, parent) {
  const rel = relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !rel.startsWith(sep) && !/^[a-zA-Z]:/.test(rel));
}

/** `dir` resolved, refused when it is in the checkout unless `allowCheckout`. */
function packageDir(dir, allowCheckout) {
  const entry = join(dir, "dist", "cli", "index.js");
  if (!existsSync(entry)) throw new Error(`${relative(process.cwd(), entry) || entry} does not exist`);
  const real = realpathSync(dir);
  if (!allowCheckout && isInside(real, realpathSync(join(ROOT, "packages")))) {
    throw new Error(`refusing to bundle into the checkout: ${dir} resolves to ${real} (only --checkout allows that)`);
  }
  if (existsSync(join(real, "dist", CHUNK_DIR))) {
    throw new Error(`${join(real, "dist", CHUNK_DIR)} already exists; is this install bundled already?`);
  }
  return real;
}

/**
 * esbuild options for one CLI: the entry is written to `<outdir>/<out>.js`
 * and its chunks to `<outdir>/bundle/`.
 */
export function esbuildOptions(entry, outdir, out = "cli/index") {
  return {
    entryPoints: [{ in: entry, out }],
    outdir,
    chunkNames: `${CHUNK_DIR}/[name]-[hash]`,
    bundle: true,
    splitting: true,
    format: "esm",
    platform: "node",
    target: "node22",
    // fsevents is a native, macOS-only optional dependency; it stays a lookup.
    external: ["fsevents"],
    banner: { js: BANNER },
    // Third-party licence comments, collected at the end of each file.
    legalComments: "eof",
    logLevel: "silent",
    write: true,
  };
}

function formatEsbuildError(err) {
  const messages = err?.errors?.length ? err.errors : null;
  if (!messages) return String(err?.message ?? err);
  return messages
    .slice(0, 5)
    .map((m) => (m.location ? `${m.location.file}:${m.location.line}: ${m.text}` : m.text))
    .join("; ");
}

function listJs(dir) {
  return existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".js")) : [];
}

/**
 * @typedef {object} BundleOptions
 * @property {object} [esbuild]
 * @property {boolean} [smoke]  false skips the `--help` run (tests that check it themselves).
 * @property {(m: string) => void} [log]
 * @property {boolean} [allowCheckout]  Let a directory in this checkout's `packages/` be bundled.
 */

/**
 * Bundle each CLI in {@link BUNDLED_CLIS} inside `modulesDir`.
 *
 * @param {string} modulesDir  An installed `node_modules` holding `@n-dx/<name>`.
 * @param {BundleOptions} [opts]
 */
export function bundleClis(modulesDir, opts) {
  return bundlePackages(Object.fromEntries(BUNDLED_CLIS.map((name) => [name, join(modulesDir, "@n-dx", name)])), opts);
}

/** This checkout's package directory for each CLI in {@link BUNDLED_CLIS}. */
export function checkoutPackageDirs() {
  return Object.fromEntries(BUNDLED_CLIS.map((name) => [name, join(ROOT, "packages", name)]));
}

/**
 * Bundle each CLI in {@link BUNDLED_CLIS} in its package directory.
 *
 * @param {Record<string, string>} dirs  The package directory of each CLI, by name.
 * @param {BundleOptions} [opts]
 * @returns {Promise<{ name: string, bytes: number, chunks: number }[]>}
 */
export async function bundlePackages(dirs, { esbuild = loadEsbuild(), smoke = true, log: say = log, allowCheckout = false } = {}) {
  const work = mkdtempSync(join(tmpdir(), "ndx-bundle-clis-"));
  const installed = [];
  try {
    const built = [];
    for (const name of BUNDLED_CLIS) {
      if (!dirs[name]) throw new Error(`no package directory for @n-dx/${name}`);
      const dir = packageDir(dirs[name], allowCheckout);
      const outdir = join(work, name);
      try {
        await esbuild.build(esbuildOptions(join(dir, "dist", "cli", "index.js"), outdir));
      } catch (err) {
        throw new Error(`could not bundle @n-dx/${name}: ${formatEsbuildError(err)}`);
      }
      const entry = join(outdir, "cli", "index.js");
      if (!existsSync(entry)) throw new Error(`could not bundle @n-dx/${name}: esbuild wrote no cli/index.js`);
      built.push({ name, dir, outdir });
    }

    for (const { name, dir, outdir } of built) {
      const target = join(dir, "dist", "cli", "index.js");
      installed.push({ dir, target, original: readFileSync(target) });
      cpSync(join(outdir, CHUNK_DIR), join(dir, "dist", CHUNK_DIR), { recursive: true });
      replaceFile(target, readFileSync(join(outdir, "cli", "index.js")));
      if (smoke) smokeTest(name, target);
    }

    return built.map(({ name, dir }) => {
      const chunks = listJs(join(dir, "dist", CHUNK_DIR));
      const bytes = [join(dir, "dist", "cli", "index.js"), ...chunks.map((c) => join(dir, "dist", CHUNK_DIR, c))]
        .reduce((n, f) => n + statSync(f).size, 0);
      say(`@n-dx/${name}: dist/cli/index.js + ${chunks.length} chunks (${(bytes / 1e6).toFixed(1)} MB)`);
      return { name, bytes, chunks: chunks.length };
    });
  } catch (err) {
    for (const { dir, target, original } of installed.reverse()) {
      replaceFile(target, original);
      rmSync(join(dir, "dist", CHUNK_DIR), { recursive: true, force: true });
    }
    throw err;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/**
 * Give `target` new contents under a new inode. `pnpm deploy` hard-links
 * injected workspace files to the checkout's, so writing in place would
 * rewrite `packages/<name>/dist` too; a rename replaces only this link.
 */
function replaceFile(target, data) {
  const temp = `${target}.bundle-tmp`;
  writeFileSync(temp, data, { mode: statSync(target).mode });
  renameSync(temp, target);
}

/** Run the installed bundle once; a bundle that cannot start must not ship. */
function smokeTest(name, entry) {
  try {
    execFileSyncCli(process.execPath, [entry, "--help"], {
      cwd: dirname(entry),
      stdio: ["ignore", "ignore", "pipe"],
      encoding: "utf8",
      timeout: 60_000,
      windowsHide: true,
    });
  } catch (err) {
    const lines = String(err.stderr || err.message).trim().split("\n");
    // Node ends a crash with a stack and its version; the error line says what broke.
    const detail = lines.find((l) => /^\w*Error\b/.test(l.trim())) ?? lines.at(-1);
    throw new Error(`the @n-dx/${name} bundle does not start (${detail})`);
  }
}

if (invokedDirectly(import.meta.url)) {
  const args = process.argv.slice(2);
  const checkout = args[0] === "--checkout";
  if (args.length !== 1 || (!checkout && args[0].startsWith("-"))) {
    process.stderr.write("usage: node scripts/bundle-clis.mjs <node_modules dir> | --checkout\n");
    process.exit(2);
  }
  const bundling = checkout
    ? bundlePackages(checkoutPackageDirs(), { allowCheckout: true })
    : bundleClis(resolve(args[0]));
  bundling.catch((err) => {
    process.stderr.write(`bundle-clis: ${err.message}\n`);
    process.exit(1);
  });
}
