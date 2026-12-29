/**
 * Validates Codex integration: AGENTS.md, .codex/config.toml generation, skill
 * writing, and the setupCodexIntegration() orchestration function.
 *
 * Tests cover:
 *   1. renderAgentsMd() produces correct markdown from manifest data
 *   2. renderCodexConfigToml() produces valid TOML with correct structure
 *   3. setupCodexIntegration() writes config, skills, and AGENTS.md to disk
 *   4. codex-integration.js imports from the core assistant-assets module (no inline defs)
 *   5. --no-codex flag suppresses Codex artifact generation during init
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from "vitest";
import { readFileSync, writeFileSync, mkdirSync, existsSync, mkdtempSync, rmSync, symlinkSync } from "fs";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtemp, rm, writeFile, chmod } from "node:fs/promises";
import { join } from "path";
import { tmpdir } from "os";
import { setupAssistantIntegrations, formatInitReport } from "../../packages/core/assistant-integration.js";
import { DEFAULT_TIMEOUT, withHarnessEnv } from "./e2e-helpers.js";
import {
  getMcpServers,
  getSkillNames,
  renderCodexConfigToml,
  renderAgentsMd,
  renderClaudeMd,
} from "../../packages/core/assistant-assets.js";
import {
  setupCodexIntegration,
  printCodexSetupSummary,
} from "../../packages/core/codex-integration.js";

const ROOT = join(import.meta.dirname, "../..");
const isWin = process.platform === "win32";
const PATH_SEP = isWin ? ";" : ":";
const CLI_PATH = join(ROOT, "packages/core/cli.js");

// ── Helpers ─────────────────────────────────────────────────────────────────

async function writeFakeBinary(filePath, { stdout = "", stderrLine = "", exitCode = 0 } = {}) {
  if (isWin) {
    const cmdPath = filePath + ".cmd";
    const lines = ["@echo off"];
    if (stderrLine) lines.push(`echo ${stderrLine} 1>&2`);
    if (stdout) lines.push(`echo ${stdout}`);
    if (exitCode !== 0) lines.push(`exit /b ${exitCode}`);
    await writeFile(cmdPath, lines.join("\r\n") + "\r\n");
    return cmdPath;
  }
  const lines = ["#!/bin/sh"];
  if (stderrLine) lines.push(`echo '${stderrLine}' 1>&2`);
  if (stdout) lines.push(`echo '${stdout}'`);
  if (exitCode !== 0) lines.push(`exit ${exitCode}`);
  await writeFile(filePath, lines.join("\n") + "\n");
  await chmod(filePath, 0o755);
  return filePath;
}

function run(args, opts = {}) {
  return execFileSync("node", [CLI_PATH, ...args], {
    encoding: "utf-8",
    timeout: DEFAULT_TIMEOUT,
    stdio: "pipe",
    ...withHarnessEnv(opts),
  });
}

// ── renderAgentsMd() ────────────────────────────────────────────────────────

describe("renderAgentsMd", () => {
  const content = renderAgentsMd();
  const servers = getMcpServers();
  const skillNames = getSkillNames();

  it("produces non-empty string", () => {
    expect(content.length).toBeGreaterThan(0);
  });

  it("starts with the managed-block begin marker", () => {
    expect(content).toMatch(/^<!-- ndx:begin — do not edit manually/);
    expect(content.endsWith("<!-- ndx:end -->")).toBe(true);
    expect(content).toContain("do not edit manually");
  });

  it("has an n-dx heading", () => {
    expect(content).toContain("# n-dx");
  });

  it("includes shared project guidance sections", () => {
    expect(content).toContain("## Packages");
    expect(content).toContain("### Architecture");
    expect(content).toContain("## n-dx Orchestration Commands");
    expect(content).toContain("## Key Files");
  });

  it("includes the architecture governance sections", () => {
    // These four used to be Claude-only, which left Codex without the gateway
    // rules and the PRD write invariant. They are shared guidance now.
    expect(content).toContain("zone fragility governance");
    expect(content).toContain("### Gateway modules");
    expect(content).toContain("### Tier boundary crossing: spawn vs gateway");
    expect(content).toContain("### Concurrency contract");
  });

  it("excludes Claude-specific content from shared guidance", () => {
    // Claude Code loads a package's own CLAUDE.md under that directory;
    // Codex has no equivalent, so those pointers stay out of AGENTS.md.
    expect(content).not.toContain("### Claude-specific guidance files");
    expect(content).not.toContain("packages/web/CLAUDE.md");
    expect(content).not.toContain("<!-- ADDENDUM -->");
  });

  it("excludes shared guidance MCP and Workflow sections (replaced by manifest-derived)", () => {
    // Should not contain the shared guidance's HTTP transport setup
    expect(content).not.toContain("claude mcp add --transport http");
    // Should not contain the shared guidance's Development Workflow steps
    expect(content).not.toContain("## Development Workflow");
  });

  it("includes a Workflow section", () => {
    expect(content).toContain("## Workflow");
    expect(content).toContain("get_next_task");
    expect(content).toContain("update_task_status");
    expect(content).toContain("append_log");
  });

  it("includes an Available Skills section listing all manifest skills", () => {
    expect(content).toContain("## Available Skills");
    for (const name of skillNames) {
      expect(content).toContain(`**${name}**`);
    }
  });

  it("includes skill descriptions from the manifest", () => {
    // Verify at least one description appears
    expect(content).toContain("Analyze the codebase and propose PRD updates");
  });

  it("includes an MCP Servers section for each manifest server", () => {
    expect(content).toContain("## MCP Servers");
    for (const name of Object.keys(servers)) {
      expect(content).toContain(`### ${name}`);
    }
  });

  it("lists read tools for each server", () => {
    for (const [, descriptor] of Object.entries(servers)) {
      for (const tool of descriptor.tools.read) {
        expect(content).toContain(`\`${tool}\``);
      }
    }
  });

  it("lists write tools for each server", () => {
    for (const [, descriptor] of Object.entries(servers)) {
      for (const tool of descriptor.tools.write) {
        expect(content).toContain(`\`${tool}\``);
      }
    }
  });

  it("includes a When to Use Each Server section", () => {
    expect(content).toContain("## When to Use Each Server");
    expect(content).toContain("**Rex**");
    expect(content).toContain("**Sourcevision**");
  });

  it("tells assistants a task can carry saved run settings", () => {
    expect(content).toContain("`run` block");
    expect(content).toContain("`null` removes it");
    expect(content).toContain("portable model tier plus optional per-vendor model pins");
  });

  it("includes Codex Troubleshooting section", () => {
    expect(content).toContain("## Codex Troubleshooting");
    expect(content).toContain("Malformed Codex output");
  });

  it("uses bare tool names (no mcp__ prefix for Codex)", () => {
    // Codex uses bare tool names, not mcp__server__ prefixed
    expect(content).not.toContain("mcp__rex__");
    expect(content).not.toContain("mcp__sourcevision__");
  });

  it("is idempotent — calling twice returns identical content", () => {
    const second = renderAgentsMd();
    expect(content).toBe(second);
  });

  it("references .rex/workflow.md", () => {
    expect(content).toContain(".rex/workflow.md");
  });

  it("references .agents/skills/", () => {
    expect(content).toContain(".agents/skills/");
  });

  it("references .codex/config.toml", () => {
    expect(content).toContain(".codex/config.toml");
  });
});

// ── renderCodexConfigToml() ─────────────────────────────────────────────────

describe("renderCodexConfigToml", () => {
  const servers = getMcpServers();
  const serverNames = Object.keys(servers);

  it("produces non-empty string", () => {
    const content = renderCodexConfigToml("ndx");
    expect(content.length).toBeGreaterThan(0);
  });

  it("starts with generated-file header comment", () => {
    const content = renderCodexConfigToml("ndx");
    expect(content).toMatch(/^# Generated by ndx init/);
    expect(content).toContain("do not edit manually");
  });

  it("contains a [mcp_servers.<name>] section for each manifest server", () => {
    const content = renderCodexConfigToml("ndx");
    for (const name of serverNames) {
      expect(content).toContain(`[mcp_servers.${name}]`);
    }
  });

  it("each server section has command = \"<cliName>\"", () => {
    const content = renderCodexConfigToml("ndx");
    const sections = content.split("[mcp_servers.").slice(1);
    for (const section of sections) {
      expect(section).toContain('command = "ndx"');
    }
  });

  it("each server section has args with cliCommand, mcp command, and cwd-relative '.'", () => {
    const content = renderCodexConfigToml("ndx");
    for (const [name, descriptor] of Object.entries(servers)) {
      const subcommand = descriptor.cliCommand ?? name;
      expect(content).toContain(`args = ["${subcommand}", "${descriptor.mcpCommand}", "."]`);
    }
  });

  it("contains no absolute paths", () => {
    const content = renderCodexConfigToml("ndx");
    expect(content).not.toMatch(/"\/[^"]*"/);
    expect(content).not.toMatch(/"[A-Za-z]:\\\\[^"]*"/);
  });

  it("args are formatted as a valid TOML inline array", () => {
    const content = renderCodexConfigToml("ndx");
    // Each args line should match: args = ["...", "...", "..."]
    const argsLines = content.split("\n").filter((l) => l.startsWith("args"));
    expect(argsLines.length).toBe(serverNames.length);
    for (const line of argsLines) {
      expect(line).toMatch(/^args = \[".+", ".+", ".+"\]$/);
    }
  });

  it("escapes backslashes and quotes in the cli name", () => {
    const content = renderCodexConfigToml('weird"\\name');
    // Backslash and quote should be escaped in the TOML string
    expect(content).toContain('command = "weird\\"\\\\name"');
  });
});

// ── setupCodexIntegration() ─────────────────────────────────────────────────

describe("setupCodexIntegration", () => {
  let tmpDir;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "ndx-codex-integration-"));
  });

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("creates .codex/config.toml", () => {
    setupCodexIntegration(tmpDir);
    expect(existsSync(join(tmpDir, ".codex", "config.toml"))).toBe(true);
  });

  it("config.toml contains MCP server definitions", () => {
    setupCodexIntegration(tmpDir);
    const content = readFileSync(join(tmpDir, ".codex", "config.toml"), "utf-8");
    const servers = getMcpServers();
    for (const name of Object.keys(servers)) {
      expect(content).toContain(`[mcp_servers.${name}]`);
    }
  });

  it("config.toml uses stdio transport (command + args, no url)", () => {
    setupCodexIntegration(tmpDir);
    const content = readFileSync(join(tmpDir, ".codex", "config.toml"), "utf-8");
    expect(content).toMatch(/command = "[^"]+"/);
    expect(content).not.toContain("url =");
    expect(content).not.toContain("http://");
  });

  it("config.toml has no absolute paths — tmpDir never appears", () => {
    setupCodexIntegration(tmpDir);
    const content = readFileSync(join(tmpDir, ".codex", "config.toml"), "utf-8");
    expect(content).not.toContain(tmpDir);
  });

  it("writes Codex skill files to .agents/skills/", () => {
    setupCodexIntegration(tmpDir);
    const skillNames = getSkillNames();
    for (const name of skillNames) {
      expect(existsSync(join(tmpDir, ".agents", "skills", name, "SKILL.md"))).toBe(true);
    }
  });

  it("creates AGENTS.md in the project root", () => {
    setupCodexIntegration(tmpDir);
    expect(existsSync(join(tmpDir, "AGENTS.md"))).toBe(true);
  });

  it("AGENTS.md contains generated content from manifest", () => {
    setupCodexIntegration(tmpDir);
    const content = readFileSync(join(tmpDir, "AGENTS.md"), "utf-8");
    expect(content).toContain("# n-dx");
    expect(content).toContain("## Available Skills");
    expect(content).toContain("## MCP Servers");
    // Must use bare tool names for Codex (no mcp__ prefix)
    expect(content).not.toContain("mcp__rex__");
  });

  it("returns correct result shape", () => {
    const result = setupCodexIntegration(tmpDir);

    expect(result).toHaveProperty("config");
    expect(result.config.written).toBe(true);
    expect(result.config.serverCount).toBe(Object.keys(getMcpServers()).length);

    expect(result).toHaveProperty("skills");
    expect(result.skills.written).toBe(getSkillNames().length);

    expect(result).toHaveProperty("agents");
    expect(result.agents.written).toBe(true);
    expect(result.agents.path).toContain("AGENTS.md");
  });

  it("is idempotent — running twice produces the same output", () => {
    setupCodexIntegration(tmpDir);
    const firstToml = readFileSync(join(tmpDir, ".codex", "config.toml"), "utf-8");
    const firstAgents = readFileSync(join(tmpDir, "AGENTS.md"), "utf-8");

    setupCodexIntegration(tmpDir);
    const secondToml = readFileSync(join(tmpDir, ".codex", "config.toml"), "utf-8");
    const secondAgents = readFileSync(join(tmpDir, "AGENTS.md"), "utf-8");

    expect(firstToml).toBe(secondToml);
    expect(firstAgents).toBe(secondAgents);
  });

  it("refreshes owned commands without losing operator extras or adjacent comments", () => {
    mkdirSync(join(tmpDir, ".codex"));
    const file = join(tmpDir, ".codex/config.toml");
    const extras = 'enabled = false # deliberately disabled\nstartup_timeout_sec = 45\ntool_timeout_sec = 90\nexperimental_setting = ["keep"]\n';
    const adjacent = '# operator server documentation\n[mcp_servers.operator]\ncommand = "operator"\n';
    writeFileSync(file, '[mcp_servers.rex]\ncommand = "stale" # launcher\nargs = ["old"]\n' + extras + adjacent);
    setupCodexIntegration(tmpDir);
    const first = readFileSync(file, "utf8");
    expect(first).toContain(extras);
    expect(first).toContain(adjacent);
    expect(first).toContain('command = "n-dx" # launcher');
    expect(first).toContain('args = ["rex", "mcp", "."]');
    expect(first).not.toContain('"stale"');
    setupCodexIntegration(tmpDir);
    expect(readFileSync(file, "utf8")).toBe(first);
  });

  it("reports only config refusal and refreshes stale instructions and skills on every init", () => {
    setupCodexIntegration(tmpDir);
    const file = join(tmpDir, ".codex/config.toml");
    const content = '[mcp_servers.operator]\ncommand = "operator"\nenv = { FOO = "bar" }\n';
    writeFileSync(file, content);
    for (let n = 0; n < 2; n++) {
      writeFileSync(join(tmpDir, "AGENTS.md"), "stale instructions");
      writeFileSync(join(tmpDir, ".agents/skills/ndx-work/SKILL.md"), "stale skill");
      const results = setupAssistantIntegrations(tmpDir, { claude: false });
      expect(results.codex.skipped).toBe(false);
      expect(results.codex.detail.config.written).toBe(false);
      expect(readFileSync(file, "utf8")).toBe(content);
      expect(readFileSync(join(tmpDir, "AGENTS.md"), "utf8")).toContain("# n-dx");
      expect(readFileSync(join(tmpDir, ".agents/skills/ndx-work/SKILL.md"), "utf8")).not.toBe("stale skill");
      for (const opts of [{}, { verbose: false }, { activeVendor: "claude" }]) {
        const report = formatInitReport(results, opts).join("\n");
        expect(report).toContain("config.toml");
        expect(report).toContain("cannot safely merge");
        expect(report).not.toMatch(/\d+ MCP servers/);
      }
    }
  });

  it("preserves operator settings verbatim while refreshing only manifest MCP tables", () => {
    mkdirSync(join(tmpDir, ".codex"));
    const file = join(tmpDir, ".codex/config.toml");
    const operator = '# operator settings\r\nmodel = "gpt-6.1-sol"\r\n[profiles.review]\r\nmodel = "older-pin"\r\n[mcp_servers.operator]\r\ncommand = "operator"\r\nargs = [\r\n  "first", # retained\r\n  "second",\r\n]\r\n';
    writeFileSync(file, operator + '[mcp_servers."rex"]\ncommand = "stale"\n[mcp_servers.rex.env]\nOLD = "yes"\n[mcp_servers.sourcevision]\nurl = "https://old.invalid"\n');
    setupCodexIntegration(tmpDir);
    const first = readFileSync(file, "utf8");
    expect(first.startsWith(operator)).toBe(true);
    expect(first).toContain('command = "n-dx"');
    expect(first).toContain('[mcp_servers.rex.env]\nOLD = "yes"');
    expect(first).not.toMatch(/stale|old.invalid/);
    setupCodexIntegration(tmpDir);
    expect(readFileSync(file, "utf8")).toBe(first);
  });

  it.each([
    '[mcp_servers.rex]\ncommand = "one"\n[mcp_servers."rex"]\ncommand = "two"\n',
    'model = "one"\nmodel = "two"\n',
    '[mcp_servers.rex\ncommand = "broken"\n',
    'model = "unterminated\n',
    'mcp_servers = { rex = { command = "operator" } }\n',
    '[mcp_servers]\nrex.command = "operator"\n',
    '[mcp_servers]\nrex = "operator"\n',
    '[[mcp_servers.rex]]\ncommand = "operator"\n',
    'mcp_servers = false\n',
    '[mcp_servers.rex]\ncommand = nonsense\n',
    '[mcp_servers.rex]\nenabled = false\nenv = { FOO = "bar" }\n',
    '[mcp_servers.rex.command]\nvalue = "operator"\n',
    '[mcp_servers.rex]\ncommand = "one"\ncommand = "two"\n',
    '[mcp_servers.rex.env]\nA = "one"\n[mcp_servers]\nrex = "conflict"\n',
    'model = """\n[mcp_servers.rex]\nnot a table\n"""\n',
    '[mcp_servers.operator]\nargs = ["unterminated"\n',
  ])("refuses ambiguous or unsupported TOML without modifying config bytes: %s", (content) => {
    mkdirSync(join(tmpDir, ".codex"));
    const file = join(tmpDir, ".codex/config.toml");
    writeFileSync(file, content);
    expect(setupCodexIntegration(tmpDir).config.error).toMatch(/config.toml/);
    expect(readFileSync(file, "utf8")).toBe(content);
    expect(existsSync(join(tmpDir, "AGENTS.md"))).toBe(true);
    expect(existsSync(join(tmpDir, ".agents"))).toBe(true);
  });

  it("refuses an unreadable config path instead of treating it as missing", () => {
    mkdirSync(join(tmpDir, ".codex/config.toml"), { recursive: true });
    expect(setupCodexIntegration(tmpDir).config.error).toMatch(/config.toml/);
    expect(existsSync(join(tmpDir, ".codex/config.toml"))).toBe(true);
  });

  it("refuses damaged UTF-8 without changing its bytes", () => {
    mkdirSync(join(tmpDir, ".codex"));
    const file = join(tmpDir, ".codex/config.toml");
    const bytes = Buffer.from([0xff, 0xfe]);
    writeFileSync(file, bytes);
    expect(setupCodexIntegration(tmpDir).config.error).toMatch(/config.toml/);
    expect(readFileSync(file)).toEqual(bytes);
  });

  it.skipIf(isWin)("refuses symlinked config without touching its target", () => {
    mkdirSync(join(tmpDir, ".codex"));
    const target = join(tmpDir, "operator.toml");
    writeFileSync(target, 'model = "gpt-6.1-sol"\n');
    symlinkSync(target, join(tmpDir, ".codex/config.toml"));
    expect(setupCodexIntegration(tmpDir).config.error).toMatch(/config.toml/);
    expect(readFileSync(target, "utf8")).toBe('model = "gpt-6.1-sol"\n');
  });
});

// ── codex-integration.js source validation ──────────────────────────────────

describe("codex-integration.js uses canonical source", () => {
  const src = readFileSync(join(ROOT, "packages/core/codex-integration.js"), "utf-8");

  it("imports from the core assistant-assets module", () => {
    expect(src).toContain('from "./assistant-assets.js"');
  });

  it("imports writeVendorSkills from the render contract", () => {
    expect(src).toContain("writeVendorSkills");
  });

  it("imports renderCodexConfigToml from the render contract", () => {
    expect(src).toContain("renderCodexConfigToml");
  });

  it("imports renderAgentsMd from the render contract", () => {
    expect(src).toContain("renderAgentsMd");
  });

  it("does not contain inline skill definitions", () => {
    if (/^const SKILLS\s*=\s*\{/m.test(src)) {
      expect.fail(
        "codex-integration.js contains an inline SKILLS object.\n" +
        "It should import skills from packages/core/assistant-assets.js instead.",
      );
    }
  });

  it("does not contain hardcoded TOML strings", () => {
    // The TOML content should be generated by renderCodexConfigToml, not hardcoded
    if (/\[mcp_servers\.rex\]/.test(src)) {
      expect.fail(
        "codex-integration.js contains hardcoded TOML server definitions.\n" +
        "It should use renderCodexConfigToml() from packages/core/assistant-assets.js instead.",
      );
    }
  });
});

// ── CLI integration: --no-codex flag ─────────────────────────────────────────

describe("ndx init --no-codex", () => {
  let tmpDir;

  beforeEach(async () => {
    tmpDir = await mkdtemp(join(tmpdir(), "ndx-init-nocodex-"));
  });

  afterEach(async () => {
    await rm(tmpDir, { recursive: true, force: true });
  });

  it("skips Codex artifacts when --no-codex is passed", async () => {
    const binDir = await mkdtemp(join(tmpdir(), "ndx-init-bin-nocodex-"));
    try {
      await writeFakeBinary(join(binDir, "codex"), { stdout: "ok" });

      const output = run(
        ["init", "--provider=codex", "--no-codex", tmpDir],
        {
          env: {
            ...process.env,
            PATH: `${binDir}${PATH_SEP}${process.env.PATH ?? ""}`,
            // Short-circuit `claude mcp add` so init stays fast — this test
            // only checks that Codex artifacts are absent. See
            // packages/core/claude-integration.js:306–320.
            CLAUDE_CLI_PATH: "/nonexistent/path/to/claude",
          },
        },
      );

      expect(output).toContain("Codex");
      expect(output).toContain("skipped");
      expect(existsSync(join(tmpDir, ".codex", "config.toml"))).toBe(false);
      expect(existsSync(join(tmpDir, "AGENTS.md"))).toBe(false);
    } finally {
      await rm(binDir, { recursive: true, force: true });
    }
  });

  it("generates Codex artifacts by default (no --no-codex)", async () => {
    const binDir = await mkdtemp(join(tmpdir(), "ndx-init-bin-codex-default-"));
    try {
      await writeFakeBinary(join(binDir, "codex"), { stdout: "ok" });

      const output = run(
        ["init", "--provider=codex", tmpDir],
        {
          env: {
            ...process.env,
            PATH: `${binDir}${PATH_SEP}${process.env.PATH ?? ""}`,
            // Short-circuit claude MCP registration — this test checks only
            // Codex artifacts/summary. See
            // packages/core/claude-integration.js:306–320.
            CLAUDE_CLI_PATH: "/nonexistent/path/to/claude",
          },
        },
      );

      expect(existsSync(join(tmpDir, ".codex", "config.toml"))).toBe(true);
      expect(existsSync(join(tmpDir, ".agents", "skills"))).toBe(true);
      expect(existsSync(join(tmpDir, "AGENTS.md"))).toBe(true);
      // Summary line should show AGENTS.md and MCP server count
      expect(output).toMatch(/Codex\s+AGENTS\.md, \d+ skills, \d+ MCP servers/);
    } finally {
      await rm(binDir, { recursive: true, force: true });
    }
  });

  it("preserves both vendor pins through config and init switch-backs and reports real mismatches", async () => {
    const binDir = await mkdtemp(join(tmpdir(), "ndx-switch-pins-"));
    try {
      await writeFakeBinary(join(binDir, "codex"), { stdout: "ok" });
      await writeFakeBinary(join(binDir, "claude"), { stdout: "ok" });
      const options = { env: { ...process.env, CODEX_HOME: binDir, CLAUDE_CONFIG_DIR: binDir,
        PATH: `${binDir}${PATH_SEP}${process.env.PATH ?? ""}` } };
      const file = join(tmpDir, ".n-dx.json");
      const pins = { claude: { model: "claude-opus-4-20250514" }, codex: { model: "gpt-5.2" } };
      writeFileSync(file, JSON.stringify({ llm: { vendor: "codex", ...pins } }));
      for (const command of ["config", "init"]) {
        for (const vendor of ["claude", "codex", "claude", "codex"]) {
          run(command === "config" ? ["config", "llm.vendor", vendor, "--soft-preflight", tmpDir]
            : ["init", `--provider=${vendor}`, "--no-claude", "--no-codex", "--no-commit", tmpDir], options);
          const config = JSON.parse(readFileSync(file, "utf8"));
          expect(config.llm.vendor).toBe(vendor);
          expect(config.llm.claude).toEqual(pins.claude);
          expect(config.llm.codex).toEqual(pins.codex);
        }
      }
      for (const command of ["config", "init"]) {
        writeFileSync(file, JSON.stringify({ llm: { vendor: "codex", claude: { model: "gpt-5.2" }, codex: pins.codex } }));
        const args = command === "config" ? ["config", "llm.vendor", "claude", "--soft-preflight", tmpDir]
          : ["init", "--provider=claude", "--no-claude", "--no-codex", "--no-commit", tmpDir];
        const result = spawnSync(process.execPath, [CLI_PATH, ...args], { ...withHarnessEnv(options), encoding: "utf8", timeout: DEFAULT_TIMEOUT });
        expect(result.status, result.stderr).toBe(0);
        const config = JSON.parse(readFileSync(file, "utf8"));
        expect(config.llm.claude.model).toBeUndefined();
        expect(config.llm.codex.model).toBe(pins.codex.model);
        expect(result.stderr).toContain("llm.claude.model");
        expect(result.stderr).toContain("not compatible with claude");
        if (command === "init") expect(result.stdout).toMatch(/Model +not set/);
      }
    } finally {
      await rm(binDir, { recursive: true, force: true });
    }
  });

  it.each([false, true])("retains a disposable operator config through repeated CLI init (inline=%s)", async (inline) => {
    const binDir = await mkdtemp(join(tmpdir(), "ndx-init-preserve-bin-"));
    try {
      await writeFakeBinary(join(binDir, "codex"), { stdout: "ok" });
      mkdirSync(join(tmpDir, ".codex"));
      const file = join(tmpDir, ".codex/config.toml");
      const operator = 'model = "gpt-6.1-sol"\n[features]\noperator_flag = true\n[mcp_servers.operator]\ncommand = "operator"\n';
      const original = operator + (inline ? 'env = { FOO = "bar" }\n' : '[mcp_servers.rex]\ncommand = "stale"\n');
      writeFileSync(file, original);
      const options = { env: { ...process.env, CODEX_HOME: binDir, CLAUDE_CONFIG_DIR: binDir, PATH: `${binDir}${PATH_SEP}${process.env.PATH ?? ""}` } };
      run(["init", "--provider=codex", "--no-claude", "--no-commit", tmpDir], options);
      const first = readFileSync(file, "utf8");
      expect(first.startsWith(operator)).toBe(true);
      expect(first).not.toContain("stale");
      if (inline) expect(first).toBe(original);
      writeFileSync(join(tmpDir, "AGENTS.md"), "stale instructions");
      writeFileSync(join(tmpDir, ".agents/skills/ndx-work/SKILL.md"), "stale skill");
      const output = run(["init", "--provider=codex", "--no-claude", "--no-commit", tmpDir], options);
      expect(readFileSync(file, "utf8")).toBe(first);
      expect(readFileSync(join(tmpDir, "AGENTS.md"), "utf8")).toContain("# n-dx");
      expect(readFileSync(join(tmpDir, ".agents/skills/ndx-work/SKILL.md"), "utf8")).not.toBe("stale skill");
      if (inline) expect(output).toContain("cannot safely merge");
    } finally {
      await rm(binDir, { recursive: true, force: true });
    }
  });
});
