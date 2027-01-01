/**
 * Stopping a call to an AI: nothing it started goes on, the reason is the one
 * it was stopped for, and Ctrl-C in a terminal still reaches it.
 *
 * Integration tier: every case starts real processes and waits for them to end.
 */
import { afterEach, beforeEach, describe, it, expect } from "vitest";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCliClient } from "../../src/cli-provider.js";
import { createCodexCliClient } from "../../src/codex-cli-provider.js";
import { DEFAULT_EXECUTION_POLICY } from "../../src/runtime-contract.js";
import type { ClaudeClient } from "../../src/types.js";
import { writeFakeCli } from "../helpers/fake-cli.js";

let dir: string;
let started: string;
/** Processes a case started, ended here when the code under test did not. */
let pids: number[];

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "ndx-cli-stop-"));
  started = join(dir, "started");
  pids = [];
});
afterEach(async () => {
  for (const pid of pids.filter(isAlive)) process.kill(pid, "SIGKILL");
  await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ESRCH") return false;
    throw err;
  }
}

/** What was killed by force can be there for a moment longer than the call. Left alone, a stand-in goes on for a minute. */
async function isGone(pid: number): Promise<boolean> {
  for (let i = 0; i < 200 && isAlive(pid); i++) await new Promise((resolve) => setTimeout(resolve, 25));
  return !isAlive(pid);
}

async function waitForPids(): Promise<number[]> {
  for (let i = 0; i < 400; i++) {
    const text = await readFile(started, "utf-8").catch(() => "");
    if (text.endsWith("\n")) return (pids = text.trim().split(" ").map(Number));
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("The stand-in never started.");
}

function clientFor(vendor: "claude" | "codex", script: string): ClaudeClient {
  if (vendor === "claude") {
    return createCliClient({ claudeConfig: { cli_path: writeFakeCli(dir, { name: vendor, script }) }, maxRetries: 0 });
  }
  return createCodexCliClient({
    codexConfig: { cli_path: writeFakeCli(dir, { name: vendor, codexConfigRead: {}, script }) },
    maxRetries: 0,
    policy: { ...DEFAULT_EXECUTION_POLICY, sandbox: "read-only", writableRoots: [] },
  });
}

/** Goes on when it is asked to stop. */
const STUBBORN = `process.on("SIGTERM", () => {}); setTimeout(() => process.exit(0), 60_000);`;
const alone = () => `import fs from "node:fs"; ${STUBBORN} fs.writeFileSync(${JSON.stringify(started)}, process.pid + "\\n");`;
/** Ends at once when it is asked to stop, and says nothing to what it started. */
const launcher = () => `
  import fs from "node:fs";
  import { spawn } from "node:child_process";
  const child = spawn(process.execPath, ["-e", ${JSON.stringify(STUBBORN)} + "console.log(1)"], { stdio: ["ignore", "pipe", "ignore"] });
  child.stdout.once("data", () => fs.writeFileSync(${JSON.stringify(started)}, process.pid + " " + child.pid + "\\n"));
`;

describe.each(["claude", "codex"] as const)("stopping %s", (vendor) => {
  it("ends what its launcher started, though the launcher ends at once", async () => {
    const client = clientFor(vendor, launcher()), controller = new AbortController();
    const call = client.complete({ prompt: "hi", model: "m", signal: controller.signal }).catch((err: Error) => err.message);
    const [parent, child] = await waitForPids();
    controller.abort();
    expect(await call).toMatch(/aborted/);
    expect(await Promise.all([isGone(parent!), isGone(child!)])).toEqual([true, true]);
  }, 20_000);

  it("keeps it out of a process group of its own, so Ctrl-C in a terminal reaches it", async () => {
    const client = clientFor(vendor, alone()), controller = new AbortController();
    const call = client.complete({ prompt: "hi", model: "m", signal: controller.signal }).catch((err: Error) => err.message);
    const [pid] = await waitForPids();
    // Only a process that leads a group has a group of its number.
    if (process.platform !== "win32") expect(() => process.kill(-pid!, 0)).toThrow(/ESRCH/);
    controller.abort();
    expect(await call).toMatch(/aborted/);
  }, 20_000);
});

it.skipIf(process.platform === "win32")("says a Claude call was stopped when its time runs out before it has ended", async () => {
  const client = clientFor("claude", alone()), controller = new AbortController();
  const call = client.complete({ prompt: "hi", model: "m", signal: controller.signal, timeoutMs: 1_500 }).catch((err: Error) => err.message);
  await waitForPids();
  controller.abort();
  // It ignores the first request to stop, so its limit passes while it is still there.
  expect(await call).toMatch(/aborted/);
}, 20_000);
