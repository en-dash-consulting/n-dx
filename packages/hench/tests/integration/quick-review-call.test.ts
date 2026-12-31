import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

/**
 * The quick reviewers' two contacts with the outside world, against real
 * processes: the diff they are shown (a real git repository) and the call one
 * of them makes (a fake `claude` binary that records what it was given).
 */

import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { QUICK_REVIEW_PROMPT, collectQuickReviewDiff, writeQuickReviewReply } from "../../src/agent/analysis/quick-review.js";
import { createQuickReviewer, QUICK_REVIEW_CLAUDE_FLAGS } from "../../src/agent/lifecycle/quick-reviewer-call.js";
import { defaultRegistry } from "../../src/prd/llm-gateway.js";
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

  afterEach(() => rmSync(repo, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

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

  /** A tracked change, a rename and a new file, collected with whatever config the repository has. */
  async function collectStandardChange(): Promise<Awaited<ReturnType<typeof collectQuickReviewDiff>>> {
    writeFileSync(join(repo, "old.ts"), "export const old = 1;\nexport const keep = 2;\nexport const more = 3;\n");
    git(repo, "add", "old.ts");
    git(repo, "commit", "-q", "-m", "old");
    const base = git(repo, "rev-parse", "HEAD").trim();
    writeFileSync(join(repo, "a.ts"), "export const a = 2;\n");
    git(repo, "mv", "old.ts", "new.ts");
    writeFileSync(join(repo, "b.ts"), "export const b = 'new';\n");
    return collectQuickReviewDiff(repo, base, { bookkeepingPaths: BOOKKEEPING_PATHS, baselineUntracked: ["operator-notes.txt"] });
  }

  it.each([
    ["color.ui=always", [["color.ui", "always"]]],
    ["color.diff=always", [["color.diff", "always"]]],
    ["diff.external", [["diff.external", "false"]]],
    ["diff.noprefix", [["diff.noprefix", "true"]]],
    ["diff.mnemonicPrefix", [["diff.mnemonicPrefix", "true"]]],
    ["diff.relative and diff.submodule=log", [["diff.relative", "true"], ["diff.submodule", "log"]]],
  ])("shows the same diff and names with %s set", async (_label, settings) => {
    const plain = await collectStandardChange();
    git(repo, "reset", "-q", "--hard");
    rmSync(join(repo, "b.ts"));
    git(repo, "reset", "-q", "--hard", "HEAD~1");
    for (const [key, value] of settings) git(repo, "config", key!, value!);

    const configured = await collectStandardChange();
    expect(plain.files).toEqual(["a.ts", "b.ts", "new.ts"]);
    expect(configured).toEqual(plain);
    expect(configured.diff).not.toContain("\u001b[");
    expect(configured.diff).toContain("+++ b/a.ts");
  });

  it("names a changed test file with a space without showing it, and a name with a quote as it is", async () => {
    writeFileSync(join(repo, "my spec.test.ts"), "TEST BODY\n");
    writeFileSync(join(repo, 'say "hi".ts'), "export const hi = 1;\n");
    git(repo, "add", "my spec.test.ts", 'say "hi".ts');
    git(repo, "commit", "-q", "-m", "names");
    const base = git(repo, "rev-parse", "HEAD").trim();
    writeFileSync(join(repo, "my spec.test.ts"), "TEST BODY 2\n");
    writeFileSync(join(repo, 'say "hi".ts'), "export const hi = 2;\n");

    const scope = await collectQuickReviewDiff(repo, base, {
      bookkeepingPaths: BOOKKEEPING_PATHS,
      baselineUntracked: ["operator-notes.txt"],
    });

    expect(scope.testFiles).toEqual(["my spec.test.ts"]);
    expect(scope.diff).not.toContain("TEST BODY");
    expect(scope.files).toEqual(['say "hi".ts']);
    expect(scope.diff).toContain("+export const hi = 2;");
    expect(scope.unreadFiles).toBeUndefined();
  });

  it("in a project in a subfolder, shows a new file with its contents and leaves hench's and rex's files out", async () => {
    const project = join(repo, "app");
    mkdirSync(join(project, ".hench"), { recursive: true });
    mkdirSync(join(project, ".rex"), { recursive: true });
    writeFileSync(join(project, "main.ts"), "export const main = 1;\n");
    git(repo, "add", "app/main.ts");
    git(repo, "commit", "-q", "-m", "app");
    const base = git(repo, "rev-parse", "HEAD").trim();
    writeFileSync(join(project, "main.ts"), "export const main = 2;\n");
    writeFileSync(join(project, "added.ts"), "export const added = 'shown';\n");
    writeFileSync(join(project, ".hench", "state.json"), "{}\n");
    writeFileSync(join(project, ".rex", "execution-log.jsonl"), "{}\n");
    writeFileSync(join(repo, "outside.ts"), "not this project\n");

    const scope = await collectQuickReviewDiff(project, base, {
      bookkeepingPaths: BOOKKEEPING_PATHS,
      baselineUntracked: ["operator-notes.txt"],
    });

    expect(scope.files).toEqual(["app/added.ts", "app/main.ts"]);
    expect(scope.diff).toContain("+export const added = 'shown';");
    expect(scope.diff).toContain("+export const main = 2;");
    expect(scope.diff).not.toContain(".hench");
    expect(scope.diff).not.toContain(".rex");
    expect(scope.diff).not.toContain("outside.ts");
  });
});

describe("writeQuickReviewReply", () => {
  it("saves the reply as it came, beside the report", async () => {
    const henchDir = mkdtempSync(join(tmpdir(), "hench-quick-reply-"));
    try {
      const path = await writeQuickReviewReply(henchDir, "run-1", "reviewer-2", "$ ls\nno report");
      expect(path).toBe(join(henchDir, "reviews", "run-1-quick-reviewer-2.txt"));
      expect(readFileSync(path, "utf-8")).toBe("$ ls\nno report");
    } finally {
      rmSync(henchDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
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
        mark: process.env.NDX_QUICK_MARK ?? null,
        cacheOff: process.env.DISABLE_PROMPT_CACHING ?? null, cache5m: process.env.FORCE_PROMPT_CACHING_5M ?? null, prompt }));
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

  afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

  const cliEnv = { PATH: process.env.PATH, ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}), NDX_QUICK_MARK: "trust-checked" };
  const reviewer = (extra: { signal?: AbortSignal; timeoutMs?: number; platform?: NodeJS.Platform } = {}) => createQuickReviewer({
    vendor: "claude",
    llmConfig: { vendor: "claude" },
    cliBinary: binary,
    cliEnv,
    model: "claude-opus-5",
    ...extra,
  });

  it("passes the trial prompt as the system prompt, only the task and diff as the message, and saves no session", async () => {
    await reviewer()("## Task: T\n\ndiff");
    const seen = JSON.parse(readFileSync(record, "utf-8")) as { args: string[]; prompt: string };
    const system = seen.args.indexOf("--system-prompt");
    expect(system).toBeGreaterThan(-1);
    expect(seen.args[system + 1]).toBe(QUICK_REVIEW_PROMPT);
    expect(seen.args).toContain("--no-session-persistence");
    expect(seen.prompt).toBe("## Task: T\n\ndiff");
  });

  it("on Windows passes the system prompt as a file outside the reviewer's folder", async () => {
    const impl = join(dir, "claude-impl.mjs");
    // Read the file while the call runs: it is removed after.
    writeFileSync(impl, readFileSync(impl, "utf-8").replace(
      "mark: process.env.NDX_QUICK_MARK ?? null,",
      "mark: process.env.NDX_QUICK_MARK ?? null, systemFile: fs.readFileSync(process.argv[process.argv.indexOf('--system-prompt-file') + 1], 'utf-8'),",
    ));
    await reviewer({ platform: "win32" })("message");
    const seen = JSON.parse(readFileSync(record, "utf-8")) as { args: string[]; cwd: string; systemFile: string; cwdEntries: string[] };
    expect(seen.args).not.toContain("--system-prompt");
    expect(seen.systemFile).toBe(QUICK_REVIEW_PROMPT);
    expect(seen.cwdEntries).toEqual([]);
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

  it("turns the prompt cache off for its own call only", async () => {
    const before = { ...cliEnv };
    await reviewer()("review this");
    expect(JSON.parse(readFileSync(record, "utf-8"))).toMatchObject({ cacheOff: "1", cache5m: null });
    expect(cliEnv).toEqual(before);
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

describe("createQuickReviewer (Codex CLI)", () => {
  afterEach(() => vi.restoreAllMocks());

  it("passes the run's environment as it is", async () => {
    const complete = vi.fn().mockResolvedValue({ text: "ok" });
    vi.spyOn(defaultRegistry, "create").mockReturnValue({ complete } as unknown as ReturnType<typeof defaultRegistry.create>);
    const cliEnv = { NDX_QUICK_MARK: "trust-checked" };
    await createQuickReviewer({ vendor: "codex", llmConfig: { vendor: "codex" }, cliBinary: "codex", cliEnv, model: "m" })("review this");
    expect(complete.mock.calls[0]![0].env).toEqual({ NDX_QUICK_MARK: "trust-checked" });
  });
});
