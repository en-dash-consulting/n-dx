/**
 * A test file that starts a process removes its directories through the
 * retrying helper (tests/temp-dir.mjs: removeTempDir, removeTempDirSync), or
 * spreads its retry budget into the call (`{ ...RM_RETRY, recursive: true }`)
 * when the removal must fail the test. A bare `rmSync(dir, { recursive: true })`
 * meets a child that has not let go of the directory yet: EBUSY on Windows,
 * a red job for a test whose assertions passed (TESTING.md, "Temp-directory
 * removal").
 *
 * The scan is static (tests/temp-dir-removal-scan.mjs says what it sees).
 * Exceptions are keyed by file and the call's text, each with its reason, and
 * the test fails when one no longer matches, so the list can only shrink.
 */
import { describe, it, expect } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  PROCESS_WRAPPERS,
  exportedNames,
  filesThatStartProcesses,
  findBareRecursiveRemovals,
  findBareRemovalsInSpawningTests,
  testSourceFiles,
} from "../temp-dir-removal-scan.mjs";
import { removeTempDirSync } from "../temp-dir.mjs";

const ROOT = join(import.meta.dirname, "../..");

/** `file` → { call text → why it stays bare }. Keep it short. */
const EXCEPTIONS = {
  "packages/hench/tests/integration/plain-move-scratch-cleanup.test.ts": {
    "actual.rmSync(path, { ...options, recursive: true, force: true })":
      "The test's own node:fs mock: it removes the scratch directory for real, then throws the EBUSY the test is about. A retry or a warning would change what the test checks.",
  },
};

describe("temp-directory removal in tests that start processes", () => {
  it("every recursive removal retries or goes through the helper", () => {
    const hits = findBareRemovalsInSpawningTests(ROOT);
    const unexcused = hits.filter((hit) => !EXCEPTIONS[hit.file]?.[hit.text]);
    const lines = unexcused.map((hit) => `${hit.file}:${hit.line}  ${hit.text.replace(/\s+/g, " ")}`);
    expect(lines, "use removeTempDir/removeTempDirSync from tests/temp-dir.mjs, or spread RM_RETRY into the call when the removal must fail the test").toEqual([]);
  });

  it("every exception still matches a bare removal", () => {
    const hits = findBareRemovalsInSpawningTests(ROOT);
    const stale = [];
    for (const [file, calls] of Object.entries(EXCEPTIONS)) {
      for (const [text, reason] of Object.entries(calls)) {
        expect(reason.trim(), `${file}: an exception needs a reason`).not.toBe("");
        if (!hits.some((hit) => hit.file === file && hit.text === text)) stale.push(`${file}: ${text}`);
      }
    }
    expect(stale, "remove exceptions that no longer match").toEqual([]);
  });
});

describe("the scanner", () => {
  it("finds a bare recursive removal, with its line, and passes retried or helper calls", () => {
    const source = [
      'import { rmSync } from "node:fs";',
      "afterEach(() => rmSync(dir, { recursive: true, force: true }));",
      "fs.rmSync(dir, {",
      "  recursive: true,",
      "});",
      "await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });",
      "rmSync(join(dir, '.rex'), { ...RM_RETRY, recursive: true });",
      "removeTempDirSync(dir);",
      "rmSync(file, { force: true });",
      '// rmSync(dir, { recursive: true })',
      'const doc = "rm(dir, { recursive: true })";',
    ].join("\n");
    expect(findBareRecursiveRemovals(source).map((hit) => [hit.line, hit.callee])).toEqual([[2, "rmSync"], [3, "fs.rmSync"]]);
  });

  it("counts a file as starting a process through a test helper it imports", () => {
    const root = mkdtempSync(join(tmpdir(), "temp-dir-scan-"));
    try {
      mkdirSync(join(root, "packages"));
      mkdirSync(join(root, "tests", "helpers"), { recursive: true });
      writeFileSync(join(root, "tests", "helpers", "run.mjs"), 'import { spawnSync } from "node:child_process";\nexport const run = spawnSync;\n');
      writeFileSync(join(root, "tests", "via-helper.test.js"), 'import { run } from "./helpers/run.mjs";\n');
      writeFileSync(join(root, "tests", "direct.test.ts"), 'const cp = require("child_process");\n');
      writeFileSync(join(root, "tests", "none.test.js"), 'import { readFileSync } from "node:fs";\n');
      const files = testSourceFiles(root);
      const starts = [...filesThatStartProcesses(root, files)].map((file) => file.slice(root.length + 1).split("\\").join("/")).sort();
      expect(starts).toEqual(["tests/direct.test.ts", "tests/helpers/run.mjs", "tests/via-helper.test.js"]);
    } finally {
      removeTempDirSync(root);
    }
  });

  it("counts a file as starting a process through a known wrapper, and not through a type or an unrelated exec", () => {
    const root = mkdtempSync(join(tmpdir(), "temp-dir-scan-"));
    try {
      mkdirSync(join(root, "packages", "llm-client", "src"), { recursive: true });
      mkdirSync(join(root, "packages", "llm-client", "tests"), { recursive: true });
      mkdirSync(join(root, "tests", "helpers"), { recursive: true });
      writeFileSync(join(root, "packages", "llm-client", "src", "exec.ts"), "export function exec() {}\n");
      writeFileSync(join(root, "tests", "helpers", "shell.mjs"), "export function exec() {}\n");
      const cases = {
        "tests/named.test.js": 'import { exec } from "@n-dx/llm-client";\n',
        "tests/alias.test.ts": 'import { readFileSync } from "node:fs";\nimport { exec as foundationExec } from "@n-dx/llm-client";\n',
        "tests/multi-line.test.js": 'import {\n  quoteWindowsToken,\n  spawnSyncCli,\n} from "../packages/core/win-spawn.js";\n',
        "tests/dynamic.test.js": 'const { spawnCli: run } = await import("../packages/core/win-spawn.js");\n',
        "packages/llm-client/tests/relative.test.ts": 'import { spawnTool } from "../src/exec.js";\n',
        "tests/type-only.test.ts": 'import type { exec } from "@n-dx/llm-client";\nimport { type spawnCli } from "@n-dx/llm-client";\n',
        "tests/unrelated.test.js": 'import { exec } from "./helpers/shell.mjs";\n',
        "tests/comment.test.js": '// import { exec } from "@n-dx/llm-client";\nconst doc = \'import { exec } from "@n-dx/llm-client"\';\n',
        "tests/other-name.test.js": 'import { getCurrentHead } from "@n-dx/llm-client";\n',
      };
      for (const [rel, source] of Object.entries(cases)) writeFileSync(join(root, rel), source);
      const files = testSourceFiles(root);
      const starts = [...filesThatStartProcesses(root, files)].map((file) => file.slice(root.length + 1).split("\\").join("/")).sort();
      expect(starts).toEqual([
        "packages/llm-client/tests/relative.test.ts",
        "tests/alias.test.ts",
        "tests/dynamic.test.js",
        "tests/multi-line.test.js",
        "tests/named.test.js",
      ]);
    } finally {
      removeTempDirSync(root);
    }
  });

  it("every listed wrapper is exported by the module it is listed for", () => {
    const missing = [];
    for (const { path, names } of PROCESS_WRAPPERS) {
      const file = [".ts", ".js", ".mjs"].map((ext) => join(ROOT, path + ext)).find((candidate) => existsSync(candidate));
      if (!file) {
        missing.push(`${path}: module not found`);
        continue;
      }
      const exported = exportedNames(readFileSync(file, "utf8"));
      for (const name of names) if (!exported.has(name)) missing.push(`${path}: ${name}`);
    }
    expect(missing, "update PROCESS_WRAPPERS in tests/temp-dir-removal-scan.mjs").toEqual([]);
  });

  it("the @n-dx/llm-client entry is the package's import entry point", () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, "packages/llm-client/package.json"), "utf8"));
    const entry = PROCESS_WRAPPERS.find((wrapper) => wrapper.specifier === "@n-dx/llm-client");
    expect(pkg.name).toBe("@n-dx/llm-client");
    expect(pkg.exports["."].import.replace(/^\.\/dist\//, "packages/llm-client/src/").replace(/\.js$/, "")).toBe(entry.path);
  });
});
