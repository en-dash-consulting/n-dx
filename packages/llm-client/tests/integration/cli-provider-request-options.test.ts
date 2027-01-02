/**
 * Per-call options of the CLI providers: the folder a call runs in, the
 * environment it gets, the execution policy (Codex) and the caller's own stop
 * (signal and time limit). hench's quick reviewers depend on each one: an empty
 * folder, hench's trust-checked environment, Codex's read-only sandbox, and the
 * run's interrupt and session time limit.
 *
 * Integration tier: every case spawns a fake vendor binary, and the stop cases
 * wait on a real process.
 */
import { describe, it, expect } from "vitest";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCliClient } from "../../src/cli-provider.js";
import { createCodexCliClient } from "../../src/codex-cli-provider.js";
import { ClaudeClientError } from "../../src/types.js";
import { DEFAULT_EXECUTION_POLICY } from "../../src/runtime-contract.js";
import { writeFakeCli } from "../helpers/fake-cli.js";

/** A fake `claude` that reports its cwd, one env variable and its argv as the result. */
const ECHO_CLAUDE = `
  for await (const _chunk of process.stdin) { /* drain */ }
  const report = { cwd: process.cwd(), mark: process.env.NDX_TEST_MARK ?? null,
    inherited: process.env.NDX_TEST_INHERITED ?? null, argv: process.argv.slice(2) };
  process.stdout.write(JSON.stringify({ result: JSON.stringify(report) }));
`;

/** A fake that records each start in `starts` and then never finishes on its own. */
function hangingScript(starts: string): string {
  return `
    import fs from 'node:fs';
    fs.appendFileSync(${JSON.stringify(starts)}, 'x');
    setTimeout(() => process.exit(0), 60_000);
  `;
}

async function startCount(path: string): Promise<number> {
  return (await readFile(path, "utf-8").catch(() => "")).length;
}

async function waitForStart(path: string): Promise<void> {
  for (let i = 0; i < 200 && (await startCount(path)) === 0; i++) {
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

describe("Claude CLI provider: per-call options", () => {
  it("runs in request.cwd with request.env in place of its own environment", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ndx-cli-req-"));
    const target = await mkdtemp(join(tmpdir(), "ndx-cli-req-cwd-"));
    process.env.NDX_TEST_INHERITED = "leaked";
    try {
      const binary = writeFakeCli(dir, { name: "claude", script: ECHO_CLAUDE });
      const client = createCliClient({ claudeConfig: { cli_path: binary }, maxRetries: 0 });
      const { text } = await client.complete({
        prompt: "hi",
        model: "claude-sonnet-4-6",
        cwd: target,
        env: { PATH: process.env.PATH, ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}), NDX_TEST_MARK: "given" },
        cliFlags: ["--tools", "", "--strict-mcp-config"],
      });
      const report = JSON.parse(text) as { cwd: string; mark: string | null; inherited: string | null; argv: string[] };
      expect(report.cwd).toBe(realpathSync(target));
      expect(report.mark).toBe("given");
      expect(report.inherited).toBeNull();
      expect(report.argv).toEqual(expect.arrayContaining(["--tools", "", "--strict-mcp-config"]));
    } finally {
      delete process.env.NDX_TEST_INHERITED;
      await rm(dir, { recursive: true, force: true });
      await rm(target, { recursive: true, force: true });
    }
  });

  it("stops the process on request.signal and does not retry", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ndx-cli-req-abort-"));
    const starts = join(dir, "starts");
    try {
      const binary = writeFakeCli(dir, { name: "claude", script: hangingScript(starts) });
      const client = createCliClient({ claudeConfig: { cli_path: binary }, maxRetries: 2, baseDelayMs: 1 });
      const controller = new AbortController();
      const call = client.complete({ prompt: "hi", model: "claude-sonnet-4-6", signal: controller.signal });
      await waitForStart(starts);
      controller.abort();
      const err = await call.catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ClaudeClientError);
      expect((err as ClaudeClientError).message).toMatch(/aborted/);
      expect(await startCount(starts)).toBe(1);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("refuses to start once the signal has fired", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ndx-cli-req-pre-"));
    const starts = join(dir, "starts");
    try {
      const binary = writeFakeCli(dir, { name: "claude", script: hangingScript(starts) });
      const client = createCliClient({ claudeConfig: { cli_path: binary }, maxRetries: 2, baseDelayMs: 1 });
      const controller = new AbortController();
      controller.abort();
      await expect(client.complete({ prompt: "hi", model: "m", signal: controller.signal })).rejects.toThrow(/aborted/);
      expect(await startCount(starts)).toBe(0);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("ends the call at request.timeoutMs as a timeout, without a retry", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ndx-cli-req-timeout-"));
    const starts = join(dir, "starts");
    try {
      const binary = writeFakeCli(dir, { name: "claude", script: hangingScript(starts) });
      const client = createCliClient({ claudeConfig: { cli_path: binary }, maxRetries: 2, baseDelayMs: 1 });
      const err = await client.complete({ prompt: "hi", model: "m", timeoutMs: 300 }).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ClaudeClientError);
      expect((err as ClaudeClientError).reason).toBe("timeout");
      expect(await startCount(starts)).toBe(1);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("Codex CLI provider: per-call options", () => {
  it("runs in request.cwd under request.policy and request.env", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ndx-codex-req-"));
    const target = await mkdtemp(join(tmpdir(), "ndx-codex-req-cwd-"));
    try {
      const binary = writeFakeCli(dir, {
        name: "codex",
        codexConfigRead: {},
        script: `
          import fs from 'node:fs';
          for await (const _chunk of process.stdin) { /* drain */ }
          const args = process.argv.slice(2);
          fs.writeFileSync(args[args.indexOf('-o') + 1],
            JSON.stringify({ cwd: process.cwd(), mark: process.env.NDX_TEST_MARK ?? null, args }));
        `,
      });
      const client = createCodexCliClient({ codexConfig: { cli_path: binary }, maxRetries: 0 });
      const { text } = await client.complete({
        prompt: "hi",
        model: "gpt-test",
        cwd: target,
        env: { PATH: process.env.PATH, ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}), NDX_TEST_MARK: "given" },
        policy: { ...DEFAULT_EXECUTION_POLICY, sandbox: "read-only", writableRoots: [] },
      });
      const report = JSON.parse(text) as { cwd: string; mark: string | null; args: string[] };
      expect(report.cwd).toBe(realpathSync(target));
      expect(report.mark).toBe("given");
      expect(report.args.join(" ")).toMatch(/read-only/);
      expect(report.args.join(" ")).not.toMatch(/workspace-write/);
    } finally {
      await rm(dir, { recursive: true, force: true });
      await rm(target, { recursive: true, force: true });
    }
  });

  it("stops the process on request.signal and does not retry", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ndx-codex-req-abort-"));
    const starts = join(dir, "starts");
    try {
      const binary = writeFakeCli(dir, { name: "codex", codexConfigRead: {}, script: hangingScript(starts) });
      const client = createCodexCliClient({
        codexConfig: { cli_path: binary },
        maxRetries: 2,
        baseDelayMs: 1,
        policy: { ...DEFAULT_EXECUTION_POLICY, sandbox: "read-only", writableRoots: [] },
      });
      const controller = new AbortController();
      const call = client.complete({ prompt: "hi", model: "gpt-test", signal: controller.signal });
      await waitForStart(starts);
      controller.abort();
      await expect(call).rejects.toThrow(/aborted/);
      expect(await startCount(starts)).toBe(1);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("ends the call at request.timeoutMs as a timeout, without a retry", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ndx-codex-req-timeout-"));
    const starts = join(dir, "starts");
    try {
      const binary = writeFakeCli(dir, { name: "codex", codexConfigRead: {}, script: hangingScript(starts) });
      const client = createCodexCliClient({
        codexConfig: { cli_path: binary },
        maxRetries: 2,
        baseDelayMs: 1,
        policy: { ...DEFAULT_EXECUTION_POLICY, sandbox: "read-only", writableRoots: [] },
      });
      const err = await client.complete({ prompt: "hi", model: "gpt-test", timeoutMs: 300 }).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ClaudeClientError);
      expect((err as ClaudeClientError).reason).toBe("timeout");
      expect(await startCount(starts)).toBe(1);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  // npm installs Codex as a script that starts the program, passes signals on and waits for it.
  const STUBBORN = `process.on("SIGTERM", () => {}); setTimeout(() => process.exit(0), 60_000);`;
  it.skipIf(process.platform === "win32").each([
    ["a process", (starts: string) => `${STUBBORN} fs.writeFileSync(${JSON.stringify(starts)}, String(process.pid));`],
    ["what a script started", (starts: string) => `
      import { spawn } from "node:child_process";
      const child = spawn(process.execPath, ["-e", ${JSON.stringify(STUBBORN)} + "console.log(1)"], { stdio: ["ignore", "pipe", "inherit"] });
      child.stdout.once("data", () => fs.writeFileSync(${JSON.stringify(starts)}, String(child.pid)));
      process.on("SIGTERM", () => child.kill("SIGTERM"));
      child.on("exit", () => process.exit(1));`],
  ])("ends %s that ignores the first request to stop", async (_, script) => {
    const dir = await mkdtemp(join(tmpdir(), "ndx-codex-req-stubborn-"));
    const starts = join(dir, "starts");
    try {
      const binary = writeFakeCli(dir, { name: "codex", codexConfigRead: {}, script: `import fs from "node:fs"; ${script(starts)}` });
      const client = createCodexCliClient({
        codexConfig: { cli_path: binary },
        maxRetries: 0,
        policy: { ...DEFAULT_EXECUTION_POLICY, sandbox: "read-only", writableRoots: [] },
      });
      const controller = new AbortController();
      const call = client.complete({ prompt: "hi", model: "gpt-test", signal: controller.signal });
      await waitForStart(starts);
      const pid = Number(await readFile(starts, "utf-8"));
      controller.abort();
      await expect(call).rejects.toThrow(/aborted/);
      expect(() => process.kill(pid, 0)).toThrow(/ESRCH/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 20_000);
});
