/**
 * A vendor CLI that exits before reading its prompt (an authentication
 * pre-check that fails, a wrapper that bails) closes the pipe hench is still
 * writing the prompt into. The write fails with EPIPE on the stdin stream,
 * which has no listener unless spawnWithAdapter adds one, and an unhandled
 * stream error takes the whole run down. It must come back as the spawn's
 * error instead.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawnWithAdapter } from "../../src/agent/lifecycle/cli-loop.js";
import { claudeCliAdapter } from "../../src/agent/lifecycle/adapters/claude-cli-adapter.js";

describe("spawnWithAdapter: a CLI that exits before reading its prompt", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "hench-test-stdin-epipe-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  for (const code of [0, 1]) {
    it(`returns the broken pipe as the spawn's error (exit ${code})`, async () => {
      await writeFile(join(dir, "exits.mjs"), `process.exit(${code});\n`, "utf-8");
      const result = await spawnWithAdapter({
        adapter: claudeCliAdapter,
        spawnConfig: {
          binary: process.execPath,
          args: [join(dir, "exits.mjs")],
          env: process.env,
          // Far past any pipe buffer, so the write is still pending when the child is gone.
          stdinContent: "x".repeat(8 * 1024 * 1024),
          cwd: dir,
        },
        cliBinary: process.execPath,
        cliEnv: process.env,
        cwd: dir,
        tokenMetadata: { vendor: "claude", model: "claude-sonnet-4-5" },
      });

      expect(result.error).toBeDefined();
      if (code === 0) expect(result.error).toMatch(/closed its input before reading the prompt/);
    }, 20_000);
  }
});
