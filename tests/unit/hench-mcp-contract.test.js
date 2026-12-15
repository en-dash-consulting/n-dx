import { describe, it, expect } from 'vitest';
import { MCP_CONTRACT, contractToolNames, contractOperation, ROLE_OPERATIONS } from '../helpers/hench-mcp-contract.js';
import { getMcpServers, getAutoApprovedToolIds, renderClaudeMd } from '../../packages/core/assistant-assets.js';

describe('Hench authority contract (specification, not server enforcement)', () => {
  it('keeps name-only unattended grants limited to pure lookups', () => {
    for (const [name, server] of Object.entries(getMcpServers())) {
      expect([...server.tools.read, ...server.tools.write].sort()).toEqual(contractToolNames(name));
      expect([...server.tools.read].sort()).toEqual([...MCP_CONTRACT[name].read].sort());
      for (const mixed of MCP_CONTRACT[name].mixed) {
        expect(getAutoApprovedToolIds('claude')).not.toContain(`mcp__${name}__${mixed}`);
      }
    }
  });
  it.each([
    ['merge_items', {}, 'persist'], ['merge_items', { preview: false }, 'persist'],
    ['merge_items', { preview: true }, 'preview'],
    ['reorganize', {}, 'preview'], ['reorganize', { accept: '' }, 'preview'],
    ['reorganize', { accept: 'all' }, 'persist'], ['reorganize', { accept: '1,3' }, 'persist'],
    ['place_change', {}, 'preview'], ['place_change', { target: 'A1.1' }, 'persist'],
    ['place_change', { propose: { type: 'capability', under: 'A1', title: 'New' } }, 'persist'],
    ['verify_criteria', {}, 'read'], ['verify_criteria', { runTests: false }, 'read'],
    ['verify_criteria', { runTests: true }, 'execute'],
  ])('%s classifies %j as %s after schema validation', (name, args, operation) => {
    expect(contractOperation('rex', name, args)).toBe(operation);
  });
  it('denies unknown and substituted servers and names', () => {
    expect(contractOperation('unknown', 'get_item')).toBe('deny');
    expect(contractOperation('toString', 'get_item')).toBe('deny');
    expect(contractOperation('sourcevision', 'get_item')).toBe('deny');
    expect(contractOperation('rex', 'unknown')).toBe('deny');
    expect(contractOperation('rex', 'get_item', null)).toBe('deny');
  });
  it.each([
    ['executor', ['read', 'preview', 'execute', 'repair']],
    ['self-review', ['read', 'preview', 'execute', 'repair']],
    ['independent-review', ['read', 'preview']],
    ['hench', ['read', 'preview', 'execute', 'persist']],
  ])('pins the full operation set for %s', (role, operations) => {
    expect([...ROLE_OPERATIONS[role]].sort()).toEqual(operations.sort());
  });

  it('distinguishes the current execution gate from the managed contract', () => {
    const entry = renderClaudeMd().split('\n').find(line => line.startsWith('- `verify_criteria`'));
    expect(entry).toContain('trusted repository test command');
    expect(entry).toContain('managed contract also requires role permission');
  });
});
