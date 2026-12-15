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
      'search_files', 'get_imports', 'get_classifications', 'get_route_tree', 'get_readiness'],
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
    case 'verify_criteria': return args.runTests === true ? 'execute' : 'read';
    case 'merge_items': return args.preview === true ? 'preview' : 'persist';
    case 'reorganize': return args.accept ? 'persist' : 'preview';
    case 'place_change': return args.target === undefined && args.propose === undefined ? 'preview' : 'persist';
    default: return 'deny';
  }
}

export const ROLE_OPERATIONS = {
  executor: ['read', 'preview', 'execute', 'repair'],
  'self-review': ['read', 'preview', 'execute', 'repair'],
  'independent-review': ['read', 'preview'],
  hench: ['read', 'preview', 'execute', 'persist'],
};

/** Specification only. Inputs are schema-validated and the binding is verified
 * before this decision; no request argument can supply either authority. */
export function contractDecision(binding, server, method, params = {}) {
  if (!Object.hasOwn(ROLE_OPERATIONS, binding.role)) return 'deny';
  const registered = binding.servers.find(entry => entry.name === server);
  if (!Object.hasOwn(MCP_CONTRACT, server) || !registered || registered.transport !== 'stdio') return 'deny';
  if (method === 'resources/read') {
    return registered.resourceUris.includes(params.uri)
      && MCP_CONTRACT[server].resources.includes(params.uri) ? 'allow' : 'deny';
  }
  if (method !== 'tools/call' || !registered.toolNames.includes(params.name)) return 'deny';
  const args = params.arguments ?? {};
  const operation = contractOperation(server, params.name, args);
  if (operation === 'execute' && !binding.executionTrusted) return 'deny';
  if (ROLE_OPERATIONS[binding.role].includes(operation)) return 'allow';
  if (server !== 'rex' || !['executor', 'self-review'].includes(binding.role)) return 'deny';
  if (['add_item', 'place_change'].includes(params.name)) return 'allow';
  const taskId = params.name === 'append_log' ? args.itemId : args.id;
  if (!['update_task_status', 'append_log'].includes(params.name)
    || !binding.assignedTaskId || taskId !== binding.assignedTaskId) return 'deny';
  return params.name === 'update_task_status' && args.status === 'completed' ? 'hold' : 'allow';
}

/** Compare effective authority, not executor/self-review labels. The digests
 * cover validated argument policy, execution trust and process confinement. */
export function contractCanContinue(previous, next, cliPreservesAuthority) {
  // The launcher supplies verified capability for this CLI and continuation mode.
  if (cliPreservesAuthority !== true) return false;
  if (previous.role === 'independent-review' || next.role === 'independent-review'
    || previous.mandatoryFresh || next.mandatoryFresh) return false;
  if (![previous, next].every(binding => binding.version === 1
    && Object.hasOwn(ROLE_OPERATIONS, binding.role)
    && binding.assignedTaskId && binding.assignedRoot && binding.checkoutIdentity
    && binding.argumentPolicyDigest && binding.executionTrustDigest && binding.confinementDigest
    && binding.servers.length > 0
    && binding.servers.every(server => server.transport === 'stdio' && server.identity))) return false;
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
