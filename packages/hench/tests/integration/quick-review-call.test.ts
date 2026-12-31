import { describe, it, expect, beforeEach, afterEach } from "vitest";

/**
 * The quick reviewers' two contacts with the outside world, against real
 * processes: the diff they are shown (a real git repository) and the call one
 * of them makes (a fake `claude` binary that records what it was given).
 */

import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { collectQuickReviewDiff } from "../../src/agent/analysis/quick-review.js";
import { createQuickReviewer, QUICK_REVIEW_CLAUDE_FLAGS } from "../../src/agent/lifecycle/quick-reviewer-call.js";
import { BOOKKEEPING_PATHS } from "../../src/store/paths.js";

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf-8" });
}

describe("collectQuickReviewDiff", () => {
  let repo: string;

  beforeEach(() => {
    repo = mkdtempSync(join(tmpdir(), "hench-quick-diff-"));
    git(repo, "init", "-q");
    git(repo, "config", "user.email", "t@example.com");
    git(repo, "config", "user.name", "T");
    git(repo, "config", "commit.gpgsign", "false");
    writeFileSync(join(repo, "a.ts"), "export const a = 1;\n");
    writeFileSync(join(repo, "operator-notes.txt"), "mine\n");
    git(repo, "add", "a.ts");
    git(repo, "commit", "-q", "-m", "base");
  });

  afterEach(() => rmSync(repo, { recursive: true, force: true }));

  it("shows a new uncommitted file with its contents, and names test files only", async () => {
    const base = git(repo, "rev-parse", "HEAD").trim();
    writeFileSync(join(repo, "a.ts"), "export const a = 2;\n");
    writeFileSync(join(repo, "b.ts"), "export const b = 'new';\n");
    mkdirSync(join(repo, "tests"));
    writeFileSync(join(repo, "tests", "b.test.ts"), "TEST BODY\n");
    mkdirSync(join(repo, ".hench"));
    writeFileSync(join(repo, ".hench", "state.json"), "{}\n");

    const scope = await collectQuickReviewDiff(repo, base, {
      bookkeepingPaths: BOOKKEEPING_PATHS,
      baselineUntracked: ["operator-notes.txt"],
    });

    expect(scope.files).toEqual(["a.ts", "b.ts"]);
    expect(scope.diff).toContain("+export const a = 2;");
    expect(scope.diff).toContain("+++ b/b.ts");
    expect(scope.diff).toContain("+export const b = 'new';");
    expect(scope.testFiles).toEqual(["tests/b.test.ts"]);
    expect(scope.diff).not.toContain("TEST BODY");
    // The operator's own untracked file and hench's state are not the change.
    expect(scope.diff).not.toContain("operator-notes");
    expect(scope.diff).not.toContain(".hench");
  });

  it("cuts an over-long diff between files and names the ones left out", async () => {
    const base = git(repo, "rev-parse", "HEAD").trim();
    writeFileSync(join(repo, "big.ts"), `${"x".repeat(500)}\n`);
    writeFileSync(join(repo, "small.ts"), "export const s = 1;\n");

    const scope = await collectQuickReviewDiff(repo, base, {
      bookkeepingPaths: BOOKKEEPING_PATHS,
      baselineUntracked: ["operator-notes.txt"],
      limit: 300,
    });

    expect(scope.omittedFiles).toEqual(["big.ts"]);
    expect(scope.files).toEqual(["small.ts"]);
    expect(scope.diff).not.toContain("xxxx");
  });
});

describe("createQuickReviewer (Claude CLI)", () => {
  let dir: string;
  let binary: string;
  let record: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "hench-quick-call-"));
    record = join(dir, "record.json");
    const impl = join(dir, "claude-impl.mjs");
    writeFileSync(impl, `
      import fs from 'node:fs';
      let prompt = '';
      for await (const chunk of process.stdin) prompt += chunk;
      fs.writeFileSync(${JSON.stringify(record)}, JSON.stringify({
        args: process.argv.slice(2), cwd: process.cwd(), cwdEntries: fs.readdirSync(process.cwd()),
        mark: process.env.NDX_QUICK_MARK ?? null, prompt }));
      if (prompt.includes('HANG')) setTimeout(() => {}, 60_000);
      else process.stdout.write(JSON.stringify({ type: 'result', result: '{"findings":[],"summary":"ok"}',
        usage: { input_tokens: 12, output_tokens: 3 } }));
    `);
    if (process.platform === "win32") {
      binary = join(dir, "claude.cmd");
      writeFileSync(binary, `@echo off\r\nnode "${impl}" %*\r\nexit /b %ERRORLEVEL%\r\n`);
    } else {
      binary = join(dir, "claude");
      writeFileSync(binary, `#!/bin/sh\nexec node "${impl}" "$@"\n`);
      chmodSync(binary, 0o755);
    }
  });

  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const reviewer = (extra: { signal?: AbortSignal; timeoutMs?: number } = {}) => createQuickReviewer({
    vendor: "claude",
    llmConfig: { vendor: "claude" },
    cliBinary: binary,
    cliEnv: { PATH: process.env.PATH, ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}), NDX_QUICK_MARK: "trust-checked" },
    model: "claude-opus-5",
    ...extra,
  });

  it("turns off tools, settings, MCP servers and slash commands, in an empty folder", async () => {
    const reply = await reviewer()("review this");
    const seen = JSON.parse(readFileSync(record, "utf-8")) as {
      args: string[]; cwd: string; cwdEntries: string[]; mark: string | null; prompt: string;
    };
    expect(seen.args).toEqual(expect.arrayContaining([...QUICK_REVIEW_CLAUDE_FLAGS]));
    const tools = seen.args.indexOf("--tools");
    expect(seen.args[tools + 1]).toBe("");
    expect(seen.args).toEqual(expect.arrayContaining(["--model", "claude-opus-5", "-p"]));
    expect(seen.cwdEntries).toEqual([]);
    expect(seen.cwd).not.toBe(process.cwd());
    expect(seen.mark).toBe("trust-checked");
    expect(seen.prompt).toBe("review this");
    expect(reply.text).toBe('{"findings":[],"summary":"ok"}');
    expect(reply.tokenUsage).toMatchObject({ input: 12, output: 3 });
  });

  it("stops the call on the run's interrupt", async () => {
    const controller = new AbortController();
    const call = reviewer({ signal: controller.signal })("HANG");
    setTimeout(() => controller.abort(), 300);
    await expect(call).rejects.toThrow(/aborted/);
  });

  it("stops the call at the session time limit", async () => {
    await expect(reviewer({ timeoutMs: 300 })("HANG")).rejects.toThrow(/timed out/);
  });
});
