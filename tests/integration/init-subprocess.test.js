/**
 * `ndx init`'s animated UI (packages/core/cli-ink.js) runs its file work in
 * child processes. They must run under n-dx's own Node (process.execPath) and
 * from a script file: the standalone executable has no `node` on PATH and does
 * not run `node -e`.
 */
import { describe, expect, it, afterEach } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { removeTempDirSync } from "../temp-dir.mjs";

const ROOT = join(import.meta.dirname, "../..");
const SCRIPT = join(ROOT, "packages/core/init-subprocess.js");
const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf-8", windowsHide: true });

const dirs = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) removeTempDirSync(dir);
});

describe("init-subprocess.js", () => {
  it("read-model prints the pinned model for the vendor, or null", () => {
    const dir = mkdtempSync(join(tmpdir(), "ndx-init-sub-"));
    dirs.push(dir);
    const config = join(dir, ".n-dx.json");
    writeFileSync(config, JSON.stringify({ llm: { vendor: "claude", claude: { model: "claude-sonnet-5-5" } } }));
    expect(JSON.parse(run("read-model", config, "claude").stdout)).toBe("claude-sonnet-5-5");
    expect(JSON.parse(run("read-model", config, "codex").stdout)).toBeNull();
  });

  it("assistants sets up the surfaces asked for and prints their report as JSON", () => {
    const dir = mkdtempSync(join(tmpdir(), "ndx-init-sub-"));
    dirs.push(dir);
    const res = run("assistants", dir, JSON.stringify({ claude: true, codex: false }), JSON.stringify({}), "claude");
    expect(res.status, res.stderr).toBe(0);
    const data = JSON.parse(res.stdout);
    expect(data.err).toBeUndefined();
    expect(Array.isArray(data.lines)).toBe(true);
    expect(readFileSync(join(dir, "CLAUDE.md"), "utf-8").length).toBeGreaterThan(0);
  });

  it("refuses an unknown command", () => {
    const res = run("nope");
    expect(res.status).toBe(2);
    expect(res.stderr).toContain("unknown command");
  });
});

describe("cli-ink.js", () => {
  const source = readFileSync(join(ROOT, "packages/core/cli-ink.js"), "utf-8");

  it("never spawns `node` from PATH or passes it -e", () => {
    expect(source).not.toMatch(/spawn\w*\(\s*["']node["']/);
    expect(source).not.toContain("--input-type");
    expect(source).not.toMatch(/["']-e["']/);
  });

  it("runs its subprocesses with process.execPath and the script file", () => {
    expect(source).toContain('join(dirname(fileURLToPath(import.meta.url)), "init-subprocess.js")');
    expect(source).toMatch(/spawnAsync\(process\.execPath, \[subprocess, "read-model"/);
    expect(source).toMatch(/spawnAsync\(process\.execPath, \[\s*subprocess, "assistants"/);
  });
});
