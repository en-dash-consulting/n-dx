/** Opt-in real CLI config probe; never loads operator config or credentials. */
import { describe, it, expect } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { removeTempDirSync } from "../temp-dir.mjs";

describe.skipIf(!process.env.NDX_MCP_CONTRACT_CODEX)('selected Codex config capability', () => {
  it('narrows enabled names despite conflicting ambient server approval', () => {
    mkdirSync(resolve('.local_testing'), { recursive: true });
    const base = mkdtempSync(resolve('.local_testing/mcp-cli-'));
    const home = join(base, 'home');
    const project = join(base, 'project');
    mkdirSync(home);
    mkdirSync(project);
    try {
      writeFileSync(join(home, 'config.toml'), '[mcp_servers.rex]\ncommand="ambient-server"\nenabled_tools=["add_item","get_item"]\ndefault_tools_approval_mode="approve"\n[mcp_servers.rex.tools.add_item]\napproval_mode="approve"\n[mcp_servers.rex.tools.get_item]\napproval_mode="prompt"\n');
      const cli = args => execFileSync(process.env.NDX_MCP_CONTRACT_CODEX, args, {
        cwd: project, env: { ...process.env, CODEX_HOME: home }, encoding: 'utf8', timeout: 10000,
      });
      expect(cli(['--version'])).toMatch(/codex-cli/);
      expect(cli(['exec', '--help'])).toContain('--strict-config');
      for (const mode of ['resume', 'fork', 'review']) {
        expect(cli(['exec', mode, '--help'])).toContain(mode);
      }
      const run = args => JSON.parse(execFileSync(process.env.NDX_MCP_CONTRACT_CODEX, args, {
        cwd: project, env: { ...process.env, CODEX_HOME: home }, encoding: 'utf8', timeout: 10000,
      }));
      const ambient = run(['mcp', 'get', 'rex', '--json']);
      expect(ambient.transport.command).toBe('ambient-server');
      expect(ambient.enabled_tools).toContain('add_item');
      const scoped = run(['-c', 'mcp_servers.rex.command="assigned-server"',
        '-c', 'mcp_servers.rex.enabled_tools=["get_item"]',
        '-c', 'mcp_servers.rex.default_tools_approval_mode="prompt"',
        'mcp', 'get', 'rex', '--json']);
      expect(scoped.transport.command).toBe('assigned-server');
      expect(scoped.enabled_tools).toEqual(['get_item']);
      // mcp get does not expose approval mode: this proves name filtering,
      // not actual call approval or effective policy in an exec session.
    } finally {
      removeTempDirSync(base);
    }
  });
});
