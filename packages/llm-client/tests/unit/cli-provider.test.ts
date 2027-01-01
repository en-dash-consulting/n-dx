import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeFakeCli } from "../helpers/fake-cli.js";
import { createCliClient } from "../../src/cli-provider.js";
import { ClaudeClientError } from "../../src/types.js";
import type { LLMProvider } from "../../src/provider-interface.js";

/**
 * Load tolerance for wall-clock budgets below.
 *
 * These assertions guard against algorithmic regressions (a quadratic
 * rewrite is orders of magnitude slower), not latency SLAs. Idle-machine
 * numbers flake when the rest of the monorepo suite saturates every core,
 * so the budget is scaled. See TESTING.md "Flake Resistance".
 */
const BUDGET_MULTIPLIER = Number(process.env["NDX_TEST_TIME_MULTIPLIER"] ?? 20);


describe("createCliClient", () => {
  it("creates a client with CLI mode", () => {
    const client = createCliClient({
      claudeConfig: {},
    });

    expect(client.mode).toBe("cli");
  });

  it("uses custom CLI path from config", () => {
    const client = createCliClient({
      claudeConfig: { cli_path: "/custom/claude" },
    });

    expect(client.mode).toBe("cli");
  });

  it("throws ClaudeClientError with not-found reason for missing binary", async () => {
    const client = createCliClient({
      claudeConfig: { cli_path: "/nonexistent/claude-binary-that-does-not-exist" },
      maxRetries: 0,
    });

    await expect(
      client.complete({
        prompt: "test",
        model: "claude-sonnet-4-6",
      }),
    ).rejects.toThrow(ClaudeClientError);

    try {
      await client.complete({
        prompt: "test",
        model: "claude-sonnet-4-6",
      });
    } catch (err) {
      expect(err).toBeInstanceOf(ClaudeClientError);
      const clientErr = err as ClaudeClientError;
      expect(clientErr.reason).toBe("not-found");
      expect(clientErr.retryable).toBe(false);
    }
  });

  it("does not retry not-found errors", async () => {
    const client = createCliClient({
      claudeConfig: { cli_path: "/nonexistent/claude-binary-that-does-not-exist" },
      maxRetries: 3,
    });

    const start = Date.now();
    try {
      await client.complete({
        prompt: "test",
        model: "claude-sonnet-4-6",
      });
    } catch {
      // Expected
    }
    const elapsed = Date.now() - start;

    // Should fail immediately, not wait for retries
    expect(elapsed).toBeLessThan(2000 * BUDGET_MULTIPLIER);
  });
});

describe("createCliClient — stdout error envelope", () => {
  /**
   * Fake `claude` in a fresh temp dir. Drains stdin because the provider writes
   * the prompt there, then emits `stdout` and exits `exitCode`. The fake is a
   * Node script behind a platform shim — a shebang script is unrunnable on
   * Windows (see tests/helpers/fake-cli.ts).
   */
  function makeFakeCli(
    stdout: string,
    exitCode: number,
  ): { dir: string; path: string } {
    const dir = mkdtempSync(join(tmpdir(), "claude-fake-"));
    return {
      dir,
      path: writeFakeCli(dir, { name: "claude", stdout, exitCode, drainStdin: true }),
    };
  }

  it("surfaces JSON stdout error envelope when stderr is empty and exit is non-zero", async () => {
    const envelope = JSON.stringify({
      type: "result",
      is_error: true,
      api_error_status: 429,
      result: "You've hit your limit · resets Apr 23 at 12pm (America/Los_Angeles)",
    });
    const { dir, path } = makeFakeCli(envelope, 1);

    try {
      const client = createCliClient({
        claudeConfig: { cli_path: path },
        maxRetries: 0,
      });
      // Pre-fix: reason would be "unknown" (stderr empty → fallback to
      // "claude exited with code 1" which matches no pattern). Post-fix the
      // stdout envelope is parsed, "HTTP 429" is appended, and classifyStderr
      // picks up the rate-limit. The outer retry loop then wraps it into a
      // terminal rate-limit error when retries are exhausted.
      await expect(
        client.complete({ prompt: "test", model: "claude-sonnet-4-6" }),
      ).rejects.toMatchObject({ reason: "rate-limit" });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("falls back to the exit-code string when stdout has no error envelope", async () => {
    const { dir, path } = makeFakeCli("", 1);

    try {
      const client = createCliClient({
        claudeConfig: { cli_path: path },
        maxRetries: 0,
      });
      await expect(
        client.complete({ prompt: "test", model: "claude-sonnet-4-6" }),
      ).rejects.toMatchObject({
        reason: "unknown",
        message: expect.stringContaining("claude exited with code 1"),
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("extracts text from JSON-array stream form (newer Claude Code CLI)", async () => {
    // Newer Claude Code CLI versions emit --output-format json as a JSON
    // array of stream events ending with a {type:"result", result:"..."} event,
    // not a single envelope. The provider must unwrap the array and pick the
    // result event's `result` field as the assistant text.
    const arrayBody = JSON.stringify([
      { type: "system", subtype: "init", session_id: "abc" },
      { type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "hello" }] } },
      {
        type: "result",
        subtype: "success",
        is_error: false,
        result: "ASSISTANT_PAYLOAD",
        usage: { input_tokens: 12, output_tokens: 7 },
      },
    ]);
    const { dir, path } = makeFakeCli(arrayBody, 0);

    try {
      const client = createCliClient({
        claudeConfig: { cli_path: path },
        maxRetries: 0,
      });
      const result = await client.complete({ prompt: "test", model: "claude-sonnet-4-6" });
      expect(result.text).toBe("ASSISTANT_PAYLOAD");
      expect(result.tokenUsage).toMatchObject({ input: 12, output: 7 });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("reads token usage nested under usage in a single result object (current Claude Code CLI)", async () => {
    // What `claude -p --output-format json` prints today: one object, counts in `usage`.
    // Reading only top-level counts recorded every such call as 0 tokens.
    const body = JSON.stringify({
      type: "result",
      subtype: "success",
      is_error: false,
      result: "SINGLE_RESULT",
      usage: { input_tokens: 1200, output_tokens: 80, cache_read_input_tokens: 300, cache_creation_input_tokens: 45 },
    });
    const { dir, path } = makeFakeCli(body, 0);

    try {
      const client = createCliClient({ claudeConfig: { cli_path: path }, maxRetries: 0 });
      const result = await client.complete({ prompt: "test", model: "claude-haiku-4-5" });
      expect(result.text).toBe("SINGLE_RESULT");
      expect(result.tokenUsage).toEqual({
        input: 1200,
        output: 80,
        cacheReadInput: 300,
        cacheCreationInput: 45,
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("still supports legacy single-envelope JSON form", async () => {
    const envelope = JSON.stringify({
      result: "LEGACY_PAYLOAD",
      input_tokens: 5,
      output_tokens: 9,
    });
    const { dir, path } = makeFakeCli(envelope, 0);

    try {
      const client = createCliClient({
        claudeConfig: { cli_path: path },
        maxRetries: 0,
      });
      const result = await client.complete({ prompt: "test", model: "claude-sonnet-4-6" });
      expect(result.text).toBe("LEGACY_PAYLOAD");
      expect(result.tokenUsage).toMatchObject({ input: 5, output: 9 });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("createCliClient — tokens of failed and retried calls", () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "claude-fake-")); });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  interface Attempt { stdout: string; code: number }

  /** A client on a fake `claude` that plays one attempt per start and repeats the last. */
  function clientFor(attempts: Attempt[], maxRetries = 0) {
    const starts = join(dir, "starts");
    const path = writeFakeCli(dir, {
      name: "claude",
      script: `
        import fs from 'node:fs';
        for await (const _chunk of process.stdin) { /* drain */ }
        fs.appendFileSync(${JSON.stringify(starts)}, 'x');
        const attempts = ${JSON.stringify(attempts)};
        const started = fs.readFileSync(${JSON.stringify(starts)}).length;
        const { stdout, code } = attempts[Math.min(started, attempts.length) - 1];
        fs.writeSync(1, stdout);
        process.exit(code);
      `,
    });
    return {
      client: createCliClient({ claudeConfig: { cli_path: path }, maxRetries, baseDelayMs: 0, onRetry: () => {} }),
      startCount: () => readFileSync(starts, "utf-8").length,
    };
  }

  const event = (fields: Record<string, unknown>): string => JSON.stringify({ type: "result", ...fields });
  const failed = (status: number, result: string, usage?: Record<string, number>): Attempt =>
    ({ stdout: event({ is_error: true, api_error_status: status, result, ...(usage ? { usage } : {}) }), code: 1 });
  const request = { prompt: "test", model: "claude-sonnet-4-6" };
  const failure = async (call: Promise<unknown>): Promise<ClaudeClientError> => {
    const err = await call.then(() => undefined, (e: unknown) => e);
    expect(err).toBeInstanceOf(ClaudeClientError);
    return err as ClaudeClientError;
  };

  it.each(["json", "stream-json"] as const)("puts the usage of a %s error envelope on the error", async (outputFormat) => {
    const attempt = failed(400, "output limit reached", { input_tokens: 9, output_tokens: 32000, cache_read_input_tokens: 5 });
    if (outputFormat === "stream-json") attempt.stdout = `${JSON.stringify({ type: "system" })}\n${attempt.stdout}\n`;
    const err = await failure(clientFor([attempt]).client.complete({ ...request, outputFormat }));
    expect(err).toMatchObject({ message: "output limit reached (HTTP 400)", reason: "unknown", retryable: false });
    expect(err.tokenUsage).toEqual({ input: 9, output: 32000, cacheReadInput: 5 });
  });

  it.each(["json", "stream-json"] as const)("leaves a %s error without usage as it was", async (outputFormat) => {
    const err = await failure(clientFor([failed(400, "bad request")]).client.complete({ ...request, outputFormat }));
    expect(err.message).toBe("bad request (HTTP 400)");
    expect(err.tokenUsage).toBeUndefined();
  });

  it("returns the tokens of every attempt when a retry succeeds", async () => {
    const { client, startCount } = clientFor([
      failed(529, "Overloaded", { input_tokens: 10, output_tokens: 1, cache_read_input_tokens: 3 }),
      failed(529, "Overloaded"),
      { stdout: event({ result: "done", usage: { input_tokens: 20, output_tokens: 2, cache_creation_input_tokens: 4 } }), code: 0 },
    ], 2);
    expect(await client.complete(request)).toEqual({
      text: "done",
      tokenUsage: { input: 30, output: 3, cacheReadInput: 3, cacheCreationInput: 4 },
    });
    expect(startCount()).toBe(3);
  });

  it.each([
    [500, "Internal server error", "Internal server error (HTTP 500)"],
    [429, "slow down", "Claude rate limit exceeded — all 3 attempts failed."],
  ])("carries the tokens of every attempt once when all fail with HTTP %i", async (status, result, message) => {
    const { client, startCount } = clientFor([failed(status, result, { input_tokens: 10, output_tokens: 1 })], 2);
    const err = await failure(client.complete(request));
    expect(err.message).toContain(message);
    expect(err.tokenUsage).toEqual({ input: 30, output: 3 });
    expect(startCount()).toBe(3);
  });

  it("carries the earlier attempts' tokens on a final error that is not retried", async () => {
    const { client, startCount } = clientFor([
      failed(529, "Overloaded", { input_tokens: 10, output_tokens: 1 }),
      failed(401, "Invalid authentication credentials"),
    ], 2);
    const err = await failure(client.complete(request));
    expect(err.reason).toBe("auth");
    expect(err.tokenUsage).toEqual({ input: 10, output: 1 });
    expect(startCount()).toBe(2);
  });
});

describe("createCliClient — LLMProvider interface", () => {
  it("returns an object satisfying the LLMProvider interface", () => {
    const client = createCliClient({ claudeConfig: {} });
    // TypeScript compile-time check: assignment must satisfy LLMProvider
    const provider: LLMProvider = client;
    expect(provider).toBeDefined();
  });

  it("exposes info.vendor as 'claude'", () => {
    const client = createCliClient({ claudeConfig: {} });
    expect(client.info.vendor).toBe("claude");
  });

  it("exposes info.mode as 'cli'", () => {
    const client = createCliClient({ claudeConfig: {} });
    expect(client.info.mode).toBe("cli");
  });

  it("exposes info.capabilities as an array", () => {
    const client = createCliClient({ claudeConfig: {} });
    expect(Array.isArray(client.info.capabilities)).toBe(true);
  });

  it("omits info.model when no model is configured", () => {
    const client = createCliClient({ claudeConfig: {} });
    expect(client.info.model).toBeUndefined();
  });

  it("sets info.model when model is configured", () => {
    const client = createCliClient({
      claudeConfig: { model: "claude-sonnet-4-6" },
    });
    expect(client.info.model).toBe("claude-sonnet-4-6");
  });

  it("does not expose validateAuth (CLI auth cannot be probed)", () => {
    const client = createCliClient({ claudeConfig: {} });
    expect(client.validateAuth).toBeUndefined();
  });

  it("does not expose stream (not implemented)", () => {
    const client = createCliClient({ claudeConfig: {} });
    expect(client.stream).toBeUndefined();
  });
});
