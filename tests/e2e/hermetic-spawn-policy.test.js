/**
 * Every root e2e and integration test, and every packages/<pkg>/tests/e2e
 * test outside PACKAGE_E2E_BASELINE, starts our CLIs through the hermetic
 * harness (TESTING.md#hermetic-harness): an allow-listed PATH, a temp home,
 * the fetch recorder. A CLI spawned with the worker's own env reads the
 * developer's home (~/.codex/config.toml, a global `rex` on PATH) and passes
 * or fails by machine.
 *
 * The check is static. A call to a `node:child_process` function that names
 * one of our CLIs (packages/core/cli.js, a package's dist/cli entry, a bin
 * shim, or a same-file constant bound to one), or that sits in a same-file
 * function called with one (`spawnCLI(REX_CLI, …)`), must mention
 * `hermeticEnv(` or `withHarnessEnv(`, directly or through a same-file
 * definition it names (`env: keylessEnv(extra)`, `...opts()`), followed up to
 * three levels.
 *
 * What it cannot see: a CLI path computed at run time and never written as a
 * path (`resolveToolPath(pkgDir)`, `join(ROOT, entry)`, a symlinked shim), a
 * command read from package.json (verify-script-ci-step takes the `verify`
 * script's CI step), and an env helper defined in another module. Following those would need data
 * flow, not text; review covers them. Run against this change's base, the
 * scanner found 36 of the 40 files the change converted; the other four
 * (cli-contract, cli-spawn-boundary, cli-which, cli-cwd-command-search) build
 * the path that way.
 *
 * Exceptions name a file and the reason it cannot use the harness. The test
 * fails when an exception's file no longer has an unharnessed CLI spawn, so
 * the list can only shrink.
 */
import { describe, it, expect } from "vitest";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { callText } from "../../scripts/lib/windows-hide-scan.mjs";
import { maskNonCode } from "../unit-tier-wait-scan.mjs";

const ROOT = join(import.meta.dirname, "../..");
const PACKAGE_E2E_DIRS = readdirSync(join(ROOT, "packages"), { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && existsSync(join(ROOT, "packages", entry.name, "tests/e2e")))
  .map((entry) => `packages/${entry.name}/tests/e2e`);
const SCAN_DIRS = ["tests/e2e", "tests/integration", ...PACKAGE_E2E_DIRS];

/** file → why it starts a CLI outside the harness. Keep it short. */
const EXCEPTIONS = {};

/**
 * Package e2e files that started a CLI outside the harness when the scan was
 * extended to packages/<pkg>/tests/e2e. A follow-up converts them; the list
 * only shrinks, and no file may join it.
 */
const PACKAGE_E2E_BASELINE = [
  "packages/graview/tests/e2e/serve-face.test.ts",
  "packages/hench/tests/e2e/cli-init.test.ts",
  "packages/rex/tests/e2e/add-stdin-hang.test.ts",
  "packages/rex/tests/e2e/cli-hints.test.ts",
  "packages/rex/tests/e2e/cli-init.test.ts",
  "packages/rex/tests/e2e/cli-legacy-layout-notice.test.ts",
  "packages/rex/tests/e2e/cli-migrate-diff.test.ts",
  "packages/rex/tests/e2e/cli-smart-add.test.ts",
  "packages/sourcevision/tests/e2e/cli-analyze-credentials.test.ts",
  "packages/sourcevision/tests/e2e/cli-analyze-manifest-packs.test.ts",
  "packages/sourcevision/tests/e2e/cli-analyze-parse-issues.test.ts",
  "packages/sourcevision/tests/e2e/cli-analyze-php-docroot-routes.test.ts",
  "packages/sourcevision/tests/e2e/cli-analyze-schema-version.test.ts",
  "packages/sourcevision/tests/e2e/cli-analyze-third-party.test.ts",
  "packages/sourcevision/tests/e2e/cli-analyze.test.ts",
  "packages/sourcevision/tests/e2e/cli-legacy-php-estate.test.ts",
  "packages/sourcevision/tests/e2e/cli-pack.test.ts",
  "packages/sourcevision/tests/e2e/cli-serve.test.ts",
  "packages/sourcevision/tests/e2e/cli-workspace-discover.test.ts",
];

/** A literal path to one of our CLIs. */
const CLI_PATH_RE = /core\/cli\.js|["'`]cli\.js["'`]|dist\/cli\/|["'`]dist["'`]\s*,\s*["'`]cli["'`]|bin\/(?:rex|hench|sourcevision)\.js/;
// withSandboxedClaudeConfig is withHarnessEnv's former name, still imported by
// tests/e2e/cli-init.test.js (edited on another open branch).
const HARNESS_RE = /\b(?:hermeticEnv|withHarnessEnv|withSandboxedClaudeConfig)\s*\(/;
const SPAWN_NAMES = new Set(["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"]);
const MAX_DEPTH = 3;

/** `text` with every RegExp metacharacter escaped, for building a pattern from an identifier. */
export function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\/-]/g, "\\$&");
}

/**
 * What the file imports from child_process: `names`, the local names of the
 * spawn functions it imports by name, and `modules`, the local names bound to
 * the module itself by a default or namespace import (`cp.spawnSync(…)`).
 */
function childProcessImports(source) {
  const names = [];
  const modules = [];
  const clauses = /import\s+((?:[A-Za-z_$][\w$]*\s*,?\s*)?(?:\*\s*as\s+[A-Za-z_$][\w$]*|\{[^}]*\})?)\s*from\s*["'](?:node:)?child_process["']/g;
  for (const [, clause] of source.matchAll(clauses)) {
    const named = /\{([^}]*)\}/.exec(clause);
    for (const part of named ? named[1].split(",") : []) {
      const [real, local] = part.trim().split(/\s+as\s+/);
      if (real && SPAWN_NAMES.has(real)) names.push(local ?? real);
    }
    const namespace = /\*\s*as\s+([A-Za-z_$][\w$]*)/.exec(clause);
    if (namespace) modules.push(namespace[1]);
    const fallback = /^([A-Za-z_$][\w$]*)/.exec(clause.trim());
    if (fallback) modules.push(fallback[1]);
  }
  return { names, modules };
}

/** Text of the balanced `open…close` block starting at `index`, skipping strings and comments. */
function balanced(source, index, open, close) {
  let depth = 0;
  let inString = null;
  for (let i = index; i < source.length; i++) {
    const ch = source[i];
    if (inString) {
      if (ch === "\\") i++;
      else if (ch === inString) inString = null;
      continue;
    }
    if (ch === "/" && source[i + 1] === "/") {
      i = source.indexOf("\n", i);
      if (i === -1) break;
      continue;
    }
    if (ch === "/" && source[i + 1] === "*") {
      i = source.indexOf("*/", i + 2) + 1;
      if (i === 0) break;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") inString = ch;
    else if (ch === open) depth++;
    else if (ch === close && --depth === 0) return source.slice(index, i + 1);
  }
  return source.slice(index);
}

/** End of the statement starting at `index`: the first newline or `;` outside brackets. */
function statementEnd(source, index) {
  let depth = 0;
  let end = index;
  for (; end < source.length; end++) {
    const ch = source[end];
    if ("([{".includes(ch)) depth++;
    else if (")]}".includes(ch)) depth--;
    else if ((ch === "\n" || ch === ";") && depth <= 0) break;
  }
  return end;
}

/**
 * Every same-file definition of `name`, as `{ start, end, text }`: function
 * declarations (to the closing brace) and const/let/var statements.
 */
function definitionRanges(source, name) {
  const ranges = [];
  const escaped = escapeRegExp(name);
  for (const m of source.matchAll(new RegExp(`\\bfunction\\s+${escaped}\\s*\\(`, "g"))) {
    const brace = source.indexOf("{", source.indexOf(")", m.index));
    if (brace === -1) continue;
    const text = balanced(source, brace, "{", "}");
    ranges.push({ start: m.index, end: brace + text.length, text });
  }
  for (const m of source.matchAll(new RegExp(`\\b(?:const|let|var)\\s+${escaped}\\s*=`, "g"))) {
    const end = statementEnd(source, m.index + m[0].length);
    ranges.push({ start: m.index, end, text: source.slice(m.index, end) });
  }
  return ranges;
}

const definitionsOf = (source, name) => definitionRanges(source, name).map((r) => r.text);

/**
 * Whether `text`, or a same-file definition it names (to MAX_DEPTH), builds
 * the env through the harness. `source` and `text` are masked code
 * ({@link maskNonCode}), so only identifiers outside strings and comments count.
 */
function reachesHarness(source, text, depth = 0, seen = new Set()) {
  if (HARNESS_RE.test(text)) return true;
  if (depth >= MAX_DEPTH) return false;
  for (const [word] of text.matchAll(/[A-Za-z_$][\w$]*/g)) {
    if (seen.has(word)) continue;
    seen.add(word);
    for (const def of definitionsOf(source, word)) {
      if (reachesHarness(source, def, depth + 1, seen)) return true;
    }
  }
  return false;
}

/** Same-file constants bound to a CLI path, plus CLI_PATH when imported from the e2e helpers. */
function cliIdentifiers(source) {
  const ids = new Set();
  for (const m of source.matchAll(/\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=/g)) {
    if (CLI_PATH_RE.test(source.slice(m.index, statementEnd(source, m.index + m[0].length)))) ids.add(m[1]);
  }
  if (/\bCLI_PATH\b[^;]*from\s*["']\.\/e2e-helpers\.js["']/s.test(source)) ids.add("CLI_PATH");
  return ids;
}

/**
 * The line of every child_process call in `source` that starts one of our
 * CLIs without the harness.
 *
 * @param {string} source
 * @returns {number[]}
 */
export function unharnessedCliSpawns(source) {
  const { names, modules } = childProcessImports(source);
  if (names.length === 0 && modules.length === 0) return [];
  // Calls, definitions and the harness are found in `code`, where string
  // contents and comments are blanked: a word in an argument string ("init")
  // is not a reference to a same-file function of that name. CLI paths are
  // literals, so they are read from `source` at the same offsets.
  const code = maskNonCode(source);
  const ids = cliIdentifiers(source);
  const namesCli = (text) =>
    CLI_PATH_RE.test(text) || [...ids].some((id) => new RegExp(`(?<![\\w$])${escapeRegExp(id)}(?![\\w$])`).test(text));
  /** The call whose `(` ends `match`: its offsets, its source text and its code text. */
  const callAt = (match) => {
    const open = match.index + match[0].length - 1;
    const text = callText(code, open);
    return { index: match.index, text, raw: source.slice(open, open + text.length) };
  };
  const callees = [
    ...names.map(escapeRegExp),
    ...modules.map((m) => `${escapeRegExp(m)}\\s*\\.\\s*(?:${[...SPAWN_NAMES].join("|")})`),
  ];
  const callRe = new RegExp(`(?<![.\\w$])(?:${callees.join("|")})\\s*\\(`, "g");
  const spawns = [...code.matchAll(callRe)].map(callAt);

  // A same-file function that spawns and is called with a CLI path
  // (`spawnCLI(REX_CLI, …)`): its spawns start that CLI.
  const viaParameter = [];
  for (const m of code.matchAll(/\bfunction\s+([A-Za-z_$][\w$]*)\s*\(|\b(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?\(/g)) {
    const name = m[1] ?? m[2];
    const range = definitionRanges(code, name).find((r) => r.start === m.index);
    if (!range || !spawns.some((s) => s.index > range.start && s.index < range.end)) continue;
    const invoked = [...code.matchAll(new RegExp(`(?<![.\\w$])${escapeRegExp(name)}\\s*\\(`, "g"))]
      .some((call) => (call.index < range.start || call.index >= range.end) && namesCli(callAt(call).raw));
    if (invoked) viaParameter.push(range);
  }

  const lines = [];
  for (const { index, text, raw } of spawns) {
    const startsCli = namesCli(raw) || viaParameter.some((r) => index > r.start && index < r.end);
    if (startsCli && !reachesHarness(code, text)) lines.push(source.slice(0, index).split("\n").length);
  }
  return lines;
}

function scannedFiles() {
  const files = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!entry.name.startsWith("fixture")) walk(path);
      } else if (/\.(?:m?js|ts)$/.test(entry.name)) {
        files.push(relative(ROOT, path).split(sep).join("/"));
      }
    }
  };
  for (const dir of SCAN_DIRS) walk(join(ROOT, dir));
  return files;
}

function offenders() {
  const found = {};
  for (const file of scannedFiles()) {
    const lines = unharnessedCliSpawns(readFileSync(join(ROOT, file), "utf-8"));
    if (lines.length > 0) found[file] = lines;
  }
  return found;
}

describe("root e2e and integration tests and package e2e tests start our CLIs through the hermetic harness", () => {
  const found = offenders();

  it("scans every package's e2e directory", () => {
    expect(SCAN_DIRS).toContain("packages/rex/tests/e2e");
    expect(SCAN_DIRS).toContain("packages/sourcevision/tests/e2e");
  });

  it("no file starts a CLI with the worker's own env", () => {
    const unexpected = Object.entries(found)
      .filter(([file]) => !(file in EXCEPTIONS) && !PACKAGE_E2E_BASELINE.includes(file))
      .map(([file, lines]) => `${file}:${lines.join(",")}`);
    expect(
      unexpected,
      "Build the spawn env with hermeticEnv(env, options) or the options with withHarnessEnv(opts), " +
        "from tests/hermetic-harness.mjs (TESTING.md#hermetic-harness). Opt in per spawn with " +
        "{ tools }, { network } or { ambientPath }; never widen the allow-list.",
    ).toEqual([]);
  });

  it("every exception still applies", () => {
    const stale = Object.keys(EXCEPTIONS).filter((file) => !existsSync(join(ROOT, file)) || !(file in found));
    expect(stale, "These files no longer start a CLI outside the harness; remove them from EXCEPTIONS").toEqual([]);
  });

  it("every package e2e baseline file still starts a CLI outside the harness", () => {
    const stale = PACKAGE_E2E_BASELINE.filter((file) => !existsSync(join(ROOT, file)) || !(file in found));
    expect(stale, "These files no longer start a CLI outside the harness; remove them from PACKAGE_E2E_BASELINE").toEqual([]);
  });

  it("every exception gives a reason", () => {
    for (const [file, reason] of Object.entries(EXCEPTIONS)) expect(reason.trim(), file).not.toBe("");
  });
});

describe("the scanner", () => {
  // Split so the scan of this file does not read it as an import.
  const head = 'import { spawnSync, execFileSync as run } from "node:' + 'child_process";\n';

  it("flags a CLI spawn with the worker's env", () => {
    expect(unharnessedCliSpawns(`${head}const CLI = join(ROOT, "packages/core/cli.js");\nspawnSync("node", [CLI, "status"], { env: process.env });\n`)).toEqual([3]);
    expect(unharnessedCliSpawns(`${head}run(process.execPath, [join(ROOT, "packages", pkg, "dist", "cli", "index.js")]);\n`)).toEqual([2]);
  });

  it("accepts the harness on the call or through a same-file helper", () => {
    expect(unharnessedCliSpawns(`${head}spawnSync("node", ["packages/core/cli.js"], { env: hermeticEnv() });\n`)).toEqual([]);
    expect(unharnessedCliSpawns(
      `${head}function base() { return hermeticEnv({ ...process.env }); }\nconst opts = () => ({ env: base() });\nspawnSync("node", ["packages/core/cli.js"], { ...opts() });\n`,
    )).toEqual([]);
  });

  it("follows a CLI path passed to a same-file function that spawns", () => {
    const helper = 'function spawnCLI(cliPath, args) {\n  return spawnSync("node", [cliPath, ...args]);\n}\n';
    expect(unharnessedCliSpawns(`${head}const REX = join(\n  ROOT,\n  "packages/rex/dist/cli/index.js",\n);\n${helper}spawnCLI(REX, ["status"]);\n`)).toEqual([7]);
    expect(unharnessedCliSpawns(`${head}${helper}spawnCLI("/usr/bin/true", []);\n`)).toEqual([]);
  });

  it("ignores spawns of other programs and method calls named like spawns", () => {
    expect(unharnessedCliSpawns(`${head}const CLI = "packages/core/cli.js";\nspawnSync("git", ["init"]);\nre.exec(CLI);\n`)).toEqual([]);
  });

  it("matches identifiers literally, whatever characters they hold", () => {
    expect(escapeRegExp("a.b*c+d?e^f$g{h}i(j)k|l[m]n\\o/p-q")).toBe(
      "a\\.b\\*c\\+d\\?e\\^f\\$g\\{h\\}i\\(j\\)k\\|l\\[m\\]n\\\\o\\/p\\-q",
    );
    const dollar = `${head}const $CLI = "packages/core/cli.js";\nspawnSync("node", [$CLI]);\n`;
    expect(unharnessedCliSpawns(dollar)).toEqual([3]);
  });

  it("does not resolve a word inside a string or comment to a harnessed same-file helper", () => {
    const init = "function init(dir) {\n  return spawnSync(\"node\", [CLI, \"init\", dir], { env: hermeticEnv() });\n}\n";
    const file = `${head}const CLI = "packages/hench/dist/cli/index.js";\n${init}spawnSync("node", [CLI, "init"]); // init\n`;
    expect(unharnessedCliSpawns(file)).toEqual([6]);
    expect(unharnessedCliSpawns(`${head}spawnSync("node", ["packages/core/cli.js", \`\${"init"}\`], { env: process.env });\nfunction init() { return hermeticEnv(); }\n`)).toEqual([2]);
    // Code inside a template's ${…} still counts.
    expect(unharnessedCliSpawns(`${head}const env = () => hermeticEnv();\nspawnSync("node", ["packages/core/cli.js"], JSON.parse(\`{"env": \${env()}}\`));\n`)).toEqual([]);
  });

  it("treats default and namespace imports of child_process as spawn sources", () => {
    const from = ' from "node:' + 'child_process";\n';
    const call = (cp) => `${cp}.spawnSync("node", ["packages/core/cli.js", "status"], { env: process.env });\n`;
    expect(unharnessedCliSpawns(`import cp${from}${call("cp")}`)).toEqual([2]);
    expect(unharnessedCliSpawns(`import * as childProcess${from}${call("childProcess")}`)).toEqual([2]);
    expect(unharnessedCliSpawns(`import cp, { spawn }${from}${call("cp")}spawn("node", ["packages/core/cli.js"]);\n`)).toEqual([2, 3]);
    expect(unharnessedCliSpawns(`import cp${from}cp.spawnSync("node", ["packages/core/cli.js"], { env: hermeticEnv() });\n`)).toEqual([]);
    expect(unharnessedCliSpawns(`import cp${from}cp.spawnSync("git", ["init"]);\nother.cp.spawnSync("node", ["packages/core/cli.js"]);\n`)).toEqual([]);
  });

  it("ignores a file that does not import child_process", () => {
    expect(unharnessedCliSpawns('spawnSync("node", ["packages/core/cli.js"]);\n')).toEqual([]);
  });
});
