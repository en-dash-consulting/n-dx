import { describe, it, expect } from 'vitest';
import { MCP_CONTRACT, contractToolNames, contractOperation, ROLE_OPERATIONS, contractDecision, contractCanContinue } from '../helpers/hench-mcp-contract.js';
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

const binding = (role = 'executor') => ({
  version: 1, role, assignedTaskId: 'assigned-task', assignedRoot: '/verified/checkout',
  checkoutIdentity: 'worktree-1', executionTrusted: true, mandatoryFresh: false,
  argumentPolicyDigest: 'args-1', executionTrustDigest: 'trust-1', confinementDigest: 'sandbox-1',
  servers: Object.entries(MCP_CONTRACT).map(([name, entry]) => ({
    name, identity: `${name}-install-1`, transport: 'stdio',
    toolNames: contractToolNames(name), resourceUris: entry.resources,
  })),
});
const call = (authority, name, args = {}) => contractDecision(authority, 'rex', 'tools/call', { name, arguments: args });

describe('managed authority handoff oracle (not runtime enforcement)', () => {
  it.each(['executor', 'self-review'])('%s receives only scoped mutation rights', role => {
    const authority = binding(role);
    for (const [name, key, args] of [
      ['update_task_status', 'id', { status: 'in_progress' }],
      ['append_log', 'itemId', { event: 'progress' }],
    ]) {
      expect(call(authority, name, { ...args, [key]: 'assigned-task' })).toBe('allow');
      expect(call(authority, name, { ...args, [key]: 'foreign-task' })).toBe('deny');
      expect(call(authority, name, args)).toBe('deny');
    }
    const completion = { id: 'assigned-task', status: 'completed', resolutionType: 'code-change' };
    expect(call(authority, 'update_task_status', completion)).toBe('hold');
    expect(call(authority, 'update_task_status', { ...completion, force: true })).toBe('hold');
    expect(call(authority, 'add_item', { title: 'Follow-up' })).toBe('allow');
    expect(call(authority, 'place_change', { id: 'CH-1', target: 'A1.1' })).toBe('allow');
    for (const name of ['claim_task', 'release_task', 'edit_item', 'apply_change', 'merge_items']) {
      expect(call(authority, name)).toBe('deny');
    }
  });
  it('keeps independent review read-only and execution conditional on role AND trust', () => {
    const review = binding('independent-review');
    for (const name of MCP_CONTRACT.rex.persist) expect(call(review, name)).toBe('deny');
    expect(call(review, 'place_change', { target: 'A1' })).toBe('deny');
    expect(call(review, 'merge_items', { preview: true })).toBe('allow');
    expect(call(review, 'verify_criteria')).toBe('allow');
    expect(call(review, 'verify_criteria', { runTests: true })).toBe('deny');
    expect(call(binding(), 'verify_criteria', { runTests: true })).toBe('allow');
    expect(call({ ...binding(), executionTrusted: false }, 'verify_criteria', { runTests: true })).toBe('deny');
  });
  it('refuses managed HTTP tools and resources before dispatch, and unknown operations', () => {
    const authority = binding();
    for (const server of authority.servers) {
      expect(contractDecision(authority, server.name, 'resources/read', { uri: server.resourceUris[0] })).toBe('allow');
      server.transport = 'http';
      expect(contractDecision(authority, server.name, 'resources/read', { uri: server.resourceUris[0] })).toBe('deny');
      expect(contractDecision(authority, server.name, 'tools/call', { name: server.toolNames[0] })).toBe('deny');
    }
    expect(contractDecision(binding(), 'substituted', 'resources/read', { uri: 'rex://prd' })).toBe('deny');
    expect(contractDecision(binding(), 'rex', 'unsupported/operation')).toBe('deny');
  });
  it('compares effective rights across executor/self-review and revalidates continuation', () => {
    const before = binding();
    const after = binding('self-review');
    after.servers.reverse();
    after.servers.forEach(server => server.toolNames.reverse());
    expect(contractCanContinue(before, after)).toBe(false);
    expect(contractCanContinue(before, after, false)).toBe(false);
    expect(contractCanContinue(before, after, true)).toBe(true);
    for (const field of ['assignedTaskId', 'assignedRoot', 'checkoutIdentity', 'argumentPolicyDigest', 'executionTrustDigest', 'confinementDigest']) {
      expect(contractCanContinue(before, { ...after, [field]: 'changed' }, true)).toBe(false);
    }
    for (const field of ['identity', 'transport', 'toolNames', 'resourceUris']) {
      const changed = structuredClone(after);
      changed.servers[0][field] = Array.isArray(changed.servers[0][field]) ? [] : 'changed';
      expect(contractCanContinue(before, changed, true)).toBe(false);
    }
    expect(contractCanContinue(before, binding('independent-review'), true)).toBe(false);
    expect(contractCanContinue(binding('independent-review'), before, true)).toBe(false);
    expect(contractCanContinue(binding('independent-review'), binding('independent-review'), true)).toBe(false);
    expect(contractCanContinue(before, { ...after, mandatoryFresh: true }, true)).toBe(false);
    expect(contractCanContinue(before, { ...after, assignedTaskId: undefined }, true)).toBe(false);
  });
});
