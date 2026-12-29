/**
 * Find the recursive removals in test files that start processes and remove
 * a directory with no retry budget: the shape that fails on Windows with
 * EBUSY when a child has not yet let go of the directory (see
 * tests/temp-dir.mjs). Used by tests/e2e/temp-dir-removal-policy.test.js.
 *
 * STARTS A PROCESS. A file starts a process when it imports `child_process`
 * (either specifier, `import`, `require` or a dynamic `import()`), or imports
 * by relative path a module under a `tests/` directory that does, followed
 * through any number of such modules. Production modules a test imports are
 * not followed: almost every one of them reaches `child_process` somewhere,
 * and a unit test of one rarely runs that path.
 *
 * BARE RECURSIVE REMOVAL. A call to `rm`, `rmSync`, `rmdir` or `rmdirSync`
 * (with or without a receiver: `fs.rmSync`, `fsp.rm`) whose arguments contain
 * `recursive: true` and neither `maxRetries` nor `RM_RETRY`. Only code
 * counts: strings, comments and regex bodies are blanked first
 * ({@link maskNonCode}). Options held in a variable are not read, so
 * `rmSync(dir, OPTS)` is not seen; review covers that.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { maskNonCode } from "./unit-tier-wait-scan.mjs";

/** Extensions a test or helper module can have. */
const SOURCE_EXT = /\.(?:[cm]?[jt]sx?)$/;
/** Directories under a tests root that hold data, not test code. */
const SKIP_DIRS = new Set(["node_modules", "fixtures", "dist", "coverage"]);

const CHILD_PROCESS_RE = /(?:\bfrom\s*|\brequire\s*\(\s*|\bimport\s*\(\s*)["'](?:node:)?child_process["']/;
const RELATIVE_IMPORT_RE = /(?:\bfrom\s*|\brequire\s*\(\s*|\bimport\s*\(\s*|^\s*import\s*)["'](\.{1,2}\/[^"']+)["']/gm;
const REMOVAL_RE = /(?<![\w$])(?:[A-Za-z_$][\w$]*\s*\.\s*)*(?:rm|rmSync|rmdir|rmdirSync)\s*\(/g;

/** The `tests/` roots: the repository's own and each package's. */
export function testRoots(root) {
  const roots = [join(root, "tests")];
  for (const entry of readdirSync(join(root, "packages"), { withFileTypes: true })) {
    const dir = join(root, "packages", entry.name, "tests");
    if (entry.isDirectory() && existsSync(dir)) roots.push(dir);
  }
  return roots;
}

/** Every source file under the test roots, outside fixture and build directories. */
export function testSourceFiles(root) {
  const files = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) walk(join(dir, entry.name));
      } else if (SOURCE_EXT.test(entry.name) && !entry.name.endsWith(".d.ts") && !entry.name.endsWith(".d.mts")) {
        files.push(join(dir, entry.name));
      }
    }
  };
  for (const dir of testRoots(root)) walk(dir);
  return files;
}

/** Resolve a relative import to a file on disk, trying the extensions TypeScript would. */
function resolveImport(fromFile, specifier) {
  const base = resolve(dirname(fromFile), specifier);
  const candidates = [base];
  const stem = base.replace(/\.(?:[cm]?js)$/, "");
  for (const ext of [".ts", ".tsx", ".mts", ".js", ".mjs", ".cjs"]) candidates.push(stem + ext);
  for (const ext of ["/index.ts", "/index.js", "/index.mjs"]) candidates.push(base + ext);
  return candidates.find((path) => existsSync(path) && statSync(path).isFile()) ?? null;
}

/** True when `path` sits under one of `roots`. */
function underRoots(path, roots) {
  return roots.some((dir) => path === dir || path.startsWith(dir + sep));
}

/**
 * The set of files, among `files`, that start a process directly or through a
 * test-directory module they import.
 *
 * @param {string} root repository root
 * @param {string[]} files absolute paths
 * @returns {Set<string>}
 */
export function filesThatStartProcesses(root, files) {
  const roots = testRoots(root);
  const memo = new Map();
  const visit = (file) => {
    if (memo.has(file)) return memo.get(file);
    memo.set(file, false); // a cycle is not evidence either way
    const source = readFileSync(file, "utf8");
    let starts = CHILD_PROCESS_RE.test(source);
    if (!starts) {
      for (const [, specifier] of source.matchAll(RELATIVE_IMPORT_RE)) {
        const target = resolveImport(file, specifier);
        if (target && underRoots(target, roots) && visit(target)) {
          starts = true;
          break;
        }
      }
    }
    memo.set(file, starts);
    return starts;
  };
  return new Set(files.filter(visit));
}

/** Index of the `)` closing the call whose `(` is at `open` in masked code. */
function closeParen(masked, open) {
  let depth = 0;
  for (let i = open; i < masked.length; i++) {
    if (masked[i] === "(") depth++;
    else if (masked[i] === ")" && --depth === 0) return i;
  }
  return -1;
}

/**
 * Every recursive removal in `source` with no retry budget.
 *
 * @param {string} source
 * @returns {{ start: number, open: number, close: number, line: number, callee: string, text: string }[]}
 *   `start` is the callee's first character, `open`/`close` the call's
 *   parentheses, `text` the original call.
 */
export function findBareRecursiveRemovals(source) {
  const masked = maskNonCode(source);
  const found = [];
  for (const match of masked.matchAll(REMOVAL_RE)) {
    // A definition (`function rm(dir)`) never has `recursive: true` among its
    // parameters, so the options test below is what separates calls.
    const start = match.index;
    const open = start + match[0].length - 1;
    const close = closeParen(masked, open);
    if (close === -1) continue;
    const args = masked.slice(open, close + 1);
    if (!/\brecursive\s*:\s*true\b/.test(args)) continue;
    if (/\bmaxRetries\b|\bRM_RETRY\b/.test(args)) continue;
    const line = source.slice(0, start).split("\n").length;
    found.push({ start, open, close, line, callee: match[0].slice(0, -1).replace(/\s+/g, ""), text: source.slice(start, close + 1) });
  }
  return found;
}

/**
 * Every bare recursive removal in a test file that starts a process.
 *
 * @param {string} root repository root
 * @returns {{ file: string, line: number, text: string }[]} `file` is repo-relative with `/` separators
 */
export function findBareRemovalsInSpawningTests(root) {
  const files = testSourceFiles(root);
  const spawning = filesThatStartProcesses(root, files);
  const out = [];
  for (const file of files) {
    if (!spawning.has(file)) continue;
    for (const hit of findBareRecursiveRemovals(readFileSync(file, "utf8"))) {
      out.push({ file: relative(root, file).split(sep).join("/"), line: hit.line, text: hit.text });
    }
  }
  return out;
}
