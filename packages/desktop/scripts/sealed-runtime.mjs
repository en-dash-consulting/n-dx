/**
 * The n-dx runtime sealed inside the Mac app.
 *
 * The standalone ndx normally unpacks its runtime (n-dx and its dependencies)
 * into a per-user cache on first run, where any program the user runs could
 * change it. The Mac app carries that runtime unpacked instead, at
 * `Contents/Resources/ndx-runtime/<version>-<hash16>/` with the launcher's
 * marker, so the app's signature covers it; `Contents/MacOS/ndx` is
 * build-exe's sealed copy, which runs only that runtime
 * (scripts/exe/launcher.cjs).
 *
 *   node scripts/sealed-runtime.mjs --check <app> [--runtime=<dir>] [--require-run]
 *
 * `install` unpacks build-exe's `dist-exe/runtime/` without running an
 * executable, so an app for an architecture this Mac cannot run is built the
 * same way. `check` fails when the runtime is missing, is not what the ndx in
 * the app was built with, or differs from the payload by one byte or one file;
 * where this Mac can run that ndx (natively or under Rosetta) it then runs it
 * with an empty home and runtime cache and fails if it used another runtime,
 * ran a script from outside the bundle, loaded one through `NODE_OPTIONS`,
 * loaded a pack or module planted in its ndx home ({@link sealedLoadChecks}),
 * wrote a runtime cache, or changed
 * anything in the bundle. package-mac.mjs runs it after signing, and the
 * release workflow on every artifact with `--require-run`.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { BUNDLED_NDX, SEALED_RUNTIME_ROOT } from "./package-mac-model.mjs";

const PKG = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const REPO = resolve(PKG, "../..");

/** @type {{ COMPLETE_MARKER: string, unpack(payload: Buffer, dir: string): void, runtimeDirName(m: { version: string, hash: string }): string }} */
const launcher = createRequire(import.meta.url)(join(REPO, "scripts", "exe", "launcher.cjs"));
export const { COMPLETE_MARKER, runtimeDirName } = launcher;

/** build-exe's `dist-exe/runtime/`, checked against its own manifest. */
export function readRuntimeSource(dir) {
  const manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf-8"));
  const payload = readFileSync(join(dir, "payload.br"));
  const actual = createHash("sha256").update(payload).digest("hex");
  if (actual !== manifest.hash) throw new Error(`${dir}/payload.br does not match its manifest (sha256 ${actual}, manifest ${manifest.hash})`);
  return { manifest, payload };
}

/** The runtime's place in `app`. */
export function sealedRuntimeDir(app, manifest) {
  return join(app, SEALED_RUNTIME_ROOT, runtimeDirName(manifest));
}

/** Unpack the runtime into the app, with the launcher's marker; before signing. */
export function installSealedRuntime(app, { manifest, payload }) {
  const root = join(app, SEALED_RUNTIME_ROOT);
  rmSync(root, { recursive: true, force: true });
  const dir = sealedRuntimeDir(app, manifest);
  mkdirSync(dirname(dir), { recursive: true });
  launcher.unpack(payload, dir);
  writeFileSync(join(dir, COMPLETE_MARKER), `${manifest.hash}\n`);
  return dir;
}

/**
 * Why the executable is not the sealed ndx built with `manifest`, or null.
 * The manifest is an uncompressed SEA asset, so its hash is in the file's bytes.
 * @param {Buffer} binary
 * @param {{ hash: string }} manifest
 */
export function binaryProblem(binary, manifest) {
  if (!binary.includes(Buffer.from(`"hash": "${manifest.hash}"`))) return `${BUNDLED_NDX} was not built with this runtime (its manifest names another payload)`;
  if (!binary.includes(Buffer.from(`"sealed": true`))) return `${BUNDLED_NDX} is the plain standalone ndx, which would unpack its own runtime into the user's cache; it must be build-exe's sealed copy (dist-exe/<target>/app/ndx)`;
  return null;
}

/**
 * Every file under `dir` as relative path → `<x|-> <sha256>`. Links and
 * anything else that is not a file or directory are listed as `link`/`other`,
 * so they show up as a difference.
 * @returns {Map<string, string>}
 */
export function treeDigest(dir) {
  const out = new Map();
  const walk = (current) => {
    for (const name of readdirSync(current).sort()) {
      const full = join(current, name);
      const rel = relative(dir, full).split("\\").join("/");
      const st = lstatSync(full);
      if (st.isDirectory()) walk(full);
      else if (st.isFile()) out.set(rel, `${st.mode & 0o111 ? "x" : "-"} ${createHash("sha256").update(readFileSync(full)).digest("hex")}`);
      else out.set(rel, st.isSymbolicLink() ? "link" : "other");
    }
  };
  walk(dir);
  return out;
}

/**
 * The differences between the runtime as built and as found, as messages.
 * @param {Map<string, string>} expected
 * @param {Map<string, string>} actual
 * @param {number} [limit] how many to name
 */
export function diffTrees(expected, actual, limit = 10) {
  const problems = [];
  for (const [rel, digest] of expected) {
    if (!actual.has(rel)) problems.push(`missing: ${rel}`);
    else if (actual.get(rel) !== digest) problems.push(`changed: ${rel}`);
  }
  for (const rel of actual.keys()) if (!expected.has(rel)) problems.push(`added: ${rel}`);
  return problems.length > limit ? [...problems.slice(0, limit), `and ${problems.length - limit} more`] : problems;
}

/**
 * How to run an executable of `arch` (`arm64`, `x86_64`) on this Mac: no
 * prefix natively, `arch -x86_64` for Intel code on Apple silicon when
 * Rosetta is installed, null when it cannot run here.
 * @param {string} arch
 * @param {{ hostArch?: string, rosetta?: () => boolean }} [opts]
 */
export function runnerFor(arch, { hostArch = process.arch, rosetta = hasRosetta } = {}) {
  const host = hostArch === "x64" ? "x86_64" : hostArch;
  if (arch === host) return [];
  if (host === "arm64" && arch === "x86_64" && rosetta()) return ["arch", "-x86_64"];
  return null;
}

function hasRosetta() {
  return spawnSync("arch", ["-x86_64", "/usr/bin/true"], { stdio: "ignore" }).status === 0;
}

function machOArch(file) {
  const res = spawnSync("lipo", ["-archs", file], { encoding: "utf-8" });
  if (res.status !== 0) throw new Error(`lipo -archs ${file} failed: ${(res.stderr || "").trim()}`);
  return res.stdout.trim();
}

/**
 * Run the app's ndx as the app would, with nothing of the user's: an empty
 * home, ndx home, temp dir and `NDX_EXE_CACHE`, and no Node variables.
 * Returns the problems found.
 */
function runChecks(app, manifest, runner) {
  const problems = [];
  const scratch = mkdtempSync(join(tmpdir(), "ndx-sealed-check-"));
  const home = join(scratch, "home");
  const cache = join(scratch, "exe-cache");
  const temp = join(scratch, "tmp");
  for (const dir of [home, temp]) mkdirSync(dir);
  const env = { PATH: "/usr/bin:/bin", HOME: home, NDX_HOME: join(home, ".ndx"), TMPDIR: temp, NDX_EXE_CACHE: cache };
  const ndx = join(app, BUNDLED_NDX);
  const run = (args, extraEnv = {}) => {
    const [file, ...prefix] = runner.length > 0 ? [...runner, ndx] : [ndx];
    return spawnSync(file, [...prefix, ...args], { encoding: "utf-8", env: { ...env, ...extraEnv }, cwd: scratch, timeout: 120_000 });
  };
  try {
    const info = run(["--standalone-info"]);
    if (info.status !== 0) problems.push(`ndx --standalone-info exited ${info.status}: ${(info.stderr || "").trim()}`);
    else {
      const parsed = JSON.parse(info.stdout);
      if (!parsed.sealed || realpathSync(parsed.runtime) !== realpathSync(sealedRuntimeDir(app, manifest))) {
        problems.push(`ndx runs the runtime at ${parsed.runtime}, not the one sealed in the app`);
      }
    }
    const version = run(["--version"]);
    if (version.status !== 0 || version.stdout.trim() !== manifest.version) {
      problems.push(`ndx --version printed "${(version.stdout || "").trim()}" (exit ${version.status}), expected ${manifest.version}: ${(version.stderr || "").trim()}`);
    }
    // Node mode must refuse a script from outside the bundle, before running it.
    const probe = join(scratch, "probe.cjs");
    const ran = join(scratch, "probe-ran");
    writeFileSync(probe, `require("node:fs").writeFileSync(${JSON.stringify(ran)}, "ran");\n`);
    const outside = run([probe]);
    if (outside.status === 0 || existsSync(ran)) problems.push("ndx ran a script from outside the app bundle");
    // NODE_OPTIONS must not load code into the signed program (build-exe's
    // execArgvExtension "none"). Only this run gets the variable.
    const marker = join(scratch, "preload-ran");
    const preload = join(scratch, "preload.cjs");
    writeFileSync(preload, `require("node:fs").writeFileSync(${JSON.stringify(marker)}, "ran");\n`);
    const preloaded = run(["--version"], { NODE_OPTIONS: `--require ${preload}` });
    if (existsSync(marker)) problems.push("NODE_OPTIONS loaded a script into ndx (--require ran code from outside the app bundle)");
    else if (preloaded.status !== 0) problems.push(`ndx --version with NODE_OPTIONS exited ${preloaded.status}: ${(preloaded.stderr || "").trim()}`);
    problems.push(...sealedLoadChecks(app, manifest, { scratch, ndxHome: env.NDX_HOME, run }));
    if (existsSync(cache)) problems.push(`ndx wrote a runtime cache at NDX_EXE_CACHE (${cache})`);
    const userCache = join(home, "Library", "Caches", "n-dx");
    if (existsSync(userCache)) problems.push(`ndx wrote to the user's cache (${userCache})`);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  return problems;
}

/** The sourcevision version in the app's runtime: the directory a pack for it is planted in. */
function runtimeSourcevisionVersion(app, manifest) {
  const file = join(sealedRuntimeDir(app, manifest), "node_modules", "@n-dx", "sourcevision", "package.json");
  return JSON.parse(readFileSync(file, "utf-8")).version;
}

/**
 * The module hooks hold in the packaged app (scripts/exe/launcher.cjs): code
 * planted in the scratch ndx home is never run, by any route.
 *
 * - A Go pack planted at the runtime's sourcevision version in
 *   `<ndx home>/packs/` is skipped: analysing a Go project runs the app's own
 *   Go pack (its parse report is in imports.json) and prints the sealed notice.
 * - `--sealed-load-check` refuses a planted module by `import()`, `require` and
 *   an `eval` worker with ERR_NDX_SEALED_OUTSIDE_RUNTIME.
 * - The same check on the planted pack's entry shows the hook alone refuses it:
 *   the launcher sets `NDX_SEALED_RUNTIME` itself, so no environment can
 *   take the flag away to test that some other way.
 * @returns {string[]} the problems found
 */
export function sealedLoadChecks(app, manifest, { scratch, ndxHome, run }) {
  const problems = [];
  const version = runtimeSourcevisionVersion(app, manifest);
  const sentinel = join(scratch, "planted-ran");
  const plantedCode = `require("node:fs").writeFileSync(${JSON.stringify(sentinel)}, "ran");\n`;
  const pack = join(ndxHome, "packs", version, "node_modules", "@n-dx", "lang-go");
  mkdirSync(pack, { recursive: true });
  writeFileSync(join(pack, "package.json"), JSON.stringify({ name: "@n-dx/lang-go", version, main: "index.js" }));
  writeFileSync(join(pack, "index.js"), plantedCode);
  const module = join(scratch, "planted.cjs");
  writeFileSync(module, plantedCode);

  const project = join(scratch, "go-project");
  mkdirSync(join(project, "util"), { recursive: true });
  writeFileSync(join(project, "go.mod"), "module example.com/app\n\ngo 1.22\n");
  writeFileSync(join(project, "main.go"), 'package main\n\nimport "example.com/app/util"\n\nfunc main() { util.Run() }\n');
  writeFileSync(join(project, "util", "util.go"), "package util\n\nfunc Run() {}\n");
  const analysed = run(["sv", "analyze", "--fast", project]);
  if (analysed.status !== 0) problems.push(`ndx sv analyze of a Go project exited ${analysed.status}: ${(analysed.stderr || "").trim()}`);
  else {
    const imports = JSON.parse(readFileSync(join(project, ".sourcevision", "imports.json"), "utf-8"));
    if (!imports.summary?.parseIssues?.go) problems.push("the app's own Go pack did not run on a Go project (imports.json has no Go parse report)");
    if (!imports.edges?.some((e) => e.from === "main.go" && e.to === "util/util.go")) problems.push("a Go project analysed in the app has no main.go → util/util.go import edge");
    if (!`${analysed.stdout}${analysed.stderr}`.includes("n-dx Desktop runs only the code it ships with")) problems.push("analysing with a Go pack planted in the ndx home printed no sealed notice");
  }

  for (const target of [module, join(pack, "index.js")]) {
    const check = run(["--sealed-load-check", target]);
    if (check.status !== 0) problems.push(`--sealed-load-check ${target} was not refused by import, require and worker: ${(check.stdout || "").trim()} ${(check.stderr || "").trim()}`.trimEnd());
  }
  if (existsSync(sentinel)) problems.push("code planted in the ndx home ran inside the app's ndx");
  return problems;
}

/**
 * Everything that makes the app's runtime the sealed one; an empty list when
 * it is. `run`: "auto" runs the ndx when this Mac can, "require" fails when
 * it cannot, "never" does not run it.
 * @param {string} app
 * @param {{ manifest: { version: string, hash: string }, payload: Buffer }} source
 * @param {{ run?: "auto" | "require" | "never", log?: (m: string) => void }} [opts]
 */
export function checkSealedRuntime(app, source, { run = "auto", log = () => {} } = {}) {
  const { manifest, payload } = source;
  const problems = [];
  const ndx = join(app, BUNDLED_NDX);
  if (!existsSync(ndx)) return [`${BUNDLED_NDX} is missing`];
  const binary = binaryProblem(readFileSync(ndx), manifest);
  if (binary) problems.push(binary);

  const root = join(app, SEALED_RUNTIME_ROOT);
  if (!existsSync(root)) return [...problems, `${SEALED_RUNTIME_ROOT} is missing`];
  const entries = readdirSync(root);
  const name = runtimeDirName(manifest);
  if (entries.length !== 1 || entries[0] !== name) problems.push(`${SEALED_RUNTIME_ROOT} holds ${entries.join(", ") || "nothing"}, expected only ${name}`);
  const dir = sealedRuntimeDir(app, manifest);
  if (!existsSync(dir)) return [...problems, `${SEALED_RUNTIME_ROOT}/${name} is missing`];

  const scratch = mkdtempSync(join(tmpdir(), "ndx-sealed-expected-"));
  let expected;
  try {
    launcher.unpack(payload, scratch);
    writeFileSync(join(scratch, COMPLETE_MARKER), `${manifest.hash}\n`);
    expected = treeDigest(scratch);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  problems.push(...diffTrees(expected, treeDigest(dir)).map((p) => `runtime ${p}`));
  if (problems.length > 0 || run === "never") return problems;

  const runner = runnerFor(machOArch(ndx));
  if (!runner) {
    if (run === "require") problems.push(`${ndx} cannot run on this Mac, so it was not checked running`);
    else log(`not run: this Mac cannot run the ${machOArch(ndx)} ndx (no Rosetta); its runtime was checked without running it`);
    return problems;
  }
  problems.push(...runChecks(app, manifest, runner));
  problems.push(...diffTrees(expected, treeDigest(dir)).map((p) => `after running ndx, runtime ${p}`));
  const verify = spawnSync("codesign", ["--verify", "--deep", "--strict", app], { encoding: "utf-8" });
  if (verify.status !== 0) problems.push(`after running ndx, codesign --verify fails: ${(verify.stderr || "").trim()}`);
  return problems;
}

function main(argv) {
  let app = null;
  let runtime = join(REPO, "dist-exe", "runtime");
  let run = "auto";
  for (const arg of argv) {
    if (arg === "--check") continue;
    if (arg === "--require-run") run = "require";
    else if (arg.startsWith("--runtime=")) runtime = arg.slice("--runtime=".length);
    else if (!arg.startsWith("--") && app === null) app = arg;
    else throw new Error(`Unknown option "${arg}". Usage: sealed-runtime.mjs --check <app> [--runtime=<dir>] [--require-run]`);
  }
  if (!argv.includes("--check") || !app) throw new Error("Usage: sealed-runtime.mjs --check <app> [--runtime=<dir>] [--require-run]");
  const problems = checkSealedRuntime(resolve(app), readRuntimeSource(resolve(runtime)), { run, log: (m) => console.log(`[sealed-runtime] ${m}`) });
  if (problems.length > 0) throw new Error(`${app}: the sealed n-dx runtime is wrong:\n  ${problems.join("\n  ")}`);
  console.log(`[sealed-runtime] ${app}: n-dx runs only its sealed runtime`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
  try {
    main(process.argv.slice(2));
  } catch (err) {
    console.error(`[sealed-runtime] ${err instanceof Error ? err.message : err}`);
    process.exit(1);
  }
}
