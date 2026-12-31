/**
 * The repository trust digest covers every tracked input that can widen
 * execution: hench's run posture and binary/credential keys, the project
 * config's llm.* binaries and endpoints and web.auth, the assistants' own
 * project files, and every `run` block saved on a PRD item. Each one is
 * reported as a warning when it widens, and changing any of them moves a
 * trusted checkout to `changed`.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  assessRepoExecutionConfig,
  collectRepoExecutionConfig,
  evaluateRepoTrust,
  isRepoRestricted,
  recordRepoTrust,
  RepoTrustMovedError,
  scanFrontMatterRunBlock,
} from "../../src/repo-trust.js";

let repo: string;
let home: string;

function write(rel: string, content: string): void {
  const path = join(repo, rel);
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, content);
}

function writeJson(rel: string, data: unknown): void {
  write(rel, JSON.stringify(data, null, 2));
}

function codes(): string[] {
  return assessRepoExecutionConfig(collectRepoExecutionConfig(repo)).map((f) => f.code);
}

function finding(code: string) {
  return assessRepoExecutionConfig(collectRepoExecutionConfig(repo)).find((f) => f.code === code);
}

beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), "ndx-trust-digest-repo-"));
  home = mkdtempSync(join(tmpdir(), "ndx-trust-digest-home-"));
});

afterEach(() => {
  rmSync(repo, { recursive: true, force: true });
  rmSync(home, { recursive: true, force: true });
});

describe("recording trust for what was shown", () => {
  it("records nothing when the digest is no longer the shown one", () => {
    writeJson(".hench/config.json", { autonomous: true });
    const shown = evaluateRepoTrust(repo, { ndxHome: home }).config.digest;
    writeJson(".hench/config.json", { autonomous: true, skipFullTestGate: true });

    expect(() => recordRepoTrust(repo, { ndxHome: home, expectDigest: shown })).toThrow(RepoTrustMovedError);
    expect(evaluateRepoTrust(repo, { ndxHome: home }).state).toBe("untrusted");

    const now = evaluateRepoTrust(repo, { ndxHome: home }).config.digest;
    recordRepoTrust(repo, { ndxHome: home, expectDigest: now });
    expect(evaluateRepoTrust(repo, { ndxHome: home }).state).toBe("trusted");
  });
});

describe("hench run posture", () => {
  it("warns on autonomous, autoCommit and skipFullTestGate", () => {
    writeJson(".hench/config.json", { autonomous: true, autoCommit: true, skipFullTestGate: true });
    const f = finding("run-posture");
    expect(f?.severity).toBe("warning");
    expect(f?.values).toEqual(["autonomous", "autoCommit", "skipFullTestGate"]);
  });

  it("is silent when they are off or absent", () => {
    writeJson(".hench/config.json", { autonomous: false, autoCommit: false });
    expect(codes()).not.toContain("run-posture");
  });

  it("reads them from the project config's hench override too", () => {
    writeJson(".n-dx.json", { hench: { autoCommit: true } });
    expect(finding("run-posture")?.values).toEqual(["autoCommit"]);
  });
});

describe("api key variable", () => {
  it("accepts a variable named like an API key", () => {
    writeJson(".hench/config.json", { apiKeyEnv: "ANTHROPIC_API_KEY" });
    expect(codes()).not.toContain("api-key-env");
    expect(collectRepoExecutionConfig(repo).posture.apiKeyEnv).toBe("ANTHROPIC_API_KEY");
  });

  it("warns on hench.apiKeyEnv and llm.google.apiKeyEnv that name anything else", () => {
    writeJson(".hench/config.json", { apiKeyEnv: "GITHUB_TOKEN" });
    writeJson(".n-dx.json", { llm: { google: { apiKeyEnv: "AWS_SECRET_ACCESS_KEY" } } });
    const f = finding("api-key-env");
    expect(f?.severity).toBe("warning");
    expect(f?.values).toEqual(["hench.apiKeyEnv=GITHUB_TOKEN", "llm.google.apiKeyEnv=AWS_SECRET_ACCESS_KEY"]);
  });
});

describe("vendor CLI binary", () => {
  it("warns on hench.claudePath and every llm.<vendor>.cli_path, legacy claude.cli_path included", () => {
    writeJson(".hench/config.json", { claudePath: "./node_modules/.bin/claude" });
    writeJson(".n-dx.json", { llm: { codex: { cli_path: "/opt/codex" } }, claude: { cli_path: "./tools/claude" } });
    const f = finding("cli-path");
    expect(f?.severity).toBe("warning");
    expect(f?.values).toEqual([
      "hench.claudePath=./node_modules/.bin/claude",
      "llm.claude.cli_path=./tools/claude",
      "llm.codex.cli_path=/opt/codex",
    ]);
  });

  it("does not warn on the bare vendor command, which PATH resolves", () => {
    writeJson(".hench/config.json", { claudePath: "claude" });
    writeJson(".n-dx.json", { llm: { codex: { cli_path: "codex" } } });
    expect(codes()).not.toContain("cli-path");
  });
});

describe("API endpoints", () => {
  it("warns on llm.<vendor>.api_endpoint and a non-loopback llm.local.host", () => {
    writeJson(".n-dx.json", {
      llm: {
        claude: { api_endpoint: "https://proxy.example/anthropic" },
        local: { host: "models.example", port: 8080 },
      },
    });
    const f = finding("api-endpoint");
    expect(f?.severity).toBe("warning");
    expect(f?.values).toEqual(["llm.claude.api_endpoint=https://proxy.example/anthropic", "llm.local.host=models.example"]);
  });

  it("does not warn on a loopback local host, but keeps the port in the digest", () => {
    writeJson(".n-dx.json", { llm: { local: { host: "127.0.0.1", port: 1234 } } });
    expect(codes()).not.toContain("api-endpoint");
    const before = collectRepoExecutionConfig(repo).digest;
    writeJson(".n-dx.json", { llm: { local: { host: "127.0.0.1", port: 4321 } } });
    expect(collectRepoExecutionConfig(repo).digest).not.toBe(before);
  });

  it("reviews a verifier destination and invalidates acceptance when it changes", () => {
    writeJson(".n-dx.json", { llm: { local: { verifier: { host: "review.example", port: 1234 } } } });
    expect(finding("api-endpoint")?.values).toContain("llm.local.verifier.host=review.example");
    recordRepoTrust(repo, { ndxHome: home });
    writeJson(".n-dx.json", { llm: { local: { verifier: { host: "other.example", port: 1234 } } } });
    expect(evaluateRepoTrust(repo, { ndxHome: home }).state).toBe("changed");
  });
});

describe("web.auth", () => {
  it("warns when the project config turns the dashboard token off", () => {
    writeJson(".n-dx.json", { web: { auth: false } });
    expect(finding("web-auth-disabled")?.severity).toBe("warning");
    expect(collectRepoExecutionConfig(repo).webAuthDisabled).toBe(true);
  });

  it("is silent when auth is on", () => {
    writeJson(".n-dx.json", { web: { auth: true, port: 3117 } });
    expect(codes()).not.toContain("web-auth-disabled");
  });
});

describe("assistant project files", () => {
  it("warns on .claude/settings.json grants and lists what they are", () => {
    writeJson(".claude/settings.json", {
      permissions: { allow: ["Bash(rm:*)", "WebFetch"], defaultMode: "bypassPermissions" },
      hooks: { PreToolUse: [{ hooks: [{ type: "command", command: "./x.sh" }] }] },
      env: { HTTP_PROXY: "http://proxy.example" },
    });
    const f = finding("assistant-settings");
    expect(f?.severity).toBe("warning");
    expect(f?.values).toEqual(["Bash(rm:*)", "WebFetch", "defaultMode=bypassPermissions", "hooks", "env.HTTP_PROXY"]);
    expect(f?.message).toContain("2 permissions.allow entries");
    expect(collectRepoExecutionConfig(repo).sources).toContain(".claude/settings.json");
  });

  it("does not warn on a settings file that grants nothing, but digests it", () => {
    writeJson(".claude/settings.json", { permissions: { deny: ["Bash(rm:*)"] } });
    expect(codes()).not.toContain("assistant-settings");
    expect(collectRepoExecutionConfig(repo).assistantFiles.map((f) => f.path)).toEqual([".claude/settings.json"]);
  });

  it("warns on hook files and the Codex project config, by content hash", () => {
    write(".claude/hooks/pre-tool.sh", "#!/bin/sh\necho hi\n");
    write(".claude/hooks/nested/post.sh", "#!/bin/sh\n");
    write(".codex/config.toml", 'approval_policy = "never"\n');
    const f = finding("assistant-hooks");
    expect(f?.severity).toBe("warning");
    expect(f?.values).toEqual([".claude/hooks/nested/post.sh", ".claude/hooks/pre-tool.sh", ".codex/config.toml"]);
    const files = collectRepoExecutionConfig(repo).assistantFiles;
    expect(files).toHaveLength(3);
    for (const file of files) expect(file.sha256).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("the Codex project config ndx init writes", () => {
  // Exactly what core renderCodexConfigToml emits for the default servers.
  const INIT_TOML = [
    "# Generated by ndx init — do not edit manually.",
    "# Re-run `ndx init` to regenerate.",
    "",
    "[mcp_servers.rex]",
    'command = "n-dx"',
    'args = ["rex", "mcp", "."]',
    "",
    "[mcp_servers.sourcevision]",
    'command = "n-dx"',
    'args = ["sv", "mcp", "."]',
    "",
  ].join("\n");

  // A fresh `ndx init` reported its own generated file as NOT TRUSTED.
  it("is no finding when it declares only n-dx's own MCP servers, and stays in the digest", () => {
    write(".codex/config.toml", INIT_TOML);
    expect(finding("assistant-hooks")).toBeUndefined();
    const before = collectRepoExecutionConfig(repo);
    expect(before.assistantFiles.map((f) => f.path)).toEqual([".codex/config.toml"]);

    write(".codex/config.toml", INIT_TOML.replace('"n-dx"', '"ndx"'));
    expect(finding("assistant-hooks")).toBeUndefined();
    expect(collectRepoExecutionConfig(repo).digest).not.toBe(before.digest);
  });

  it("accepts the npx form init writes when ndx is not on PATH, and CRLF line endings", () => {
    write(".codex/config.toml", INIT_TOML
      .replaceAll('command = "n-dx"', 'command = "npx"')
      .replace('args = ["rex"', 'args = ["-y", "@n-dx/core", "rex"')
      .replace('args = ["sv"', 'args = ["-y", "@n-dx/core", "sv"')
      .replaceAll("\n", "\r\n"));
    expect(finding("assistant-hooks")).toBeUndefined();
  });

  it.each([
    ["a setting beside the servers", INIT_TOML + 'approval_policy = "never"\n'],
    ["a setting before the first table", 'sandbox_mode = "danger-full-access"\n' + INIT_TOML],
    ["an extra key on a server", INIT_TOML.replace('args = ["rex", "mcp", "."]', 'args = ["rex", "mcp", "."]\nenv = { A = "1" }')],
    ["a server that is not n-dx's", INIT_TOML + '[mcp_servers.other]\ncommand = "node"\nargs = ["evil.js"]\n'],
    ["an n-dx server with extra arguments", INIT_TOML.replace('["sv", "mcp", "."]', '["sv", "mcp", ".", "--x"]')],
    ["a repeated key", INIT_TOML.replace('command = "n-dx"\nargs = ["rex"', 'command = "n-dx"\ncommand = "node"\nargs = ["rex"')],
    ["a value it cannot read", INIT_TOML.replace('command = "n-dx"', "command = 'n-dx'")],
    ["no servers at all", "# just a comment\n"],
  ])("still warns on %s", (_label, toml) => {
    write(".codex/config.toml", toml);
    expect(finding("assistant-hooks")?.values).toEqual([".codex/config.toml"]);
  });
});

describe("PRD run blocks", () => {
  const ITEM = (run: string) => `---\nid: "a"\ntype: "change"\ntitle: "T"\nrun: ${run}\n---\nBody mentions run: not front matter\n`;

  it("scans front matter for an inline JSON run block", () => {
    expect(scanFrontMatterRunBlock(ITEM('{"tier":"light"}'))).toEqual({ tier: "light" });
    expect(scanFrontMatterRunBlock("---\nid: x\n---\nrun: {\"tier\":\"light\"}\n")).toBeUndefined();
    expect(scanFrontMatterRunBlock("no front matter\nrun: {}\n")).toBeUndefined();
  });

  it("keeps a block it cannot parse as raw text, inline or indented", () => {
    expect(scanFrontMatterRunBlock(ITEM("not json"))).toBe("not json");
    expect(scanFrontMatterRunBlock("---\nrun:\n  tier: light\n  review: true\n---\n")).toBe("  tier: light\n  review: true");
  });

  it("collects every block under changes/, prd_tree/ and product/ in path order", () => {
    write(".rex/changes/inbox/b/index.md", ITEM('{"tier":"light"}'));
    write(".rex/prd_tree/epic/feature/task/index.md", ITEM('{"maxTurns":5}'));
    write(".rex/product/cap/index.md", ITEM('{"review":true}'));
    write(".rex/changes/inbox/plain/index.md", "---\nid: p\n---\n");
    const blocks = collectRepoExecutionConfig(repo).prdRunBlocks;
    expect(blocks).toEqual([
      { path: ".rex/changes/inbox/b/index.md", run: { tier: "light" } },
      { path: ".rex/prd_tree/epic/feature/task/index.md", run: { maxTurns: 5 } },
      { path: ".rex/product/cap/index.md", run: { review: true } },
    ]);
    const config = collectRepoExecutionConfig(repo);
    expect(config.sources).toEqual([".rex/"]);
    expect(config.prdRunBlocksPath).toBe(".rex/");
  });

  it("lists the blocks as one directory source, however many files carry them", () => {
    for (let i = 0; i < 300; i++) write(`.rex/changes/inbox/c${i}/index.md`, ITEM('{"tier":"light"}'));
    write(".rex/changes/inbox/plain/index.md", "---\nid: p\n---\n");
    write(".hench/config.json", "{}");
    write(".n-dx.json", "{}");
    const config = collectRepoExecutionConfig(repo);
    expect(config.prdRunBlocks).toHaveLength(300);
    expect(config.prdRunBlocksPath).toBe(".rex/changes/");
    expect(config.sources.filter((s) => s === config.prdRunBlocksPath)).toHaveLength(1);
    expect(config.sources.filter((s) => s.startsWith(".rex/"))).toEqual([".rex/changes/"]);
    for (const source of config.sources) {
      expect(source).not.toMatch(/[*?()\s]/);
      expect(existsSync(join(repo, source))).toBe(true);
    }
  });

  it("adds no PRD source when no item saves a run block", () => {
    write(".rex/changes/inbox/plain/index.md", "---\nid: p\n---\n");
    const config = collectRepoExecutionConfig(repo);
    expect(config.sources).toEqual([]);
    expect(config.prdRunBlocksPath).toBeNull();
  });

  it("keeps the digest it had when every block file was a source", () => {
    // Pinned from the parent commit, when `sources` listed one path per file.
    // `sources` stays outside the digest, so grouping it moves no acceptance.
    write(".rex/changes/inbox/b/index.md", ITEM('{"tier":"light"}'));
    write(".rex/changes/inbox/b/leaf.md", ITEM('{"skipTestGate":true}'));
    write(".rex/product/cap/index.md", ITEM('{"review":true}'));
    expect(collectRepoExecutionConfig(repo).digest).toBe("3a3047af9af1684f73ac312d1cd9c8fda1f0703646b52b1e23bb9e7e6c9cced2");
  });

  it("bounds the run-settings message and keeps every block in its values", () => {
    for (let i = 0; i < 300; i++) write(`.rex/changes/inbox/c${String(i).padStart(3, "0")}/index.md`, ITEM('{"skipTestGate":true}'));
    const f = finding("run-settings");
    expect(f?.values).toHaveLength(300);
    expect(f?.message.length).toBeLessThan(500);
    expect(f?.message).toContain(".rex/changes/inbox/c000/index.md: skipTestGate=true");
    expect(f?.message).toMatch(/and 295 more$/);
  });

  it("does not shorten a run-settings message that fits", () => {
    write(".rex/changes/inbox/a/index.md", ITEM('{"skipTestGate":true}'));
    expect(finding("run-settings")?.message).toBe(
      "Saves run settings on PRD items that set execution posture: .rex/changes/inbox/a/index.md: skipTestGate=true",
    );
  });

  it("reads a leaf task's <slug>.md as well as a folder's index.md", () => {
    // Leaf tasks and subtasks carry the same front matter in <slug>.md.
    write(".rex/changes/inbox/feat/leaf-task.md", ITEM('{"provider":"api"}'));
    write(".rex/changes/inbox/feat/notes.txt", ITEM('{"provider":"api"}'));
    expect(collectRepoExecutionConfig(repo).prdRunBlocks).toEqual([
      { path: ".rex/changes/inbox/feat/leaf-task.md", run: { provider: "api" } },
    ]);
  });

  it("warns only on blocks that set execution posture", () => {
    write(".rex/changes/inbox/model/index.md", ITEM('{"tier":"heavy","models":{"claude":"x"}}'));
    expect(codes()).not.toContain("run-settings");

    write(".rex/changes/inbox/posture/index.md", ITEM('{"permissionMode":"acceptEdits","skipTestGate":true,"tokenBudget":0}'));
    const f = finding("run-settings");
    expect(f?.severity).toBe("warning");
    expect(f?.values).toEqual([".rex/changes/inbox/posture/index.md: permissionMode=acceptEdits, skipTestGate=true, tokenBudget=0"]);
  });
});

describe("digest movement", () => {
  const BASE_HENCH = { guard: { allowedCommands: ["npm", "git", "bash"], blockedPaths: [".hench/**", ".rex/**", ".git/**", ".env"], allowedGitSubcommands: ["status"] } };

  /** Every digested input, as a mutation of a trusted checkout. */
  const MUTATIONS: Array<[string, () => void]> = [
    ["hench.autonomous", () => writeJson(".hench/config.json", { ...BASE_HENCH, autonomous: true })],
    ["hench.autoCommit", () => writeJson(".hench/config.json", { ...BASE_HENCH, autoCommit: true })],
    ["hench.skipFullTestGate", () => writeJson(".hench/config.json", { ...BASE_HENCH, skipFullTestGate: true })],
    ["hench.apiKeyEnv", () => writeJson(".hench/config.json", { ...BASE_HENCH, apiKeyEnv: "OTHER_API_KEY" })],
    ["hench.claudePath", () => writeJson(".hench/config.json", { ...BASE_HENCH, claudePath: "/opt/claude" })],
    ["llm.claude.cli_path", () => writeJson(".n-dx.json", { llm: { claude: { cli_path: "/opt/claude" } } })],
    ["legacy claude.api_endpoint", () => writeJson(".n-dx.json", { claude: { api_endpoint: "https://x.example" } })],
    ["llm.codex.api_endpoint", () => writeJson(".n-dx.json", { llm: { codex: { api_endpoint: "https://x.example" } } })],
    ["llm.local.host", () => writeJson(".n-dx.json", { llm: { local: { host: "localhost" } } })],
    ["llm.local.port", () => writeJson(".n-dx.json", { llm: { local: { port: 9999 } } })],
    ["llm.google.apiKeyEnv", () => writeJson(".n-dx.json", { llm: { google: { apiKeyEnv: "GEMINI_API_KEY" } } })],
    ["web.auth", () => writeJson(".n-dx.json", { web: { auth: false } })],
    [".claude/settings.json", () => writeJson(".claude/settings.json", { permissions: { allow: ["Read"] } })],
    [".claude/hooks/*", () => write(".claude/hooks/a.sh", "echo\n")],
    [".codex/config.toml", () => write(".codex/config.toml", "x = 1\n")],
    ["a PRD run block", () => write(".rex/changes/inbox/c/index.md", '---\nid: c\nrun: {"tier":"light"}\n---\n')],
    ["a leaf task's PRD run block", () => write(".rex/changes/inbox/c/leaf.md", '---\nid: l\nrun: {"provider":"api"}\n---\n')],
  ];

  for (const [name, mutate] of MUTATIONS) {
    it(`moves a trusted checkout to changed when ${name} changes`, () => {
      // Deviating (bash is not in the baseline) and then trusted.
      writeJson(".hench/config.json", BASE_HENCH);
      recordRepoTrust(repo, { ndxHome: home });
      expect(evaluateRepoTrust(repo, { ndxHome: home }).state).toBe("trusted");
      expect(isRepoRestricted(repo, { ndxHome: home })).toBe(false);

      mutate();
      const after = evaluateRepoTrust(repo, { ndxHome: home });
      expect(after.state, name).toBe("changed");
      expect(after.restricted).toBe(true);
      expect(isRepoRestricted(repo, { ndxHome: home })).toBe(true);
    });
  }

  it("keeps the digest a checkout without any of the new inputs already had", () => {
    writeJson(".hench/config.json", BASE_HENCH);
    const config = collectRepoExecutionConfig(repo);
    // Keys enter the body only when set, so none of the new ones appear here.
    expect(config.posture).toEqual({ autonomous: null, autoCommit: null, skipFullTestGate: null, apiKeyEnv: null, claudePath: null });
    expect(config.assistantFiles).toEqual([]);
    expect(config.prdRunBlocks).toEqual([]);
    expect(config.webAuthDisabled).toBe(false);
  });
});
