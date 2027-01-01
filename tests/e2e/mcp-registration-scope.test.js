/**
 * `ndx init` no longer registers local-scope MCP servers by default — it
 * relies on the tracked, cwd-relative `.mcp.json` instead (see
 * mcp-json-tracked.test.js). `--mcp-scope=local` restores the legacy
 * `claude mcp add --scope local` path for people who cannot rely on
 * `.mcp.json` being picked up, and in that mode `ndx init <dir>` must still
 * register against `<dir>`, not the shell's current directory.
 *
 * `registerMcpServers` shells out to `claude mcp remove` / `claude mcp add`
 * without a `cwd`, so the child inherits the caller's working directory. Since
 * `claude mcp add --scope local` is stored per-directory,
 * `cd ~/repoA && ndx init --mcp-scope=local ~/repoB` stripped repoA's
 * rex/sourcevision registrations and replaced them with entries pointing at
 * repoB. Observed in the wild via the E2E suite: the developer's own repo
 * ended up with two MCP servers aimed at a deleted temp directory.
 *
 * Both halves matter and are asserted separately: the entries must land under
 * the initialised project, and their target argument must be that project.
 *
 * Runs against the real `claude` binary inside a throwaway CLAUDE_CONFIG_DIR,
 * so it exercises the actual registration path without touching the
 * developer's config. Skipped when claude is not installed.
 *
 * @see packages/core/claude-integration.js — registerMcpServers
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtemp, readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { basename, join } from "node:path";
import { tmpdir } from "node:os";
import { CLI_PATH, DEFAULT_TIMEOUT, hermeticEnv } from "./e2e-helpers.js";
import { removeTempDir } from "../temp-dir.mjs";

/**
 * `claude` resolves the project key through realpath, so these tests compare on
 * the last segment rather than the raw temp path (/var vs /private/var on
 * macOS). Use `basename`, not a `split("/")`: on Windows the config key comes
 * back with forward slashes while `mkdtemp` returns backslashes, so splitting on
 * "/" alone reduced one side to its last segment and left the other as a full
 * `C:\...` path, and the two could never match. `basename` splits on both
 * separators on win32 and on "/" alone on POSIX — where a backslash is a legal
 * filename character — which is the platform-correct rule in each case.
 */
const base = (p) => basename(p);

/** Is the real claude CLI installed? */
function claudeAvailable() {
  return spawnSync("claude", ["--version"], { stdio: "ignore" }).status === 0;
}

const HAS_CLAUDE = claudeAvailable();

/**
 * The harness env with the real `claude` on PATH. The harness forces its own
 * throwaway CLAUDE_CONFIG_DIR; these tests read the registrations back, so
 * each uses a throwaway directory of its own instead.
 */
const claudeEnv = () => ({ ...hermeticEnv(process.env, { tools: ["claude"] }), CLAUDE_CONFIG_DIR: configDir });

let projectDir;
let cwdDir;
let configDir;

beforeEach(async () => {
  projectDir = await mkdtemp(join(tmpdir(), "ndx-mcp-scope-project-"));
  cwdDir = await mkdtemp(join(tmpdir(), "ndx-mcp-scope-cwd-"));
  configDir = await mkdtemp(join(tmpdir(), "ndx-mcp-scope-config-"));
});

afterEach(async () => {
  for (const d of [projectDir, cwdDir, configDir]) {
    await removeTempDir(d);
  }
});

/** Every mcpServers map in a claude config, keyed by the project it belongs to. */
async function readRegistrations() {
  const path = join(configDir, ".claude.json");
  if (!existsSync(path)) return {};
  const config = JSON.parse(await readFile(path, "utf-8"));
  const byProject = {};
  for (const [project, entry] of Object.entries(config.projects ?? {})) {
    const servers = entry?.mcpServers;
    if (servers && Object.keys(servers).length > 0) byProject[project] = servers;
  }
  if (config.mcpServers && Object.keys(config.mcpServers).length > 0) {
    byProject["<global>"] = config.mcpServers;
  }
  return byProject;
}

describe.skipIf(!HAS_CLAUDE)("ndx init MCP registration scope (default — tracked .mcp.json)", () => {
  it("makes no local-scope registration at all by default", async () => {
    execFileSync("node", [CLI_PATH, "init", "--provider=claude", projectDir], {
      encoding: "utf-8",
      timeout: DEFAULT_TIMEOUT,
      stdio: "pipe",
      cwd: cwdDir,
      env: claudeEnv(),
    });

    const byProject = await readRegistrations();
    expect(
      Object.keys(byProject),
      "default init must not call `claude mcp add` — it relies on tracked .mcp.json instead",
    ).toEqual([]);
  });
});

describe.skipIf(!HAS_CLAUDE)("ndx init MCP registration scope (--mcp-scope=local)", () => {
  it("registers against the initialised project, not the caller's cwd", async () => {
    execFileSync("node", [CLI_PATH, "init", "--provider=claude", "--mcp-scope=local", projectDir], {
      encoding: "utf-8",
      timeout: DEFAULT_TIMEOUT,
      stdio: "pipe",
      cwd: cwdDir,
      env: claudeEnv(),
    });

    const byProject = await readRegistrations();
    const projects = Object.keys(byProject);

    expect(
      projects.map(base),
      `MCP servers were registered under ${projects.join(", ")}, ` +
        `but the project being initialised was ${projectDir}. ` +
        `registerMcpServers must pass cwd so the child claude does not use ` +
        `the caller's working directory.`,
    ).not.toContain(base(cwdDir));

    expect(projects.length, "init registered no MCP servers at all").toBeGreaterThan(0);
    expect(projects.map(base)).toContain(base(projectDir));
  });

  it("points every server at a cwd-relative project, never an absolute one", async () => {
    // The entry is keyed under the initialised project (asserted above), but
    // its recorded argv must stay cwd-relative. Claude Code applies a
    // repository's local-scope entry to sessions started in that repository's
    // other linked worktrees, so an absolute directory here pins all of them
    // to one checkout — the defect that sent a worktree run's
    // `update_task_status` into the main checkout.
    execFileSync("node", [CLI_PATH, "init", "--provider=claude", "--mcp-scope=local", projectDir], {
      encoding: "utf-8",
      timeout: DEFAULT_TIMEOUT,
      stdio: "pipe",
      cwd: cwdDir,
      env: claudeEnv(),
    });

    const byProject = await readRegistrations();
    const offenders = [];

    for (const [project, servers] of Object.entries(byProject)) {
      for (const [name, cfg] of Object.entries(servers)) {
        const target = Array.isArray(cfg?.args) ? cfg.args[cfg.args.length - 1] : undefined;
        if (target !== ".") {
          offenders.push(`${project} → ${name} targets ${target ?? "(none)"}`);
        }
      }
    }

    expect(
      offenders,
      `Every registered server must record "." as its project directory, so each ` +
        `worktree's session resolves its own. Offenders:\n  ${offenders.join("\n  ")}`,
    ).toEqual([]);
  });

  it("leaves other projects' registrations alone", async () => {
    // The remove-then-add cycle only touches local scope now, but with the
    // wrong cwd it would still strip whatever the caller's directory had
    // registered, which is how a developer lost their working registrations
    // to a test.
    execFileSync(
      "claude",
      ["mcp", "add", "unrelated", "--", "node", "/tmp/unrelated.js"],
      {
        stdio: "ignore",
        timeout: DEFAULT_TIMEOUT,
        cwd: cwdDir,
        env: claudeEnv(),
      },
    );

    execFileSync("node", [CLI_PATH, "init", "--provider=claude", "--mcp-scope=local", projectDir], {
      encoding: "utf-8",
      timeout: DEFAULT_TIMEOUT,
      stdio: "pipe",
      cwd: cwdDir,
      env: claudeEnv(),
    });

    const byProject = await readRegistrations();
    const callerEntry = Object.entries(byProject).find(([p]) => base(p) === base(cwdDir));

    expect(
      callerEntry?.[1] ? Object.keys(callerEntry[1]) : [],
      "init removed or replaced a registration belonging to the caller's directory",
    ).toContain("unrelated");
  });
});

describe("ndx init MCP registration scope (availability)", () => {
  it("states whether the scope check actually ran", () => {
    expect(typeof HAS_CLAUDE).toBe("boolean");
  });
});
