import { describe, it, expect } from 'vitest';
import { MCP_CONTRACT, contractToolNames, contractOperation, ROLE_OPERATIONS, contractDecision, contractCanContinue, contractValidBinding, contractSameAuthority, contractReviewRecovery, contractOrientationFork, contractServerIdentity } from '../helpers/hench-mcp-contract.js';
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
    ['executor', ['read', 'preview', 'repair']],
    ['self-review', ['read', 'preview', 'repair']],
    ['independent-review', ['read', 'preview']],
    ['hench', ['read', 'preview', 'persist']],
  ])('pins the full operation set for %s', (role, operations) => {
    expect([...ROLE_OPERATIONS[role]].sort()).toEqual(operations.sort());
  });

  it('distinguishes the current execution gate from the managed contract', () => {
    const entry = renderClaudeMd().split('\n').find(line => line.startsWith('- `verify_criteria`'));
    expect(entry).toContain('trusted repository test command');
    expect(entry).toContain('managed MCP contract requires mapping only');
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
const verified = { argumentsValid: true, identityVerified: true, holdRecorded: true };
const call = (authority, name, args = {}, evidence = verified) => contractDecision(authority, 'rex', 'tools/call', { name, arguments: args }, evidence);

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
    expect(call(authority, 'place_change', { id: 'CH-1', target: 'A1.1', relation: 'touches' })).toBe('allow');
    for (const name of ['claim_task', 'release_task', 'edit_item', 'apply_change', 'merge_items']) {
      expect(call(authority, name)).toBe('deny');
    }
  });
  it('keeps independent review read-only and denies managed execution even with trust', () => {
    const review = binding('independent-review');
    for (const name of MCP_CONTRACT.rex.persist) expect(call(review, name)).toBe('deny');
    expect(call(review, 'place_change', { target: 'A1' })).toBe('deny');
    expect(call(review, 'merge_items', { preview: true })).toBe('allow');
    expect(call(review, 'verify_criteria')).toBe('allow');
    expect(call(review, 'verify_criteria', { runTests: true })).toBe('deny');
    expect(call(binding(), 'verify_criteria', { runTests: true })).toBe('deny');
    expect(call({ ...binding(), executionTrusted: false }, 'verify_criteria', { runTests: true })).toBe('deny');
  });
  it('refuses managed HTTP tools and resources before dispatch, and unknown operations', () => {
    const authority = binding();
    for (const server of authority.servers) {
      expect(contractDecision(authority, server.name, 'resources/read', { uri: server.resourceUris[0] }, verified)).toBe('allow');
      const params = { name: server.name === 'rex' ? 'get_capabilities' : 'get_overview' };
      expect(contractDecision(authority, server.name, 'tools/call', params, verified)).toBe('allow');
      server.transport = 'http';
      expect(contractDecision(authority, server.name, 'resources/read', { uri: server.resourceUris[0] }, verified)).toBe('deny');
      expect(contractDecision(authority, server.name, 'tools/call', params, verified)).toBe('deny');
      server.transport = 'stdio';
    }
    expect(contractDecision(binding(), 'substituted', 'resources/read', { uri: 'rex://prd' }, verified)).toBe('deny');
    expect(contractDecision(binding(), 'rex', 'unsupported/operation', { name: 'get_capabilities' }, verified)).toBe('deny');
  });
  it('compares effective rights across executor/self-review and revalidates continuation', () => {
    const before = binding();
    const after = binding('self-review');
    after.servers.reverse();
    after.servers.forEach(server => server.toolNames.reverse());
    expect(contractCanContinue(before, after)).toBe(false);
    expect(contractCanContinue(before, after, false)).toBe(false);
    expect(contractSameAuthority(before, after)).toBe(true);
    expect(contractCanContinue(before, after, true)).toBe(false);
    expect(contractCanContinue(before, before, true)).toBe(true);
    for (const field of ['assignedTaskId', 'checkoutIdentity', 'argumentPolicyDigest', 'executionTrustDigest', 'confinementDigest']) {
      expect(contractCanContinue(before, { ...before, [field]: 'changed' }, true)).toBe(false);
    }
    expect(contractCanContinue(before, { ...before, assignedRoot: '/verified/sibling' }, true)).toBe(false);
    for (const field of ['identity', 'transport', 'toolNames', 'resourceUris']) {
      const changed = structuredClone(before);
      changed.servers[0][field] = Array.isArray(changed.servers[0][field]) ? [] : 'changed';
      expect(contractCanContinue(before, changed, true)).toBe(false);
    }
    expect(contractCanContinue(before, binding('independent-review'), true)).toBe(false);
    expect(contractCanContinue(binding('independent-review'), before, true)).toBe(false);
    expect(contractCanContinue(binding('independent-review'), binding('independent-review'), true)).toBe(false);
    expect(contractCanContinue(before, { ...before, mandatoryFresh: true }, true)).toBe(false);
    expect(contractCanContinue(before, { ...before, assignedTaskId: undefined }, true)).toBe(false);
  });
});

describe('revised contract boundaries', () => {
  it.each(['executor', 'self-review'])('%s denies destructive state, run overrides and amendments', role => {
    const b = binding(role);
    for (const status of ['in_progress', 'pending', 'failing', 'blocked', 'deferred'])
      expect(call(b, 'update_task_status', { id: b.assignedTaskId, status })).toBe('allow');
    for (const status of ['deleted', 'cancelled'])
      expect(call(b, 'update_task_status', { id: b.assignedTaskId, status, force: true })).toBe('deny');
    expect(call(b, 'update_task_status', { id: b.assignedTaskId, status: 'completed' }, { ...verified, holdRecorded: false })).toBe('deny');
    for (const run of [null, {}, { tier: 'heavy' }])
      expect(call(b, 'add_item', { title: 'Next', run })).toBe('deny');
    expect(call(b, 'add_item', { title: 'Next' })).toBe('allow');
    expect(call(b, 'place_change', { id: 'CH-1' })).toBe('allow');
    expect(call(b, 'place_change', { id: 'CH-1', target: 'A1', relation: 'touches' })).toBe('allow');
    for (const args of [{ target: 'A1' }, { target: 'A1', relation: 'amends' }, { relation: 'touches' },
      { target: 'A1', relation: 'touches', proposed: 'text' }, { criteria: {} }, { summary: 'text' }, { propose: {} }])
      expect(call(b, 'place_change', { id: 'CH-1', ...args })).toBe('deny');
  });
  it('requires strict validation and verified identity before any allowance', () => {
    for (const role of Object.keys(ROLE_OPERATIONS)) {
      expect(call(binding(role), 'get_capabilities')).toBe('allow');
      for (const evidence of [{}, { ...verified, argumentsValid: false }, { ...verified, identityVerified: false }]) {
        expect(call(binding(role), 'get_capabilities', { undeclared: true }, evidence)).toBe('deny');
        expect(call(binding(role), 'add_item', null, evidence)).toBe('deny');
      }
      expect(call(binding(role), 'verify_criteria', { runTests: true })).toBe('deny');
    }
  });
  it('rejects malformed bindings and duplicate servers on calls and continuation', () => {
    expect(contractValidBinding(binding())).toBe(true);
    for (const b of [null, {}, { ...binding(), servers: null },
      { ...binding(), servers: [binding().servers[0], binding().servers[0]] },
      { ...binding(), role: ['hench'] }, { ...binding(), assignedRoot: 'relative' },
      { ...binding(), servers: [{ ...binding().servers[0], name: ['rex'] }] },
      { ...binding(), executionTrusted: 'true' }]) {
      expect(contractValidBinding(b)).toBe(false);
      expect(call(b, 'get_capabilities')).toBe('deny');
      expect(contractCanContinue(binding(), b, true)).toBe(false);
    }
  });
  it('starts every new review fresh but permits one verified missing-report recovery', () => {
    expect(contractCanContinue(binding(), binding('self-review'), true, 'new-review')).toBe(false);
    for (const role of ['self-review', 'independent-review']) {
      const b = { ...binding(role), mandatoryFresh: true };
      const regular = binding(role);
      expect(contractCanContinue(regular, regular, true)).toBe(false);
      const attempt = { id: 'attempt', nextId: 'attempt', sessionId: 'review-session', nextSessionId: 'review-session', verified: true, missingReport: true, recoveries: 0 };
      expect(contractReviewRecovery(b, b, attempt, true)).toBe(true);
      for (const change of [{ recoveries: 1 }, { nextId: 'new' }, { nextSessionId: 'executor' }, { verified: false }, { missingReport: false }])
        expect(contractReviewRecovery(b, b, { ...attempt, ...change }, true)).toBe(false);
      expect(contractReviewRecovery(b, b, attempt, false)).toBe(false);
      expect(contractReviewRecovery(b, { ...b, assignedTaskId: 'other' }, attempt, true)).toBe(false);
    }
  });
  it('forks authority-free orientation only into a freshly verified task on the same checkout', () => {
    const b = binding();
    const orientation = { assignedRoot: b.assignedRoot, checkoutIdentity: b.checkoutIdentity, confinementDigest: b.confinementDigest };
    const evidence = { mode: 'fork', cliPreservesAuthority: true, orientationVerified: true, freshBindingVerified: true };
    expect(contractOrientationFork(orientation, b, evidence)).toBe(true);
    for (const change of [{ role: 'executor' }, { assignedTaskId: 'old' }, { servers: [] }, { assignedRoot: '/other' }, { confinementDigest: 'other' }])
      expect(contractOrientationFork({ ...orientation, ...change }, b, evidence)).toBe(false);
    expect(contractOrientationFork(orientation, b, { ...evidence, mode: 'resume' })).toBe(false);
    expect(contractOrientationFork(orientation, b, {})).toBe(false);
    expect(contractCanContinue(b, { ...b, assignedTaskId: 'next-batch-task' }, true)).toBe(false);
  });
});

describe('server identity projection', () => {
  it('keeps stable executable/install/project/environment separate from launch handoff', () => {
    const launch = { stable: { executable: '/verified/node', installation: 'install-digest', project: '/verified/checkout', argv: ['rex', 'mcp'], environmentDigest: 'env-digest' },
      handoff: { role: 'executor', task: 'task-1', policy: 'policy-1' }, temporary: { socket: 'launch-1' } };
    const identity = contractServerIdentity(launch);
    expect(identity).toMatch(/^[a-f0-9]{64}$/);
    expect(contractServerIdentity({ ...launch, handoff: { role: 'self-review', task: 'task-2', policy: 'policy-2' }, temporary: { socket: 'launch-2' } })).toBe(identity);
    expect(contractServerIdentity({ ...launch, stable: { ...launch.stable, argv: ['sourcevision', 'mcp'] } })).not.toBe(identity);
    expect(contractServerIdentity({ ...launch, stable: { ...launch.stable, argv: undefined } })).toBeNull();
    for (const field of Object.keys(launch.stable))
      expect(contractServerIdentity({ ...launch, stable: { ...launch.stable, [field]: 'substitution' } })).not.toBe(identity);
    expect(contractServerIdentity({})).toBeNull();
    // Same identity never implies equal authority across tasks or policy handoffs.
    expect(contractCanContinue(binding(), { ...binding(), argumentPolicyDigest: 'policy-2' }, true)).toBe(false);
  });
});
