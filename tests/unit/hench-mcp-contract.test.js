import { readFileSync } from 'node:fs';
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
const verified = {
  argumentsValid: true, identityVerified: true, holdRecorded: true,
  change: { verified: true, input: 'CH-1', hasAmends: false },
};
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
    expect(call(authority, 'add_item', { title: 'Follow-up', discoveredFrom: { item: 'assigned-task' } })).toBe('allow');
    expect(call(authority, 'place_change', { id: 'CH-1', target: 'A1.1', relation: 'touches' })).toBe('allow');
    for (const name of ['claim_task', 'release_task', 'edit_item', 'apply_change', 'merge_items']) {
      expect(call(authority, name)).toBe('deny');
    }
  });
  it.each(['executor', 'self-review'])('%s may skip Inbox triage by adding or recording touches', role => {
    const authority = binding(role);
    expect(call(authority, 'add_item', { type: 'change', title: 'Follow-up', touches: ['A1'] })).toBe('allow');

    const parked = { id: 'parked-by-user', target: 'A1', relation: 'touches' };
    const evidence = { ...verified, change: { verified: true, input: parked.id, hasAmends: false } };
    expect(call(authority, 'place_change', parked, evidence)).toBe('allow');
    expect(call(authority, 'place_change', parked, {
      ...evidence, change: { ...evidence.change, hasAmends: true },
    })).toBe('deny');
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
      expect(contractValidBinding(authority)).toBe(true);
      expect(contractDecision(authority, server.name, 'tools/call',
        { ...params, arguments: { undeclared: true } }, { ...verified, argumentsValid: false })).toBe('deny');
      server.transport = 'http';
      expect(contractValidBinding(authority)).toBe(false);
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
    expect(contractCanContinue(before, after, true)).toBe(true);
    expect(contractCanContinue(before, { ...after, argumentPolicyDigest: 'other' }, true)).toBe(false);
    expect(contractCanContinue(before, { ...after, mandatoryFresh: true }, true)).toBe(false);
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
    expect(contractCanContinue(before, { ...before, mandatoryFresh: true }, true)).toBe(true);
    expect(contractCanContinue(before, { ...before, assignedTaskId: undefined }, true)).toBe(false);
  });
});

describe('revised contract boundaries', () => {
  it('requires nonempty events and strictly mapping-only verification', () => {
    for (const role of ['executor', 'self-review', 'hench']) {
      expect(call(binding(role), 'append_log', { itemId: 'assigned-task' })).toBe('deny');
      for (const event of [undefined, null, '', ' ', 42])
        expect(call(binding(role), 'append_log', { itemId: 'assigned-task', event })).toBe('deny');
      expect(call(binding(role), 'append_log', { itemId: 'assigned-task', event: 'progress' })).toBe('allow');
    }
    for (const role of Object.keys(ROLE_OPERATIONS)) {
      for (const runTests of [undefined, null, '', 'true', 'false', 0, 1, true])
        expect(call(binding(role), 'verify_criteria', { runTests })).toBe('deny');
      expect(call(binding(role), 'verify_criteria', { runTests: false })).toBe('allow');
      expect(call(binding(role), 'verify_criteria', {})).toBe('allow');
    }
  });
  it.each(['executor', 'self-review'])('%s captures follow-ups without accepting amendments or future fields', role => {
    const b = binding(role);
    const change = {
      title: 'Follow-up', type: 'change', shortTitle: 'Follow-up', summary: 'A separate change',
      description: 'Track the follow-up', priority: 'medium', prioritized: false,
      acceptanceCriteria: ['Check result'], tags: ['mcp'], source: 'agent', assignee: 'codex',
      blockedBy: ['other'], touches: ['A1'], discoveredFrom: { item: b.assignedTaskId },
    };
    expect(call(b, 'add_item', change)).toBe('allow');
    expect(call(b, 'add_item', { title: 'Inbox' })).toBe('allow');
    for (const key of ['run', 'amends', 'status', 'futureField'])
      for (const value of [null, {}, '', []])
        expect(call(b, 'add_item', { ...change, [key]: value })).toBe('deny');
    for (const delta of ['added', 'modified', 'removed'])
      expect(call(b, 'add_item', { ...change, amends: [{ target: 'A1', delta, summary: 'Edit' }] })).toBe('deny');
    for (const type of ['area', 'capability', 'constraint', 'epic', null, ''])
      expect(call(b, 'add_item', { ...change, type })).toBe('deny');
    expect(call(b, 'add_item', { ...change, discoveredFrom: { item: b.assignedTaskId, run: 'hench-run' } })).toBe('allow');
    for (const discoveredFrom of [b.assignedTaskId, { item: 'foreign' }, { run: 'hench-run' }, {}])
      expect(call(b, 'add_item', { ...change, discoveredFrom })).toBe('deny');
  });

  it.each(['executor', 'self-review'])('%s rejects a task that would split the assigned change', role => {
    const b = { ...binding(role), assignedTaskId: 'assigned-change' };
    const args = { title: 'Next', type: 'task', parentId: 'CH-1' };
    const resolved = (input, id) => ({ ...verified, parent: { input, id, verified: true } });
    for (const parentId of ['assigned-change', 'CH-1']) {
      const proof = resolved(parentId, b.assignedTaskId);
      expect(call(b, 'add_item', { ...args, parentId }, proof)).toBe('deny');
      expect(call(b, 'add_item', { title: 'Next', level: 'task', parentId }, proof)).toBe('deny');
    }
    const separate = resolved('CH-2', 'separate-change');
    expect(call(b, 'add_item', { ...args, parentId: 'CH-2' }, separate)).toBe('allow');
    expect(call(b, 'add_item', { title: 'Legacy', level: 'task', parentId: 'CH-2' }, separate)).toBe('allow');
    expect(call(b, 'add_item', args)).toBe('deny');
    expect(call(b, 'add_item', args, separate)).toBe('deny');
    expect(call(b, 'add_item', { ...args, level: 'subtask' }, resolved('CH-1', 'other'))).toBe('deny');
    expect(call(b, 'add_item', { ...args, parentId: 'CH-2' },
      { ...verified, parent: { ...separate.parent, verified: false } })).toBe('deny');
    expect(call(b, 'add_item', { ...args, type: 'subtask', parentId: 'T-1' }, resolved('T-1', 'task'))).toBe('allow');
  });

  it.each(['executor', 'self-review'])('%s cannot nest a change under the assigned change', role => {
    const b = { ...binding(role), assignedTaskId: 'assigned-change' };
    const change = { title: 'Follow-up', discoveredFrom: { item: b.assignedTaskId } };
    for (const fields of [{ type: 'change' }, {}]) {
      const args = { ...change, ...fields };
      for (const parentId of [b.assignedTaskId, 'CH-1']) {
        const parent = { verified: true, input: parentId, id: b.assignedTaskId };
        expect(call(b, 'add_item', { ...args, parentId }, { ...verified, parent })).toBe('deny');
      }
      expect(call(b, 'add_item', args)).toBe('allow');
      const parent = { verified: true, input: 'CH-2', id: 'other-change' };
      expect(call(b, 'add_item', { ...args, parentId: 'CH-2' }, { ...verified, parent })).toBe('allow');
    }
  });

  it.each(['executor', 'self-review'])('%s verifies the stored change before recording touches', role => {
    const b = binding(role);
    const args = { id: 'CH-1', target: 'A1', relation: 'touches' };
    expect(call(b, 'place_change', args)).toBe('allow');
    const amended = { ...verified, change: { ...verified.change, hasAmends: true } };
    expect(call(b, 'place_change', { id: 'CH-1' }, amended)).toBe('allow');
    expect(call(b, 'place_change', args, amended)).toBe('deny');
    for (const change of [undefined, { ...verified.change, verified: false },
      { ...verified.change, input: 'CH-2' }, { ...verified.change, hasAmends: undefined }])
      expect(call(b, 'place_change', args, { ...verified, change })).toBe('deny');
    expect(call(b, 'place_change', { ...args, hasAmends: false }, amended)).toBe('deny');
  });
  it('permits executor retries and ordinary self-review, never review-to-review reuse', () => {
    const executor = { ...binding(), mandatoryFresh: true };
    expect(contractCanContinue(executor, executor, true)).toBe(true);
    expect(contractCanContinue(executor, binding('self-review'), true, 'new-review')).toBe(true);
    expect(contractCanContinue(executor, binding('self-review'), false, 'new-review')).toBe(false);
    expect(contractCanContinue(executor, { ...binding('self-review'), assignedTaskId: 'other' }, true, 'new-review')).toBe(false);
    for (const role of ['self-review', 'independent-review'])
      expect(contractCanContinue(binding(role), binding('self-review'), true, 'new-review')).toBe(false);
  });
  it('requires a verified confinement subset and a fork without inheritance', () => {
    const b = { ...binding(), confinementDigest: 'workspace-write' };
    const source = { assignedRoot: b.assignedRoot, checkoutIdentity: b.checkoutIdentity, confinementDigest: 'read-only' };
    const proof = { mode: 'fork', cliPreservesAuthority: true, orientationVerified: true, freshBindingVerified: true, sourceNoBroader: true, inheritsConfinement: false };
    expect(contractOrientationFork(source, b, proof)).toBe(true);
    expect(contractOrientationFork({ ...source, confinementDigest: 'workspace-write' }, { ...b, confinementDigest: 'read-only' }, { ...proof, sourceNoBroader: false })).toBe(false);
    expect(contractOrientationFork(source, b, { ...proof, inheritsConfinement: true })).toBe(false);
    expect(contractOrientationFork(source, b, { ...proof, sourceNoBroader: undefined })).toBe(false);
  });
  it.each(['executor', 'self-review'])('%s denies destructive state, run overrides and amendments', role => {
    const b = binding(role);
    for (const status of ['in_progress', 'pending', 'failing', 'blocked', 'deferred'])
      expect(call(b, 'update_task_status', { id: b.assignedTaskId, status })).toBe('allow');
    for (const status of ['deleted', 'cancelled'])
      expect(call(b, 'update_task_status', { id: b.assignedTaskId, status, force: true })).toBe('deny');
    expect(call(b, 'update_task_status', { id: b.assignedTaskId, status: 'completed' }, { ...verified, holdRecorded: false })).toBe('deny');
    for (const run of [null, {}, { tier: 'heavy' }])
      expect(call(b, 'add_item', { title: 'Next', run })).toBe('deny');
    expect(call(b, 'add_item', { title: 'Next', discoveredFrom: { item: 'assigned-task' } })).toBe('allow');
    expect(call(b, 'place_change', { id: 'CH-1' })).toBe('allow');
    expect(call(b, 'place_change', { id: 'CH-1', target: 'A1', relation: 'touches' })).toBe('allow');
    for (const args of [{ target: '', relation: 'touches' }, { target: 'A1' }, { target: 'A1', relation: 'amends' }, { relation: 'touches' },
      { target: 'A1', relation: 'touches', proposed: 'text' }, { criteria: {} }, { summary: 'text' }, { propose: {} }])
      expect(call(b, 'place_change', { id: 'CH-1', ...args })).toBe('deny');
  });
  it.each(['add_item', 'place_change'])('rejects malformed %s arguments before any allowance', name => {
    for (const role of ['executor', 'self-review']) {
      for (const args of [[], 'x', 42, null, {}, { title: 42, id: [] }])
        expect(call(binding(role), name, args, verified)).toBe('deny');
    }
  });
  it('rejects gate overrides and completion requests without a recorded hold', () => {
    for (const role of ['executor', 'self-review']) {
      const args = { title: 'Next', run: { skipTestGate: true, review: false } };
      expect(call(binding(role), 'add_item', args)).toBe('deny');
      const done = { id: 'assigned-task', status: 'completed', force: true };
      expect(call(binding(role), 'update_task_status', done, { ...verified, holdRecorded: undefined })).toBe('deny');
    }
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
  it('refuses duplicate server names even when the first entry is valid', () => {
    const b = binding();
    b.servers.push({ ...b.servers[0], identity: 'substitute' });
    expect(contractDecision(b, 'rex', 'resources/read', { uri: 'rex://prd' }, verified)).toBe('deny');
    expect(call(b, 'get_capabilities')).toBe('deny');
    b.servers.at(-1).transport = 'http';
    expect(call(b, 'get_capabilities')).toBe('deny');
  });
  it('requires the same execution trust even when the digests match', () => {
    const executor = binding();
    expect(contractSameAuthority(executor, { ...executor, executionTrusted: false })).toBe(false);
  });
  it('starts independent and mandatory-fresh reviews fresh and permits one missing-report recovery', () => {
    expect(contractCanContinue(binding(), binding('self-review'), true, 'new-review')).toBe(true);
    expect(contractCanContinue(binding(), { ...binding('self-review'), mandatoryFresh: true }, true, 'new-review')).toBe(false);
    for (const role of ['self-review', 'independent-review']) {
      const b = { ...binding(role), mandatoryFresh: true };
      const regular = binding(role);
      expect(contractCanContinue(regular, regular, true)).toBe(false);
      const attempt = { id: 'attempt', nextId: 'attempt', sessionId: 'review-session', nextSessionId: 'review-session', verified: true, missingReport: true, recoveries: 0 };
      expect(contractReviewRecovery(b, b, attempt, true)).toBe(true);
      expect(contractReviewRecovery(b, regular, attempt, true)).toBe(false);
      expect(contractReviewRecovery(regular, regular, attempt, true)).toBe(true);
      expect(contractReviewRecovery(binding(), regular, attempt, true)).toBe(false);
      expect(contractReviewRecovery(b, { ...b, confinementDigest: 'changed' }, attempt, true)).toBe(false);
      expect(contractReviewRecovery(b, b, { ...attempt, id: ' ', nextId: ' ' }, true)).toBe(false);
      expect(contractReviewRecovery(b, b, { ...attempt, sessionId: 1, nextSessionId: 1 }, true)).toBe(false);
      for (const change of [{ recoveries: 1 }, { nextId: 'new' }, { nextSessionId: 'executor' }, { verified: false }, { missingReport: false }])
        expect(contractReviewRecovery(b, b, { ...attempt, ...change }, true)).toBe(false);
      expect(contractReviewRecovery(b, b, attempt, false)).toBe(false);
      expect(contractReviewRecovery(b, { ...b, assignedTaskId: 'other' }, attempt, true)).toBe(false);
    }
  });
  it('forks authority-free orientation only into a freshly verified task on the same checkout', () => {
    const b = binding();
    const orientation = { assignedRoot: b.assignedRoot, checkoutIdentity: b.checkoutIdentity, confinementDigest: b.confinementDigest };
    const evidence = { mode: 'fork', cliPreservesAuthority: true, orientationVerified: true, freshBindingVerified: true, sourceNoBroader: true, inheritsConfinement: false };
    expect(contractOrientationFork(orientation, b, evidence)).toBe(true);
    for (const change of [{ role: 'executor' }, { assignedTaskId: 'old' }, { servers: [] }, { toolNames: ['get_item'] },
      { checkoutIdentity: 'sibling' }, { assignedRoot: '/other' }])
      expect(contractOrientationFork({ ...orientation, ...change }, b, evidence)).toBe(false);
    expect(contractOrientationFork(orientation, b, { ...evidence, mode: 'resume' })).toBe(false);
    for (const key of ['cliPreservesAuthority', 'orientationVerified', 'freshBindingVerified', 'sourceNoBroader'])
      expect(contractOrientationFork(orientation, b, { ...evidence, [key]: false })).toBe(false);
    expect(contractOrientationFork(orientation, binding('self-review'), evidence)).toBe(false);
    expect(contractCanContinue(b, { ...b, assignedTaskId: 'next-batch-task' }, true)).toBe(false);
  });
});

describe('server identity projection', () => {
  it('preserves a slot even when it is the only difference in launch shape', () => {
    const raw = { executable: '/node', installation: 'install', project: '/p', argv: ['rex', 'mcp'], env: {} };
    const none = { argv: [], env: [] };
    const bare = contractServerIdentity(raw, none);
    const extra = { ...raw, argv: [...raw.argv, '<temporary>'] };
    const slotted = contractServerIdentity(extra, { ...none, argv: [{ index: 2, kind: 'temporary' }] });
    expect(slotted).toBeTruthy();
    expect(slotted).not.toBe(bare);
    expect(slotted).not.toBe(contractServerIdentity(extra, none));
    const withEnv = contractServerIdentity({ ...raw, env: { TEMP: '/tmp' } },
      { ...none, env: [{ key: 'TEMP', kind: 'temporary' }] });
    expect(withEnv).toBeTruthy();
    expect(withEnv).not.toBe(bare);
  });
  it('preserves slot positions, keys and kinds and rejects malformed slots', () => {
    const raw = { executable: '/node', installation: 'install', project: '/project', argv: ['a', 'b'], env: { ROLE: 'executor', TEMP: 'one' } };
    const slots = { argv: [{ index: 0, kind: 'role' }], env: [{ key: 'TEMP', kind: 'temporary' }] };
    const identity = contractServerIdentity(raw, slots);
    expect(contractServerIdentity({ ...raw, argv: ['self-review', 'b'], env: { ...raw.env, TEMP: 'two' } }, slots)).toBe(identity);
    for (const changed of [
      { ...slots, argv: [{ index: 1, kind: 'role' }] },
      { ...slots, argv: [{ index: 0, kind: 'task' }] },
      { ...slots, env: [{ key: 'ROLE', kind: 'temporary' }] },
    ]) expect(contractServerIdentity(raw, changed)).not.toBe(identity);
    for (const changed of [
      { ...slots, argv: [{ index: 0, kind: 'unknown' }] },
      { ...slots, argv: [slots.argv[0], slots.argv[0]] },
      { ...slots, env: [slots.env[0], slots.env[0]] },
      { ...slots, argv: [{ index: 2, kind: 'role' }] },
      { ...slots, env: [{ key: 'MISSING', kind: 'task' }] },
      { ...slots, argv: [0] },
    ]) expect(contractServerIdentity(raw, changed)).toBeNull();
  });
  // Example launcher layout, independent of any vendor's flag spelling.
  const launch = {
    executable: '/verified/node', installation: 'install-digest', project: '/verified/checkout',
    argv: ['rex', 'mcp'], env: { PATH: '/verified/bin', LANG: 'C', TMPDIR: '/tmp/a' },
  };
  it.each(['argv', 'env'])('compares effective authority with role handed off in %s', carrier => {
    function authority(role, assignedTaskId = 'assigned-task', argumentPolicyDigest = 'args-1') {
      const b = { ...binding(role), assignedTaskId, argumentPolicyDigest };
      const raw = structuredClone(launch);
      const slots = { argv: [], env: [{ key: 'TMPDIR', kind: 'temporary' }] };
      raw.env.TMPDIR = '/tmp/' + role;
      if (carrier === 'argv') {
        raw.argv.push('--role', role, '--task', assignedTaskId, '--policy', argumentPolicyDigest);
        slots.argv = [{ index: 3, kind: 'role' }, { index: 5, kind: 'task' }, { index: 7, kind: 'policy' }];
      } else {
        Object.assign(raw.env, { ROLE: role, TASK: assignedTaskId, POLICY: argumentPolicyDigest });
        slots.env.push({ key: 'ROLE', kind: 'role' }, { key: 'TASK', kind: 'task' }, { key: 'POLICY', kind: 'policy' });
      }
      b.servers[0].identity = contractServerIdentity(raw, slots);
      return b;
    }
    const executor = authority('executor');
    expect(contractSameAuthority(executor, authority('self-review'))).toBe(true);
    for (const changed of [authority('executor', 'other'), authority('executor', 'assigned-task', 'changed')]) {
      expect(changed.servers[0].identity).toBe(executor.servers[0].identity);
      expect(contractSameAuthority(executor, changed)).toBe(false);
    }
  });

  it('pins executable, installation, project, ordered stable arguments and stable environment', () => {
    const slots = { argv: [], env: [{ key: 'TMPDIR', kind: 'temporary' }] };
    const digest = changes => contractServerIdentity({ ...launch, ...changes }, slots);
    const identity = digest({});
    expect(identity).toMatch(/^[a-f0-9]{64}$/);
    expect(digest({ env: { LANG: 'C', TMPDIR: '/tmp/b', PATH: '/verified/bin' } })).toBe(identity);
    for (const field of Object.keys(launch)) expect(digest({ [field]: undefined })).toBeNull();
    for (const field of ['executable', 'installation', 'project'])
      expect(digest({ [field]: 'substitution' })).not.toBe(identity);
    expect(digest({ argv: ['mcp', 'rex'] })).not.toBe(identity);
    expect(digest({ env: { ...launch.env, PATH: '/other' } })).not.toBe(identity);
    expect(digest({ env: { ...launch.env, ROLE: 'undeclared' } })).not.toBe(identity);
  });
});

it('keeps the contract inventory independent of the planned production policy', () => {
  const oracle = readFileSync(new URL('../helpers/hench-mcp-contract.js', import.meta.url), 'utf8');
  const contract = readFileSync(new URL('../../docs/architecture/hench-mcp-access.md', import.meta.url), 'utf8');
  expect(contract).toContain('@n-dx/llm-client');
  for (const [, specifier] of oracle.matchAll(/(?:from\s+|import\s*\(?|require\()['"]([^'"]+)['"]/g))
    expect(specifier).toMatch(/^node:/);
});
