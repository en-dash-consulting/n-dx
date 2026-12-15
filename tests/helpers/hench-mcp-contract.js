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
