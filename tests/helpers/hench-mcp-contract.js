import { createHash } from 'node:crypto';
import { isAbsolute } from 'node:path';

/** Independent inventory: never derive this table from annotations or the manifest.
 * This is a contract oracle for the sibling adapters, NOT runtime enforcement.
 */
export const MCP_CONTRACT = {
  rex: {
    read: ['get_prd_status', 'get_next_task', 'get_item', 'get_capabilities',
      'get_recommendations', 'get_token_usage', 'health', 'facets', 'get_product', 'get_capability'],
    mixed: ['merge_items', 'reorganize', 'place_change', 'verify_criteria'],
    persist: ['claim_task', 'release_task', 'update_task_status', 'add_item', 'edit_item',
      'move_item', 'append_log', 'apply_change'],
    resources: ['rex://prd', 'rex://workflow', 'rex://log'],
  },
  sourcevision: {
    read: ['get_overview', 'get_next_steps', 'get_zone', 'get_findings', 'get_file_info',
      'search_files', 'get_imports', 'get_classifications', 'get_route_tree', 'get_readiness',
      'get_tests_map'],
    mixed: [],
    persist: ['set_file_archetype'],
    resources: ['sourcevision://summary', 'sourcevision://zones', 'sourcevision://routes'],
  },
};

export function contractToolNames(server) {
  const entry = MCP_CONTRACT[server];
  return [...entry.read, ...entry.mixed, ...entry.persist].sort();
}

/** Call AFTER strict schema validation, before dispatch. Unknown arguments must
 * be rejected by the adapter, not stripped before this decision. Preview is
 * distinct from unattended lookup: reorganize may contact an LLM.
 */
export function contractOperation(server, name, args = {}) {
  const entry = Object.hasOwn(MCP_CONTRACT, server) && MCP_CONTRACT[server];
  if (!entry || !args || typeof args !== 'object' || Array.isArray(args)) return 'deny';
  if (entry.read.includes(name)) return 'read';
  if (entry.persist.includes(name)) return 'persist';
  if (server !== 'rex') return 'deny';
  switch (name) {
    case 'verify_criteria':
      if (!Object.hasOwn(args, 'runTests') || args.runTests === false) return 'read';
      return args.runTests === true ? 'execute' : 'deny';
    case 'merge_items': return args.preview === true ? 'preview' : 'persist';
    case 'reorganize': return args.accept ? 'persist' : 'preview';
    case 'place_change': return args.target === undefined && args.propose === undefined ? 'preview' : 'persist';
    default: return 'deny';
  }
}

export const ROLE_OPERATIONS = {
  executor: ['read', 'preview', 'repair'],
  'self-review': ['read', 'preview', 'repair'],
  'independent-review': ['read', 'preview'],
  hench: ['read', 'preview', 'persist'],
};

const text = value => typeof value === 'string' && value.trim().length > 0;

/** Specification only. Inputs are schema-validated and the binding is verified
 * before this decision; no request argument can supply either authority. */
export function contractDecision(binding, server, method, params = {}, evidence = {}) {
  // Trusted validator/verifier results, never supplied by the request itself.
  if (!params || typeof params !== 'object' || Array.isArray(params)
    || evidence?.argumentsValid !== true || evidence.identityVerified !== true
    || !contractValidBinding(binding)) return 'deny';
  const registered = binding.servers.find(entry => entry.name === server);
  if (!Object.hasOwn(MCP_CONTRACT, server) || !registered || registered.transport !== 'stdio') return 'deny';
  if (method === 'resources/read') {
    return registered.resourceUris.includes(params.uri)
      && MCP_CONTRACT[server].resources.includes(params.uri) ? 'allow' : 'deny';
  }
  if (method !== 'tools/call' || !registered.toolNames.includes(params.name)) return 'deny';
  const args = params.arguments === undefined ? {} : params.arguments;
  if (!args || typeof args !== 'object' || Array.isArray(args)) return 'deny';
  const operation = contractOperation(server, params.name, args);
  if (operation === 'deny' || operation === 'execute') return 'deny';
  const scoped = server === 'rex' && ['executor', 'self-review'].includes(binding.role);
  if (scoped && params.name === 'add_item') {
    const fields = ['title', 'type', 'level', 'parentId', 'shortTitle', 'summary',
      'description', 'priority', 'prioritized', 'acceptanceCriteria', 'tags',
      'source', 'assignee', 'blockedBy', 'touches', 'discoveredFrom'];
    if (!text(args.title) || Object.keys(args).some(key => !fields.includes(key))
      || (Object.hasOwn(args, 'type') && !['change', 'task', 'subtask'].includes(args.type))) return 'deny';
    const type = args.type ?? args.level ?? 'change';
    if (Object.hasOwn(args, 'level') && (!['task', 'subtask'].includes(args.level)
      || type !== args.level)) return 'deny';
    if (Object.hasOwn(args, 'discoveredFrom') && (type !== 'change'
      || args.discoveredFrom?.item !== binding.assignedTaskId)) return 'deny';
    if (!Object.hasOwn(args, 'parentId')) return type === 'change' ? 'allow' : 'deny';

    // Only accept a server resolution of this input in the current transaction.
    // The assigned ID is the change itself when Hench picked a task-less change.
    const parent = evidence.parent;
    if (!text(args.parentId) || parent?.verified !== true || parent.input !== args.parentId
      || !text(parent.id)) return 'deny';
    return ['task', 'change'].includes(type) && parent.id === binding.assignedTaskId ? 'deny' : 'allow';
  }
  if (scoped && params.name === 'place_change') {
    if (!text(args.id) || Object.keys(args).some(key => !['id', 'target', 'relation'].includes(key))) return 'deny';
    if (!Object.hasOwn(args, 'target')) return Object.hasOwn(args, 'relation') ? 'deny' : 'allow';
    return text(args.target) && Object.hasOwn(args, 'relation') && args.relation === 'touches'
      && evidence.change?.verified === true && evidence.change.input === args.id
      && evidence.change.hasAmends === false ? 'allow' : 'deny';
  }
  if (params.name === 'append_log' && !text(args.event)) return 'deny';
  if (ROLE_OPERATIONS[binding.role].includes(operation)) return 'allow';
  if (!scoped) return 'deny';
  const taskId = params.name === 'append_log' ? args.itemId : args.id;
  if (!['update_task_status', 'append_log'].includes(params.name)
    || !binding.assignedTaskId || taskId !== binding.assignedTaskId) return 'deny';
  if (params.name === 'append_log') return 'allow';
  if (args.status === 'completed') return evidence.holdRecorded === true ? 'hold' : 'deny';
  return ['in_progress', 'pending', 'failing', 'blocked', 'deferred'].includes(args.status) ? 'allow' : 'deny';
}

/** Compare effective authority, not executor/self-review labels. The digests
 * cover validated argument policy, execution trust and process confinement. */
export function contractCanContinue(previous, next, cliPreservesAuthority,
  purpose = next?.role === 'self-review' ? 'new-review' : 'continuation') {
  if (!['continuation', 'new-review'].includes(purpose) || ![previous, next].every(contractValidBinding)) return false;
  // The launcher supplies verified capability for this CLI and continuation mode.
  if (cliPreservesAuthority !== true) return false;
  if (previous.role !== 'executor') return false;
  if (next.role === 'self-review') {
    if (purpose !== 'new-review' || next.mandatoryFresh) return false;
  } else if (next.role !== 'executor' || purpose !== 'continuation') return false;
  return contractSameAuthority(previous, next);
}

export function contractSameAuthority(previous, next) {
  if (![previous, next].every(contractValidBinding)) return false;
  const effective = binding => ({
    version: binding.version,
    assignedTaskId: binding.assignedTaskId,
    assignedRoot: binding.assignedRoot,
    checkoutIdentity: binding.checkoutIdentity,
    operations: [...ROLE_OPERATIONS[binding.role]].sort(),
    scopedWrites: ['executor', 'self-review'].includes(binding.role),
    argumentPolicyDigest: binding.argumentPolicyDigest,
    executionTrustDigest: binding.executionTrustDigest,
    executionTrusted: binding.executionTrusted,
    confinementDigest: binding.confinementDigest,
    servers: binding.servers.map(server => ({
      name: server.name, identity: server.identity, transport: server.transport,
      toolNames: [...new Set(server.toolNames)].sort(),
      resourceUris: [...new Set(server.resourceUris)].sort(),
    })).sort((a, b) => a.name.localeCompare(b.name)),
  });
  return JSON.stringify(effective(previous)) === JSON.stringify(effective(next));
}

/** Structural checks; identity and strict argument validation are separate prerequisites. */
export function contractValidBinding(b) {
  const names = values => Array.isArray(values) && values.every(text) && new Set(values).size === values.length;
  return Boolean(b && b.version === 1 && text(b.role) && Object.hasOwn(ROLE_OPERATIONS, b.role)
    && ['assignedTaskId', 'assignedRoot', 'checkoutIdentity', 'argumentPolicyDigest',
      'executionTrustDigest', 'confinementDigest'].every(key => text(b[key]))
    && isAbsolute(b.assignedRoot)
    && typeof b.mandatoryFresh === 'boolean' && typeof b.executionTrusted === 'boolean'
    && Array.isArray(b.servers) && b.servers.length > 0
    && new Set(b.servers.map(server => server?.name)).size === b.servers.length
    && b.servers.every(server => server && text(server.name) && Object.hasOwn(MCP_CONTRACT, server.name)
      && server.transport === 'stdio' && text(server.identity)
      && names(server.toolNames) && names(server.resourceUris)
      && server.toolNames.every(name => contractToolNames(server.name).includes(name))
      && server.resourceUris.every(uri => MCP_CONTRACT[server.name].resources.includes(uri))));
}

/** Only a verified, same-attempt missing-report recovery waives the fresh-start guard. */
export function contractReviewRecovery(previous, next, attempt, cliPreservesAuthority) {
  if (!attempt || attempt.missingReport !== true || attempt.recoveries !== 0
    || !text(attempt.id) || attempt.id !== attempt.nextId || !text(attempt.sessionId)
    || attempt.sessionId !== attempt.nextSessionId || attempt.verified !== true) return false;
  if (![previous, next].every(contractValidBinding)
    || !['self-review', 'independent-review'].includes(previous.role) || previous.role !== next.role
    || previous.mandatoryFresh !== next.mandatoryFresh) return false;
  return cliPreservesAuthority === true && contractSameAuthority(previous, next);
}

export function contractOrientationFork(orientation, next, evidence = {}) {
  return Boolean(orientation
    && Object.keys(orientation).every(key => ['assignedRoot', 'checkoutIdentity', 'confinementDigest'].includes(key))
    && contractValidBinding(next) && next.role === 'executor'
    && evidence.mode === 'fork' && evidence.cliPreservesAuthority === true
    && evidence.orientationVerified === true && evidence.freshBindingVerified === true
    && orientation.assignedRoot === next.assignedRoot
    && orientation.checkoutIdentity === next.checkoutIdentity
    && text(orientation.confinementDigest)
    && evidence.sourceNoBroader === true
    && evidence.inheritsConfinement === false);
}

/** Only the verified launcher can identify handoff and temporary slots.
 * launch.env contains exactly the environment declared by the launcher.
 * Never infer exclusions from the spelling of an argument or environment key.
 */
export function contractServerIdentity(launch, slots) {
  const { executable, installation, project, argv, env } = launch ?? {};
  const kinds = ['role', 'task', 'policy', 'temporary'];
  const validSlots = (values, key, validKey) => Array.isArray(values)
    && values.every(slot => slot && Object.keys(slot).length === 2
      && kinds.includes(slot.kind) && validKey(slot[key]))
    && new Set(values.map(slot => slot[key])).size === values.length;
  if (![executable, installation, project].every(text)
    || !isAbsolute(executable) || !isAbsolute(project)
    || !Array.isArray(argv) || !argv.every(arg => typeof arg === 'string')
    || !env || typeof env !== 'object' || Array.isArray(env)
    || !Object.values(env).every(value => typeof value === 'string')
    || !validSlots(slots?.argv, 'index', i => Number.isInteger(i) && i >= 0 && i < argv.length)
    || !validSlots(slots?.env, 'key', key => text(key) && Object.hasOwn(env, key))) return null;
  // Tagged values prevent literal strings from colliding with placeholders.
  const stableArgs = argv.map((value, index) => {
    const slot = slots.argv.find(slot => slot.index === index);
    return slot ? ['slot', slot.kind] : ['literal', value];
  });
  const stableEnv = Object.keys(env).sort().map(key => {
    const slot = slots.env.find(slot => slot.key === key);
    return [key, slot ? ['slot', slot.kind] : ['literal', env[key]]];
  });
  const identity = [executable, installation, project, stableArgs, stableEnv];
  return createHash('sha256').update(JSON.stringify(identity)).digest('hex');
}
