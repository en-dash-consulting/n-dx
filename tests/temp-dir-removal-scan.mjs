/**
 * Find the recursive removals in test files that start processes and remove
 * a directory with no retry budget: the shape that fails on Windows with
 * EBUSY when a child has not yet let go of the directory (see
 * tests/temp-dir.mjs). Used by tests/e2e/temp-dir-removal-policy.test.js.
 *
 * STARTS A PROCESS. A file starts a process when it imports `child_process`
 * (either specifier, `import`, `require` or a dynamic `import()`); or imports
 * one of the repository's own process wrappers ({@link PROCESS_WRAPPERS}) by
 * name, aliased or not, from a module listed for it, or destructures one from
 * a dynamic `import()` or `require` of that module; or imports by relative
 * path a module under a `tests/` directory that does, followed through any
 * number of such modules. A relative module is matched by the repo-relative
 * path it resolves to, without extension. Type-only imports and names inside
 * comments or strings do not count. Production modules a test imports are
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

const LLM_CLIENT_PUBLIC = ["exec", "execStdout", "execShellCmd", "execCli", "execFileSyncCli", "spawnCli", "spawnTool", "spawnManaged"];
const HENCH_EXEC = ["exec", "execStdout", "execShellCmd", "spawnTool", "spawnManaged"];

/**
 * The repository's own process wrappers, by the module that provides them.
 * `path` is the providing module, repo-relative without extension: a relative
 * import that resolves to it matches. `specifier` is a bare specifier that
 * also matches. tests/e2e/temp-dir-removal-policy.test.js checks that each
 * module really exports each name, so a rename cannot blind the scan.
 */
export const PROCESS_WRAPPERS = Object.freeze([
  { path: "packages/llm-client/src/public", specifier: "@n-dx/llm-client", names: LLM_CLIENT_PUBLIC },
  { path: "packages/llm-client/src/exec", names: [...LLM_CLIENT_PUBLIC, "execFileSyncNoShell"] },
  { path: "packages/core/win-spawn", names: ["execFileSyncCli", "spawnSyncCli", "spawnCli"] },
  { path: "packages/hench/src/process/exec", names: HENCH_EXEC },
  { path: "packages/hench/src/prd/llm-gateway", names: [...HENCH_EXEC, "spawnCli"] },
  { path: "packages/sourcevision/src/util/exec-cli", names: ["execFileSyncCli"] },
  { path: "packages/graview/src/llm-gateway", names: ["execStdout", "spawnCli"] },
]);

/** `import [Default,] { … } from "` and `const { … } = [await] import|require("`, on masked code. */
const NAMED_IMPORT_RE = /\bimport\s+(type\s+)?(?:[\w$]+\s*,\s*)?\{([^}]*)\}\s*from\s*(["'])/g;
const DESTRUCTURE_RE = /\b(?:const|let|var)\s*\{([^}]*)\}\s*=\s*(?:await\s+)?(?:import|require)\s*\(\s*(["'])/g;

/** The specifier whose opening quote is at `quote` in `source`. */
function specifierAt(source, quote) {
  const end = source.indexOf(source[quote], quote + 1);
  return end === -1 ? "" : source.slice(quote + 1, end);
}

/** The {@link PROCESS_WRAPPERS} entry that `specifier`, imported from `file`, names, if any. */
function wrapperModule(root, file, specifier) {
  if (!specifier.startsWith(".")) return PROCESS_WRAPPERS.find((entry) => entry.specifier === specifier);
  const key = relative(root, resolve(dirname(file), specifier)).split(sep).join("/").replace(SOURCE_EXT, "");
  return PROCESS_WRAPPERS.find((entry) => entry.path === key);
}

/**
 * True when `source` imports or destructures a known process wrapper from a
 * module listed for it. Type-only imports, and names in comments or strings,
 * do not count.
 *
 * @param {string} root repository root
 * @param {string} file absolute path of `source`
 * @param {string} source
 */
export function importsProcessWrapper(root, file, source) {
  const masked = maskNonCode(source);
  const hit = (list, quote, localName) => {
    const entry = wrapperModule(root, file, specifierAt(source, quote));
    if (!entry) return false;
    return list.split(",").some((part) => {
      const name = localName(part.trim());
      return name !== null && entry.names.includes(name);
    });
  };
  for (const match of masked.matchAll(NAMED_IMPORT_RE)) {
    if (match[1]) continue; // `import type { … }`
    const quote = match.index + match[0].length - 1;
    // `exec`, `exec as run`; `type ExecResult` is type-only.
    if (hit(match[2], quote, (part) => (/^type\s/.test(part) ? null : part.split(/\s+as\s+/)[0]))) return true;
  }
  for (const match of masked.matchAll(DESTRUCTURE_RE)) {
    const quote = match.index + match[0].length - 1;
    // `exec`, `exec: run`, `exec = fallback`.
    if (hit(match[1], quote, (part) => part.split(/[:=]/)[0].trim())) return true;
  }
  return false;
}

/**
 * The value names a module's source exports: `export function|class|const|let|var NAME`
 * and the non-type names of `export { … }` lists (the exported name, after `as`).
 *
 * @param {string} source
 * @returns {Set<string>}
 */
export function exportedNames(source) {
  const masked = maskNonCode(source);
  const names = new Set();
  for (const m of masked.matchAll(/\bexport\s+(?:async\s+)?(?:function\s*\*?|class|const|let|var)\s+([\w$]+)/g)) names.add(m[1]);
  for (const m of masked.matchAll(/\bexport\s*\{([^}]*)\}/g)) {
    for (const part of m[1].split(",")) {
      const spec = part.trim();
      if (!spec || /^type\s/.test(spec)) continue;
      names.add(spec.split(/\s+as\s+/).pop().trim());
    }
  }
  return names;
}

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
 * The set of files, among `files`, that start a process directly, through a
 * known process wrapper, or through a test-directory module they import.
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
    let starts = CHILD_PROCESS_RE.test(source) || importsProcessWrapper(root, file, source);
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
