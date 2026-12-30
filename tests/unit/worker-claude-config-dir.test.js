/**
 * Every test worker gets its own throwaway `CLAUDE_CONFIG_DIR`
 * (tests/hermetic-harness.mjs `installWorkerEnv()`). The worker keeps the real
 * home, so without it in-process code resolved Claude Code's config through
 * `homedir()` and read the developer's real `~/.claude.json`.
 *
 * The resolution is checked through `setupClaudeIntegration()`
 * (packages/core/claude-integration.js): a stale local-scope entry seeded in
 * the worker's config is found and removed. win-spawn's `execFileSyncCli` is
 * mocked, as in claude-mcp-scope-flag.test.js, so no `claude` runs.
 * hench's resolution is covered in
 * packages/hench/tests/unit/process/claude-mcp-registration.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { isAbsolute, join, relative } from "node:path";

vi.mock("../../packages/core/win-spawn.js", async (importOriginal) => {
  const original = await importOriginal();
  return { ...original, execFileSyncCli: vi.fn() };
});

import { execFileSyncCli } from "../../packages/core/win-spawn.js";
import { setupClaudeIntegration } from "../../packages/core/claude-integration.js";
import { getMcpServers } from "../../packages/core/assistant-assets.js";
import { claudeConfigDir, hermeticEnv } from "../hermetic-harness.mjs";
import { removeTempDirSync } from "../temp-dir.mjs";

const isInside = (child, parent) => {
  const rel = relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
};

describe("the test worker's Claude config directory", () => {
  it("is the harness's throwaway directory under the worker's temp root, not the home directory", () => {
    const dir = process.env.CLAUDE_CONFIG_DIR;
    expect(dir).toBe(claudeConfigDir());
    expect(isInside(realpathSync(dir), realpathSync(tmpdir()))).toBe(true);
    expect(isInside(realpathSync(dir), realpathSync(homedir()))).toBe(false);
  });

  it("is the same directory harness-built children get", () => {
    expect(hermeticEnv(process.env).CLAUDE_CONFIG_DIR).toBe(process.env.CLAUDE_CONFIG_DIR);
  });
});

describe("setupClaudeIntegration in a test worker", () => {
  let tmpDir;
  let seeded;
  let originalClaudeCliPath;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "ndx-worker-claude-config-"));
    const fakeClaude = join(tmpDir, "fake-claude");
    writeFileSync(fakeClaude, "#!/bin/sh\n");
    originalClaudeCliPath = process.env.CLAUDE_CLI_PATH;
    process.env.CLAUDE_CLI_PATH = fakeClaude;
    execFileSyncCli.mockReset();
    execFileSyncCli.mockImplementation(() => {});
  });

  afterEach(() => {
    if (seeded) rmSync(seeded, { force: true });
    seeded = undefined;
    removeTempDirSync(tmpDir);
    if (originalClaudeCliPath === undefined) delete process.env.CLAUDE_CLI_PATH;
    else process.env.CLAUDE_CLI_PATH = originalClaudeCliPath;
  });

  it("reads .claude.json from the worker's config directory", () => {
    const configDir = process.env.CLAUDE_CONFIG_DIR;
    expect(configDir).toBeDefined();
    const projectDir = join(tmpDir, "project");
    const [server] = Object.keys(getMcpServers());
    seeded = join(configDir, ".claude.json");
    writeFileSync(seeded, JSON.stringify({
      projects: { [projectDir]: { mcpServers: { [server]: { args: ["mcp", projectDir] } } } },
    }));

    setupClaudeIntegration(projectDir);

    const removes = execFileSyncCli.mock.calls
      .map(([, args]) => args)
      .filter((args) => Array.isArray(args) && args[0] === "mcp" && args[1] === "remove");
    expect(removes).toEqual([["mcp", "remove", "--scope", "local", server]]);
  });
});
