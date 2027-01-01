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
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { existsSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCliClient } from "../../src/cli-provider.js";
import { createCodexCliClient } from "../../src/codex-cli-provider.js";
import { ClaudeClientError } from "../../src/types.js";
import { DEFAULT_EXECUTION_POLICY } from "../../src/runtime-contract.js";
import { spawnCli } from "../../src/exec.js";
import { writeFakeCli } from "../helpers/fake-cli.js";

// The real spawnCli, wrapped so a test can hold its return: see limitFromReady.
vi.mock("../../src/exec.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/exec.js")>();
  return { ...actual, spawnCli: vi.fn(actual.spawnCli) };
});

// A guard against hangs only. The forced stops take 2-4 s by design, too near
// the 5 s default for a busy machine; past LIVE_MS the assertions still decide.
vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

const REMOVE ={ recursive: true, force: true, maxRetries: 10, retryDelay: 100 };

/**
 * Make the vendor run's spawn return only once the fake has written `ready`.
 * The provider arms its time limit after the spawn returns, so the limit counts
 * from a child that is up, however long this machine took to start it.
 */
async function limitFromReady(ready: string): Promise<void> {
  const { spawnCli: spawnReal } = await vi.importActual<typeof import("../../src/exec.js")>("../../src/exec.js");
  vi.mocked(spawnCli).mockImplementation((binary, args, opts) => {
    const child = spawnReal(binary, args, opts);
    if (args[0] === "exec" || args[0] === "-p") {
      const pause = new Int32Array(new SharedArrayBuffer(4));
      for (let i = 0; i < 6_000 && !existsSync(ready); i++) Atomics.wait(pause, 0, 0, 10);
    }
    return child;
  });
}

afterEach(async () => {
  const { spawnCli: spawnReal } = await vi.importActual<typeof import("../../src/exec.js")>("../../src/exec.js");
  vi.mocked(spawnCli).mockImplementation(spawnReal);
});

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
      await rm(dir, REMOVE);
      await rm(target, REMOVE);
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
      await rm(dir, REMOVE);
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
      await rm(dir, REMOVE);
    }
  });

  it("ends the call at request.timeoutMs as a timeout, without a retry", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ndx-cli-req-timeout-"));
    const starts = join(dir, "starts");
    try {
      const binary = writeFakeCli(dir, { name: "claude", script: hangingScript(starts) });
      const client = createCliClient({ claudeConfig: { cli_path: binary }, maxRetries: 2, baseDelayMs: 1 });
      await limitFromReady(starts);
      const err = await client.complete({ prompt: "hi", model: "m", timeoutMs: 300 }).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ClaudeClientError);
      expect((err as ClaudeClientError).reason).toBe("timeout");
      expect(await startCount(starts)).toBe(1);
    } finally {
      await rm(dir, REMOVE);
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
      await rm(dir, REMOVE);
      await rm(target, REMOVE);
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
      await rm(dir, REMOVE);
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
      await limitFromReady(starts);
      const err = await client.complete({ prompt: "hi", model: "gpt-test", timeoutMs: 300 }).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ClaudeClientError);
      expect((err as ClaudeClientError).reason).toBe("timeout");
      expect(await startCount(starts)).toBe(1);
    } finally {
      await rm(dir, REMOVE);
    }
  });
});

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * Processes that do not go away when asked. Each lives 60 s, so a call that only
 * waited for one to end by itself is caught without a wall-clock assertion: a
 * stubborn fake would have written `ended`, and a pipe holder would be gone.
 */
describe("a process that will not let the call go", () => {
  const LIVE_MS = 60_000;
  let dir: string;
  let ready: string;
  let ended: string;
  let holder: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "ndx-cli-req-stuck-"));
    ready = join(dir, "ready");
    ended = join(dir, "ended");
    holder = join(dir, "holder");
  });

  afterEach(async () => {
    for (const file of [ready, holder]) {
      const pid = Number(await readFile(file, "utf-8").catch(() => ""));
      if (pid > 0 && isAlive(pid)) process.kill(pid, "SIGKILL");
    }
    await rm(dir, REMOVE);
  });

  const usageLine = `${JSON.stringify({
    type: "turn.completed",
    usage: { input_tokens: 10, output_tokens: 4, cached_input_tokens: 3 },
  })}\n`;

  /** Ignores SIGTERM. The usage is written before `ready`, so it is always in the pipe by then. */
  const ignoresSigterm = (): string => `
    import fs from 'node:fs';
    process.on('SIGTERM', () => {});
    fs.writeSync(1, ${JSON.stringify(usageLine)});
    fs.writeFileSync(${JSON.stringify(ready)}, String(process.pid));
    setTimeout(() => { fs.writeFileSync(${JSON.stringify(ended)}, 'x'); process.exit(0); }, ${LIVE_MS});
  `;

  /**
   * Leaves a process holding stdout and stderr. A middle process starts it and
   * exits, so no parent link leads to it and a tree kill cannot find it.
   */
  const leavesHolder = (): string => {
    const hold = `setTimeout(() => {}, ${LIVE_MS})`;
    const middle = `
      const child = require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(hold)}],
        { detached: true, stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true });
      require('node:fs').writeFileSync(${JSON.stringify(holder)}, String(child.pid));
      child.unref();
    `;
    return `
      import fs from 'node:fs';
      import { spawnSync } from 'node:child_process';
      spawnSync(process.execPath, ['-e', ${JSON.stringify(middle)}],
        { stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true });
    `;
  };

  const codex = (script: string) => createCodexCliClient({
    codexConfig: { cli_path: writeFakeCli(dir, { name: "codex", codexConfigRead: {}, script }) },
    maxRetries: 2,
    baseDelayMs: 1,
    policy: { ...DEFAULT_EXECUTION_POLICY, sandbox: "read-only", writableRoots: [] },
  });

  const expectHolderAlive = async (): Promise<void> => {
    expect(isAlive(Number(await readFile(holder, "utf-8")))).toBe(true);
  };

  // Windows has no SIGTERM to ignore: there these two check that the whole tree
  // under cmd.exe is ended.
  it("Codex: forces the stop at the time limit when SIGTERM is ignored, and keeps the usage", async () => {
    const client = codex(ignoresSigterm());
    await limitFromReady(ready);
    const err = await client.complete({ prompt: "hi", model: "gpt-test", timeoutMs: 100 }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ClaudeClientError);
    expect(err).toMatchObject({
      reason: "timeout",
      message: "codex exec timed out after 100ms",
      tokenUsage: { input: 7, output: 4, cacheReadInput: 3 },
    });
    expect(existsSync(ended)).toBe(false);
    const pid = Number(await readFile(ready, "utf-8"));
    await vi.waitFor(() => expect(isAlive(pid)).toBe(false));
  });

  it("Codex: forces the stop on an abort when SIGTERM is ignored", async () => {
    const controller = new AbortController();
    const removed = vi.spyOn(controller.signal, "removeEventListener");
    const client = codex(ignoresSigterm());
    await limitFromReady(ready);
    const call = client.complete({ prompt: "hi", model: "gpt-test", signal: controller.signal }).catch((e: unknown) => e);
    await waitForStart(ready);
    controller.abort();
    expect(await call).toMatchObject({ reason: "unknown", message: "codex exec aborted" });
    expect(removed).toHaveBeenCalledWith("abort", expect.any(Function));
    expect(existsSync(ended)).toBe(false);
    const pid = Number(await readFile(ready, "utf-8"));
    await vi.waitFor(() => expect(isAlive(pid)).toBe(false));
  });

  it("Codex: settles at the time limit while a process it left behind holds the pipes", async () => {
    const client = codex(leavesHolder() + ignoresSigterm().replace("import fs from 'node:fs';", ""));
    await limitFromReady(ready);
    const err = await client.complete({ prompt: "hi", model: "gpt-test", timeoutMs: 100 }).catch((e: unknown) => e);
    expect(err).toMatchObject({ reason: "timeout" });
    await expectHolderAlive();
  });

  it("Codex: returns the result of a finished call while a process it left behind holds the pipes", async () => {
    const client = codex(`${leavesHolder()}
      const args = process.argv.slice(2);
      fs.writeFileSync(args[args.indexOf('-o') + 1], 'done');
    `);
    expect((await client.complete({ prompt: "hi", model: "gpt-test" })).text).toBe("done");
    await expectHolderAlive();
  });

  it.each(["timeout", "abort"] as const)("Claude: an %s keeps the usage already printed", async (stop) => {
    const printed = JSON.stringify({ type: "result", result: "", usage: { input_tokens: 10, output_tokens: 4 } });
    const binary = writeFakeCli(dir, {
      name: "claude",
      script: `
        import fs from 'node:fs';
        fs.writeSync(1, ${JSON.stringify(printed)});
        fs.writeFileSync(${JSON.stringify(ready)}, String(process.pid));
        setTimeout(() => {}, ${LIVE_MS});
      `,
    });
    const client = createCliClient({ claudeConfig: { cli_path: binary }, maxRetries: 2, baseDelayMs: 1 });
    await limitFromReady(ready);
    const controller = new AbortController();
    const call = client.complete({
      prompt: "hi",
      model: "m",
      ...(stop === "timeout" ? { timeoutMs: 100 } : { signal: controller.signal }),
    }).catch((e: unknown) => e);
    if (stop === "abort") controller.abort();
    expect(await call).toMatchObject({
      message: stop === "timeout" ? "claude call timed out after 100ms" : "claude call aborted",
      tokenUsage: { input: 10, output: 4 },
    });
  });

  it("Claude: returns the result of a finished call while a process it left behind holds the pipes", async () => {
    const binary = writeFakeCli(dir, {
      name: "claude",
      script: `${leavesHolder()}
        fs.writeSync(1, JSON.stringify({ result: 'done' }));
      `,
    });
    const client = createCliClient({ claudeConfig: { cli_path: binary }, maxRetries: 0 });
    expect((await client.complete({ prompt: "hi", model: "m" })).text).toBe("done");
    await expectHolderAlive();
  });
});
