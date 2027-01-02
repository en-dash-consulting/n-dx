/**
 * Help navigation, typo correction, and search utilities for n-dx CLI.
 *
 * Provides:
 *   - Hierarchical navigation with drill-down hints
 *   - Typo correction via Levenshtein edit distance
 *   - Keyword search across all help content with relevance scoring
 *   - Related command suggestions ("See also")
 *   - Consistent visual formatting with semantic color coding
 *
 * ## Color support
 *
 * Respects NO_COLOR (https://no-color.org/) and FORCE_COLOR environment
 * variables for accessible terminal output. Color semantics match the
 * shared formatter in @n-dx/llm-client/help-format.
 *
 * @module n-dx/help
 */

// Color detection is cli-brand.js's, so help output and the rest of ndx agree.
import { bold, cyan, dim, yellow } from "./cli-brand.js";

// ── ANSI color support ──────────────────────────────────────────────────

/** Format a command name (cyan). */
function cmd(text) { return cyan(text); }
/** Format a flag/option name (yellow). */
function flag(text) { return yellow(text); }

/**
 * Format a flag string with color highlighting.
 * Highlights flag names in yellow.
 */
function formatFlag(flagStr) {
  return flagStr.replace(/--[\w-]+(?:=<[^>]+>)?|-\w/g, (match) => flag(match));
}

// ── Command registry ────────────────────────────────────────────────────

/**
 * @typedef {Object} CommandEntry
 * @property {string} name - Command name
 * @property {string} category - Category grouping (e.g. "Orchestration", "Tools")
 * @property {string} summary - One-line description
 * @property {string[]} keywords - Search keywords
 * @property {string[]} related - Names of related commands
 * @property {string} [parent] - Parent tool for subcommands (e.g. "rex")
 */

/** @type {CommandEntry[]} */
const COMMAND_REGISTRY = [
  // ── Orchestration commands ──
  {
    name: "init",
    category: "Orchestration",
    summary: "Initialize all tools (sourcevision + rex + hench)",
    keywords: ["setup", "create", "bootstrap", "initialize", "project", "start", "model", "provider", "llm"],
    related: ["plan", "status"],
  },
  {
    name: "migrate-layout",
    category: "Orchestration",
    summary: "Move an existing project's n-dx state into .ndx/",
    keywords: ["migrate", "layout", "move", "folder", "ndx", "rex", "hench", "sourcevision", "relocate", "tidy"],
    related: ["init", "which", "status"],
  },
  {
    name: "migrate",
    category: "Orchestration",
    summary: "Migrate a project to the current layout and PRD schema, or plan and apply v1 → v2 step by step",
    keywords: ["migrate", "plan", "apply", "v2", "product", "change", "schema", "upgrade", "prd", "review", "layout"],
    related: ["migrate-layout", "status", "validate"],
  },
  {
    name: "analyze",
    category: "Orchestration",
    summary: "Run SourceVision codebase analysis",
    keywords: ["analyze", "codebase", "scan", "sourcevision", "zones", "imports", "inventory", "deep"],
    related: ["recommend", "plan", "init"],
  },
  {
    name: "iso",
    category: "Orchestration",
    summary: "Render a standalone isometric architecture map",
    keywords: ["iso", "isometric", "map", "diagram", "visualize", "architecture", "zones", "3d", "html"],
    related: ["analyze", "status", "export"],
  },
  {
    name: "recommend",
    category: "Orchestration",
    summary: "Show or accept SourceVision-based recommendations",
    keywords: ["recommend", "findings", "suggestions", "acknowledge", "accept", "sourcevision", "actionable"],
    related: ["analyze", "plan", "work"],
  },
  {
    name: "plan",
    category: "Orchestration",
    summary: "Analyze codebase and generate PRD proposals",
    keywords: ["analyze", "PRD", "proposals", "codebase", "scan", "guided", "import", "spec"],
    related: ["init", "add", "work", "status"],
  },
  {
    name: "add",
    category: "Orchestration",
    summary: "Add items to the PRD from descriptions or files",
    keywords: ["add", "create", "PRD", "epic", "feature", "task", "subtask", "import", "smart"],
    related: ["plan", "status", "work"],
  },
  {
    name: "refresh",
    category: "Orchestration",
    summary: "Refresh SourceVision data and dashboard UI artifacts",
    keywords: ["refresh", "dashboard", "sourcevision", "analyze", "build", "pr-markdown"],
    related: ["plan", "start", "web"],
  },
  {
    name: "work",
    category: "Orchestration",
    summary: "Execute the next task autonomously with hench agent",
    keywords: ["run", "execute", "agent", "task", "autonomous", "hench", "loop", "epic"],
    related: ["plan", "status"],
  },
  {
    name: "status",
    category: "Orchestration",
    summary: "Show PRD status tree with completion stats",
    keywords: ["PRD", "tree", "progress", "completion", "stats", "overview"],
    related: ["plan", "usage", "work"],
  },
  {
    name: "usage",
    category: "Orchestration",
    summary: "Token usage analytics and cost estimation",
    keywords: ["tokens", "cost", "analytics", "LLM", "consumption", "billing"],
    related: ["status"],
  },
  {
    name: "claim",
    category: "Orchestration",
    summary: "Inspect and free cross-worktree task claims (list|release)",
    keywords: ["claim", "worktree", "lock", "held", "release", "stuck", "concurrent"],
    related: ["work", "status"],
  },
  {
    name: "start",
    category: "Orchestration",
    summary: "Start dashboard and MCP server",
    keywords: ["server", "web", "dashboard", "MCP", "HTTP", "background", "daemon"],
    related: ["status"],
  },
  {
    name: "install-sample",
    category: "Orchestration",
    summary: "Install a safe, easily destroyable sample webapp",
    keywords: ["sample", "demo", "example", "playground", "install"],
    related: ["destroy-sample", "start", "work"],
  },
  {
    name: "destroy-sample",
    category: "Orchestration",
    summary: "Remove the sample webapp and its PRD items",
    keywords: ["remove", "delete", "destroy", "sample", "demo", "example"],
    related: ["install-sample"],
  },
  {
    name: "dev",
    category: "Orchestration",
    summary: "Start dev server with live reload",
    keywords: ["development", "HMR", "hot reload", "server"],
    related: ["start"],
  },
  {
    name: "web",
    category: "Orchestration",
    summary: "Alias for start (legacy)",
    keywords: ["server", "dashboard", "MCP"],
    related: ["start"],
  },
  {
    name: "ci",
    category: "Orchestration",
    summary: "Run analysis pipeline and validate PRD health",
    keywords: ["CI", "pipeline", "validation", "health", "continuous integration"],
    related: ["plan", "status"],
  },
  {
    name: "which",
    category: "Orchestration",
    summary: "Show which n-dx is running — version, path, install kind, git",
    keywords: ["which", "version", "path", "install", "identity", "checkout", "worktree", "link", "global", "debug"],
    related: ["config", "init"],
  },
  {
    name: "config",
    category: "Orchestration",
    summary: "View and edit settings across all packages",
    keywords: ["settings", "configuration", "preferences", "edit", "view", "feature", "toggle"],
    related: ["auth"],
  },
  {
    name: "auth",
    category: "Orchestration",
    summary: "Verify LLM provider credentials for the active vendor",
    keywords: ["auth", "credentials", "login", "preflight", "verify", "authentication", "vendor"],
    related: ["config", "init"],
  },
  {
    name: "export",
    category: "Orchestration",
    summary: "Export static deployable dashboard (not the PRD — see 'ndx prd export')",
    keywords: ["export", "static", "deploy", "dashboard", "GitHub Pages", "Netlify", "S3"],
    related: ["start", "status", "prd"],
  },
  {
    name: "prd",
    category: "Orchestration",
    summary: "Export or import the PRD as a portable bundle",
    keywords: ["prd", "bundle", "export", "import", "portable", "transport", "move", "machine", "backup"],
    related: ["export", "status"],
  },
  {
    name: "trust",
    category: "Orchestration",
    summary: "Review or accept what this checkout ships as execution config",
    keywords: ["trust", "security", "guard", "allowlist", "permission", "malicious", "clone", "fork", "review", "accept", "revoke"],
    related: ["init", "work", "start"],
  },
  {
    name: "extensions",
    category: "Orchestration",
    summary: "List, add, remove, enable, disable and check n-dx extensions",
    keywords: ["extensions", "extension", "plugin", "add-on", "install", "approve", "enable", "disable", "doctor", "manifest"],
    related: ["config", "hub"],
  },
  {
    name: "self-heal",
    category: "Orchestration",
    summary: "Iterative codebase improvement loop",
    keywords: ["heal", "iterate", "loop", "improve", "analyze", "recommend", "accept", "agent", "autonomous"],
    related: ["plan", "work", "refresh"],
  },
  {
    name: "pair-programming",
    category: "Orchestration",
    summary: "Run agent then cross-vendor review (alias: bicker)",
    keywords: ["pair", "programming", "bicker", "review", "cross-vendor", "freeform", "agent", "test", "validate"],
    related: ["work", "self-heal"],
  },
  {
    name: "bicker",
    category: "Orchestration",
    summary: "Alias for pair-programming",
    keywords: ["pair", "bicker", "review", "cross-vendor", "freeform"],
    related: ["pair-programming", "work"],
  },
  // ── Manage commands (delegated from rex) ──
  {
    name: "validate",
    category: "Manage",
    summary: "Check PRD integrity (DAG, schema, references)",
    keywords: ["check", "integrity", "schema", "DAG", "health", "PRD"],
    related: ["fix", "health", "report"],
  },
  {
    name: "fix",
    category: "Manage",
    summary: "Auto-fix common PRD issues",
    keywords: ["repair", "timestamps", "references", "auto-fix", "PRD"],
    related: ["validate", "health"],
  },
  {
    name: "health",
    category: "Manage",
    summary: "Show PRD health summary",
    keywords: ["health", "check", "PRD", "summary", "diagnostics"],
    related: ["validate", "report"],
  },
  {
    name: "report",
    category: "Manage",
    summary: "Generate JSON health report",
    keywords: ["health", "CI", "JSON", "dashboard", "report"],
    related: ["validate", "health"],
  },
  {
    name: "verify",
    category: "Manage",
    summary: "Run tests for acceptance criteria",
    keywords: ["test", "acceptance", "criteria", "coverage", "verify"],
    related: ["status", "validate"],
  },
  {
    name: "log",
    category: "Manage",
    summary: "Append an execution-log entry (non-MCP route to append_log)",
    keywords: ["log", "append_log", "execution-log", "MCP", "record"],
    related: ["status"],
  },
  {
    name: "update",
    category: "Manage",
    summary: "Update item status, priority, or title",
    keywords: ["modify", "change", "complete", "status", "priority"],
    related: ["add", "remove", "move"],
  },
  {
    name: "remove",
    category: "Manage",
    summary: "Remove an item from the PRD",
    keywords: ["delete", "remove", "item", "epic", "feature", "task"],
    related: ["add", "update", "prune"],
  },
  {
    name: "move",
    category: "Manage",
    summary: "Reparent an item in the PRD tree",
    keywords: ["reparent", "hierarchy", "reorganize", "move"],
    related: ["reshape", "reorganize"],
  },
  {
    name: "reshape",
    category: "Manage",
    summary: "LLM-powered PRD restructuring",
    keywords: ["restructure", "merge", "split", "reorganize", "LLM"],
    related: ["prune", "move", "reorganize"],
  },
  {
    name: "reorganize",
    category: "Manage",
    summary: "Reorganize PRD structure",
    keywords: ["reorganize", "restructure", "hierarchy"],
    related: ["reshape", "move"],
  },
  {
    name: "prune",
    category: "Manage",
    summary: "Remove completed subtrees from PRD",
    keywords: ["clean", "archive", "completed", "consolidate"],
    related: ["reshape", "status", "remove"],
  },
  {
    name: "next",
    category: "Manage",
    summary: "Print next actionable task",
    keywords: ["task", "priority", "actionable", "next"],
    related: ["status", "work", "update"],
  },
  {
    name: "tree",
    category: "Manage",
    summary: "Show full PRD hierarchy with color-coded status",
    keywords: ["tree", "hierarchy", "structure", "color", "status", "visualization"],
    related: ["status", "next"],
  },
  {
    name: "tree-diff",
    category: "Manage",
    summary: "Compare two PRD trees (commits, or a worktree against its anchor)",
    keywords: ["diff", "compare", "changed", "moved", "added", "removed", "completed", "branch", "worktree", "anchor", "delta"],
    related: ["tree", "status"],
  },
  // ── Delegated graview commands ──
  {
    name: "graview",
    category: "Manage",
    summary: "Project the PRD, analysis and runs into Graview and drive the graview CLI",
    keywords: ["graview", "graph", "projection", "declaration", "snapshot", "lens", "scene", "mcp", "serve", "emit"],
    related: ["iso", "analyze", "status"],
  },
  // ── Delegated sourcevision commands ──
  {
    name: "readiness",
    category: "Manage",
    summary: "Score how ready this repo is to be worked by an agent",
    keywords: ["readiness", "sdlc", "maturity", "ci", "cd", "tests", "rollback", "migrations", "observability", "scorecard"],
    related: ["analyze", "status"],
  },
  {
    name: "reset",
    category: "Manage",
    summary: "Remove .sourcevision/ and start fresh",
    keywords: ["clean", "delete", "fresh", "reset", "sourcevision"],
    related: ["init", "analyze"],
  },
  // ── Delegated hench commands ──
  {
    name: "show",
    category: "Manage",
    summary: "Show full details of a hench run",
    keywords: ["details", "run", "tokens", "timing", "hench"],
    related: ["work", "status"],
  },
  // ── Tool delegation commands ──
  {
    name: "rex",
    category: "Tools",
    summary: "PRD management and task tracking",
    keywords: ["PRD", "tasks", "epics", "features", "management", "tracking"],
    related: ["hench", "sourcevision"],
  },
  {
    name: "hench",
    category: "Tools",
    summary: "Autonomous agent for task execution",
    keywords: ["agent", "autonomous", "execution", "Claude", "AI"],
    related: ["rex", "work"],
  },
  {
    name: "sourcevision",
    category: "Tools",
    summary: "Codebase analysis and visualization",
    keywords: ["analysis", "codebase", "static", "zones", "imports", "inventory"],
    related: ["rex", "plan"],
  },
  {
    name: "sv",
    category: "Tools",
    summary: "Alias for sourcevision",
    keywords: ["analysis", "codebase", "sourcevision"],
    related: ["sourcevision"],
  },
];

// ── Subcommand registries (for search across tool subcommands) ──────────

/** @type {Record<string, CommandEntry[]>} */
const SUBCOMMAND_REGISTRY = {
  rex: [
    { name: "init", parent: "rex", category: "Rex", summary: "Initialize .rex/ directory", keywords: ["setup", "create"], related: ["status", "analyze"] },
    { name: "status", parent: "rex", category: "Rex", summary: "Show PRD tree with completion stats", keywords: ["PRD", "tree", "progress"], related: ["next", "usage"] },
    { name: "next", parent: "rex", category: "Rex", summary: "Print next actionable task", keywords: ["task", "priority", "actionable"], related: ["status", "update"] },
    { name: "tree", parent: "rex", category: "Rex", summary: "Show full PRD hierarchy with color-coded status", keywords: ["tree", "hierarchy", "structure", "color", "status", "visualization"], related: ["status", "next"] },
    { name: "tree-diff", parent: "rex", category: "Rex", summary: "Compare two PRD trees (commits, or a worktree against its anchor)", keywords: ["diff", "compare", "changed", "moved", "delta", "branch", "worktree", "anchor"], related: ["tree", "status"] },
    { name: "add", parent: "rex", category: "Rex", summary: "Add items to the PRD (manual or smart LLM mode)", keywords: ["create", "epic", "feature", "task", "subtask", "LLM", "smart"], related: ["analyze", "update"] },
    { name: "product", parent: "rex", category: "Rex", summary: "Show or edit the product layer of a v2 PRD", keywords: ["v2", "capability", "constraint", "capability criteria", "editorial"], related: ["change", "add"] },
    { name: "change", parent: "rex", category: "Rex", summary: "Place or apply a change on a v2 PRD", keywords: ["v2", "placement", "amend", "touches", "apply"], related: ["product", "add"] },
    { name: "update", parent: "rex", category: "Rex", summary: "Update item status, priority, or title", keywords: ["modify", "change", "complete", "status"], related: ["add", "next"] },
    { name: "move", parent: "rex", category: "Rex", summary: "Reparent an item in the PRD tree", keywords: ["reparent", "hierarchy", "reorganize"], related: ["reshape"] },
    { name: "reshape", parent: "rex", category: "Rex", summary: "LLM-powered PRD restructuring", keywords: ["restructure", "merge", "split", "reorganize", "LLM"], related: ["prune", "move"] },
    { name: "prune", parent: "rex", category: "Rex", summary: "Remove completed subtrees", keywords: ["clean", "archive", "completed", "consolidate"], related: ["reshape", "status"] },
    { name: "validate", parent: "rex", category: "Rex", summary: "Check PRD integrity (DAG, schema)", keywords: ["check", "integrity", "schema", "DAG", "health"], related: ["fix", "report"] },
    { name: "fix", parent: "rex", category: "Rex", summary: "Auto-fix common PRD issues", keywords: ["repair", "timestamps", "references", "auto-fix"], related: ["validate"] },
    { name: "usage", parent: "rex", category: "Rex", summary: "Token usage analytics", keywords: ["tokens", "cost", "analytics"], related: ["status"] },
    { name: "report", parent: "rex", category: "Rex", summary: "Generate JSON health report", keywords: ["health", "CI", "JSON", "dashboard"], related: ["validate"] },
    { name: "verify", parent: "rex", category: "Rex", summary: "Run tests for acceptance criteria", keywords: ["test", "acceptance", "criteria", "coverage"], related: ["status"] },
    { name: "log", parent: "rex", category: "Rex", summary: "Append an execution-log entry (non-MCP route to append_log)", keywords: ["log", "append_log", "execution-log", "MCP"], related: ["status"] },
    { name: "recommend", parent: "rex", category: "Rex", summary: "Get SourceVision-based recommendations", keywords: ["recommendations", "suggestions", "sourcevision"], related: ["analyze"] },
    { name: "analyze", parent: "rex", category: "Rex", summary: "Build PRD from project analysis", keywords: ["scan", "codebase", "proposals", "LLM", "import"], related: ["add", "recommend"] },
    { name: "export", parent: "rex", category: "Rex", summary: "Write the PRD to a portable JSON bundle", keywords: ["bundle", "portable", "transport", "backup", "move"], related: ["import-bundle"] },
    { name: "import-bundle", parent: "rex", category: "Rex", summary: "Rebuild the PRD tree from a portable JSON bundle", keywords: ["bundle", "portable", "restore", "merge", "replace"], related: ["export"] },
    { name: "mcp", parent: "rex", category: "Rex", summary: "Start MCP server for AI tool integration", keywords: ["MCP", "Claude", "AI", "tools"], related: [] },
  ],
  hench: [
    { name: "init", parent: "hench", category: "Hench", summary: "Create .hench/ with default configuration", keywords: ["setup", "create"], related: ["run", "config"] },
    { name: "run", parent: "hench", category: "Hench", summary: "Execute a task from the Rex PRD", keywords: ["execute", "task", "agent", "Claude", "autonomous", "loop"], related: ["status", "show"] },
    { name: "status", parent: "hench", category: "Hench", summary: "Show recent run history", keywords: ["history", "runs", "recent"], related: ["show", "run"] },
    { name: "show", parent: "hench", category: "Hench", summary: "Show full details of a specific run", keywords: ["details", "run", "tokens", "timing"], related: ["status"] },
    { name: "config", parent: "hench", category: "Hench", summary: "View or edit workflow configuration", keywords: ["settings", "model", "provider", "configuration"], related: ["template"] },
    { name: "template", parent: "hench", category: "Hench", summary: "Manage workflow templates", keywords: ["templates", "presets", "workflow", "save", "apply"], related: ["config"] },
  ],
  sourcevision: [
    { name: "init", parent: "sourcevision", category: "SourceVision", summary: "Set up .sourcevision/ directory", keywords: ["setup", "create"], related: ["analyze"] },
    { name: "analyze", parent: "sourcevision", category: "SourceVision", summary: "Run the analysis pipeline", keywords: ["inventory", "imports", "zones", "components", "scan"], related: ["validate", "serve"] },
    { name: "serve", parent: "sourcevision", category: "SourceVision", summary: "Start local viewer server", keywords: ["server", "viewer", "browse"], related: ["analyze"] },
    { name: "validate", parent: "sourcevision", category: "SourceVision", summary: "Validate analysis output files", keywords: ["check", "integrity", "CI"], related: ["analyze"] },
    { name: "reset", parent: "sourcevision", category: "SourceVision", summary: "Remove .sourcevision/ and start fresh", keywords: ["clean", "delete", "fresh"], related: ["init"] },
    { name: "export-pdf", parent: "sourcevision", category: "SourceVision", summary: "Export analysis as PDF report", keywords: ["PDF", "report", "export"], related: ["analyze"] },
    { name: "mcp", parent: "sourcevision", category: "SourceVision", summary: "Start MCP server for AI tool integration", keywords: ["MCP", "Claude", "AI", "tools"], related: [] },
  ],
};

// ── Levenshtein edit distance ──────────────────────────────────────────

/**
 * Compute Levenshtein edit distance between two strings.
 * Used for typo correction — suggests commands within distance ≤ 2.
 *
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
export function editDistance(a, b) {
  const m = a.length;
  const n = b.length;

  // Optimize: short-circuit obvious cases
  if (m === 0) return n;
  if (n === 0) return m;

  // Use single-row DP for memory efficiency
  const prev = Array.from({ length: n + 1 }, (_, i) => i);

  for (let i = 1; i <= m; i++) {
    let prevDiag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= n; j++) {
      const temp = prev[j];
      if (a[i - 1] === b[j - 1]) {
        prev[j] = prevDiag;
      } else {
        prev[j] = 1 + Math.min(prevDiag, prev[j - 1], prev[j]);
      }
      prevDiag = temp;
    }
  }

  return prev[n];
}

/**
 * Find the closest command names to the given input using edit distance.
 * Returns suggestions sorted by distance, filtered to distance ≤ maxDistance.
 *
 * @param {string} input - The mistyped command
 * @param {string[]} candidates - Valid command names
 * @param {number} [maxDistance=2] - Maximum edit distance to include
 * @returns {{ name: string, distance: number }[]}
 */
export function suggestCommands(input, candidates, maxDistance = 2) {
  const lower = input.toLowerCase();
  return candidates
    .map((name) => ({ name, distance: editDistance(lower, name.toLowerCase()) }))
    .filter((s) => s.distance > 0 && s.distance <= maxDistance)
    .sort((a, b) => a.distance - b.distance);
}

/**
 * Format a "Did you mean?" suggestion string for CLI output.
 *
 * @param {string} input - The mistyped command
 * @param {string[]} candidates - Valid command names
 * @param {string} [prefix=""] - Command prefix (e.g. "ndx ", "rex ")
 * @returns {string | null} - Formatted suggestion or null if no matches
 */
export function formatTypoSuggestion(input, candidates, prefix = "") {
  const suggestions = suggestCommands(input, candidates);
  if (suggestions.length === 0) return null;

  if (suggestions.length === 1) {
    return `Did you mean '${prefix}${suggestions[0].name}'?`;
  }

  const names = suggestions.slice(0, 3).map((s) => `${prefix}${s.name}`);
  return `Did you mean one of: ${names.join(", ")}?`;
}

// ── Search ─────────────────────────────────────────────────────────────

/**
 * @typedef {Object} SearchResult
 * @property {string} name - Command name (e.g. "status" or "rex status")
 * @property {string} category - Category label
 * @property {string} summary - One-line description
 * @property {number} score - Relevance score (higher is better)
 * @property {string[]} matchReasons - What matched (e.g. "name", "keyword", "summary")
 */

/**
 * Search all help content for commands matching a keyword query.
 * Scores results by relevance: name match (10) > keyword match (5) > summary match (2).
 *
 * @param {string} query - Search query (case-insensitive)
 * @returns {SearchResult[]} - Results sorted by score descending
 */
export function searchHelp(query) {
  const lower = query.toLowerCase();
  const words = lower.split(/\s+/).filter(Boolean);
  /** @type {SearchResult[]} */
  const results = [];

  /**
   * Score a command entry against the query.
   * @param {CommandEntry} entry
   * @param {string} displayName
   */
  function scoreEntry(entry, displayName) {
    let score = 0;
    const matchReasons = [];

    // Name match (exact or partial)
    if (entry.name.toLowerCase() === lower) {
      score += 15;
      matchReasons.push("exact name match");
    } else if (entry.name.toLowerCase().includes(lower)) {
      score += 10;
      matchReasons.push("name");
    }

    // Keyword matches
    for (const kw of entry.keywords) {
      const kwLower = kw.toLowerCase();
      for (const word of words) {
        if (kwLower === word) {
          score += 5;
          matchReasons.push(`keyword: ${kw}`);
        } else if (kwLower.includes(word) || word.includes(kwLower)) {
          score += 3;
          matchReasons.push(`keyword: ${kw}`);
        }
      }
    }

    // Summary match
    const summaryLower = entry.summary.toLowerCase();
    for (const word of words) {
      if (summaryLower.includes(word)) {
        score += 2;
        matchReasons.push("summary");
      }
    }

    // Category match
    if (entry.category.toLowerCase().includes(lower)) {
      score += 1;
      matchReasons.push("category");
    }

    if (score > 0) {
      results.push({
        name: displayName,
        category: entry.category,
        summary: entry.summary,
        score,
        matchReasons: [...new Set(matchReasons)],
      });
    }
  }

  // Score top-level commands
  for (const entry of COMMAND_REGISTRY) {
    scoreEntry(entry, entry.name);
  }

  // Score subcommands
  for (const [tool, subs] of Object.entries(SUBCOMMAND_REGISTRY)) {
    for (const entry of subs) {
      scoreEntry(entry, `${tool} ${entry.name}`);
    }
  }

  // Deduplicate: if a command appears as both top-level and subcommand, keep the higher score
  const deduped = new Map();
  for (const r of results) {
    const existing = deduped.get(r.name);
    if (!existing || r.score > existing.score) {
      deduped.set(r.name, r);
    }
  }

  return [...deduped.values()].sort((a, b) => b.score - a.score);
}

/**
 * Format search results for CLI output with color highlighting.
 *
 * @param {SearchResult[]} results
 * @param {string} query
 * @returns {string}
 */
export function formatSearchResults(results, query) {
  if (results.length === 0) {
    return `No commands found matching '${query}'.

Try '${cmd("ndx --help")}' to see all available commands.`;
  }

  const lines = [`Search results for '${query}':\n`];

  for (const r of results.slice(0, 10)) {
    lines.push(`  ${cmd("ndx " + r.name)}`);
    lines.push(`    ${dim(r.summary)}`);
  }

  if (results.length > 10) {
    lines.push(`\n  ${dim(`... and ${results.length - 10} more results`)}`);
  }

  lines.push(`\n${dim("Run 'ndx <command> --help' for detailed help on a specific command.")}`);

  return lines.join("\n");
}

// ── Related commands ──────────────────────────────────────────────────

/**
 * Get related command names for a given command.
 *
 * @param {string} command - Command name
 * @param {string} [tool] - Optional tool scope (e.g. "rex")
 * @returns {string[]}
 */
export function getRelatedCommands(command, tool) {
  if (tool && SUBCOMMAND_REGISTRY[tool]) {
    const entry = SUBCOMMAND_REGISTRY[tool].find((e) => e.name === command);
    if (entry) return entry.related;
  }

  const entry = COMMAND_REGISTRY.find((e) => e.name === command);
  return entry ? entry.related : [];
}

/**
 * Format a "See also" line for related commands.
 *
 * @param {string[]} related - Related command names
 * @param {string} [prefix="ndx"] - Command prefix
 * @returns {string | null}
 */
export function formatRelatedCommands(related, prefix = "ndx") {
  if (related.length === 0) return null;
  return `See also: ${related.map((r) => cmd(`${prefix} ${r}`)).join(dim(", "))}`;
}

// ── Navigation helpers ────────────────────────────────────────────────

/**
 * Get all valid command names for the orchestrator.
 * @returns {string[]}
 */
export function getOrchestratorCommands() {
  return COMMAND_REGISTRY.map((e) => e.name);
}

/**
 * Get all valid subcommand names for a tool.
 * @param {string} tool - Tool name (rex, hench, sourcevision)
 * @returns {string[]}
 */
export function getToolSubcommands(tool) {
  const registry = SUBCOMMAND_REGISTRY[tool] || SUBCOMMAND_REGISTRY[tool === "sv" ? "sourcevision" : tool];
  return registry ? registry.map((e) => e.name) : [];
}

/**
 * Format tool-specific help showing its subcommands with drill-down hints.
 * Uses consistent color coding: command names in cyan, summaries in default.
 *
 * @param {string} tool - Tool name
 * @returns {string | null}
 */
export function formatToolHelp(tool) {
  const normalizedTool = tool === "sv" ? "sourcevision" : tool;
  const subs = SUBCOMMAND_REGISTRY[normalizedTool];
  if (!subs) return null;

  const toolLabels = { rex: "Rex", hench: "Hench", sourcevision: "SourceVision" };
  const label = toolLabels[normalizedTool] || normalizedTool;

  const lines = [`${bold(label)} ${dim("—")} available commands:\n`];

  // Calculate padding for alignment
  const maxNameLen = Math.max(...subs.map((e) => e.name.length));
  const pad = Math.max(maxNameLen + 4, 18);

  for (const entry of subs) {
    const nameText = cmd(entry.name);
    const rawNameLen = entry.name.length;
    const spacing = " ".repeat(Math.max(pad - rawNameLen - 2, 2));
    lines.push(`  ${nameText}${spacing}${entry.summary}`);
  }

  lines.push(`\n${dim(`Run '${tool} <command> --help' for detailed help on a specific command.`)}`);

  return lines.join("\n");
}

// ── Orchestration command help definitions ────────────────────────────

/**
 * @typedef {Object} OrchestratorHelpDef
 * @property {string} summary - One-line description
 * @property {string} [description] - Multi-line description
 * @property {string|string[]} usage - Usage pattern(s)
 * @property {{title: string, content: string}[]} [sections] - Custom sections
 * @property {{flag: string, description: string}[]} [options] - Options
 * @property {{command: string, description: string}[]} [examples] - Examples
 * @property {string[]} [related] - Related commands
 */

/**
 * What each analyze mode sends to a model. A copy of ANALYZE_MODEL_USE in
 * packages/sourcevision/src/cli/help.ts (core cannot import it);
 * tests/integration/analyze-help-parity.test.js fails when they differ.
 */
export const ANALYZE_MODEL_USE =
  "Default    Calls the configured model with code facts: file paths and roles,\n" +
  "           zone structure and import counts, each file's leading doc comment,\n" +
  "           and the rule documents (CLAUDE.md, AGENTS.md, ARCHITECTURE.md,\n" +
  "           hints.md). Source file bodies are not sent. With a TypeSafe key\n" +
  "           the run is a cascade: TypeSafe answers judgments, and only zones\n" +
  "           it is unsure of go to the text model (in a background\n" +
  "           'sv narrate' unless --wait).\n" +
  "--narrate  The same facts for every zone go to the text model, even with a\n" +
  "           TypeSafe key.\n" +
  "--fast     Sends nothing: no model or network call.\n" +
  "--deep     Adds no model use of its own: each detected sub-package is\n" +
  "           analyzed first, in the chosen mode, then the root.";

/** @type {Record<string, OrchestratorHelpDef>} */
const ORCHESTRATOR_HELP_DEFS = {
  prd: {
    summary: "export or import the PRD — as a portable bundle or a prose document",
    description:
      "Carries a PRD between machines as a single JSON file, without sharing the\n" +
      "repo.\n" +
      "\n" +
      "  ndx prd export   spawns 'rex export'         — write the bundle\n" +
      "  ndx prd import   spawns 'rex import-bundle'  — rebuild the tree from it\n" +
      "\n" +
      "The bundle preserves item ids, hierarchy, status, acceptance criteria,\n" +
      "tags, dependencies and attribution, and carries the PRD schema version so\n" +
      "a bundle from a newer rex is refused rather than imported partially.\n" +
      "\n" +
      "It is a transport artifact, not PRD storage: it must be written outside\n" +
      ".rex/prd_tree/, and nothing reads it as a backend. Import rebuilds the\n" +
      "folder tree through the normal store write path, under the PRD lock.\n" +
      "\n" +
      "--item=<id-or-slug> scopes the export to one epic, feature or task. The\n" +
      "scope is a closure: the item arrives with every descendant, with the\n" +
      "transitive blockedBy closure so nothing imports with a dangling\n" +
      "dependency, and with the ancestor containers that place it at its\n" +
      "original depth. The summary counts the requested subtree and the\n" +
      "closure's contribution separately.\n" +
      "\n" +
      "'ndx prd export --format=narrative' renders something different: prose\n" +
      "Markdown for a stakeholder, with no ids, folder slugs or status codes.\n" +
      "Epics become sections with a goal and a rationale, features become\n" +
      "described capabilities, and acceptance criteria become sentences under\n" +
      "\"How we'll know it's done\". Scope it to one initiative with\n" +
      "--item=<id-or-slug>.\n" +
      "\n" +
      "Narrative output is ONE-WAY — 'ndx prd import' cannot read it. Export the\n" +
      "JSON bundle whenever the PRD has to make a round trip.\n" +
      "\n" +
      "Not to be confused with 'ndx export', which publishes the static\n" +
      "dashboard.",
    usage: [
      "ndx prd export --out=<path.json> [dir]",
      "ndx prd export --item=<id-or-slug> --out=<path.json> [dir]",
      "ndx prd export --format=narrative --out=<path.md> [dir]",
      "ndx prd import --in=<path.json> [options] [dir]",
    ],
    options: [
      { flag: "--out=<path>", description: "Output path (export; required)" },
      { flag: "--in=<path>", description: "Bundle input path (import; required)" },
      { flag: "--format=narrative", description: "Export: render prose Markdown instead of the bundle (one-way)" },
      { flag: "--item=<id-or-slug>", description: "Export: scope to one item — its subtree, blockers and ancestors" },
      { flag: "--include-completed", description: "Export: narrative only — keep finished work, for a retrospective" },
      { flag: "--replace", description: "Import: overwrite the tree instead of merging into it" },
      { flag: "--yes, -y", description: "Import: skip the --replace confirmation prompt" },
      { flag: "--format=json", description: "Machine-readable summary" },
    ],
    examples: [
      { command: "ndx prd export --out=./prd-bundle.json .", description: "Write the whole PRD to a bundle" },
      { command: "ndx prd export --item=checkout-overhaul --out=./checkout.json .", description: "Carry one epic to another machine" },
      { command: "ndx prd export --format=narrative --out=./prd.md .", description: "Write a stakeholder document" },
      { command: "ndx prd export --format=narrative --item=checkout-overhaul --out=./checkout.md .", description: "Document one epic" },
      { command: "ndx prd import --in=./prd-bundle.json .", description: "Merge a bundle into the local PRD" },
      { command: "ndx prd import --in=./prd-bundle.json --replace --yes .", description: "Replace the local PRD outright" },
    ],
    related: ["export", "status"],
  },
  init: {
    summary: "initialize all tools",
    description: "Sets up the SourceVision, Rex and Hench state directories in the target\ndirectory: under .ndx/ for a new project, and at the project root\n(.sourcevision/, .rex/, .hench/) for one already initialized there, which\nkeeps its layout until 'ndx migrate-layout' moves it. The summary names\nwhichever ones it wrote.\n\nRuns sourcevision init → rex init → hench init in sequence.\nPrompts for an LLM vendor (claude, codex, google, or local) unless --provider is given.\nProvisions assistant surfaces for both Claude and Codex unless limited\nby --no-claude, --no-codex, --claude-only, --codex-only, or --assistants=.\n\nWhen the target directory is not inside a git repository, init offers to\ncreate one. That prompt only appears on a TTY — pass --git (or --no-git) to\nanswer it ahead of time, which is what scripted and dashboard-driven runs\nmust do.\n\nThe init summary reports each assistant surface separately, listing the\nspecific artifacts (instruction files, skills, permissions, MCP servers)\nthat were provisioned for the repo.",
    usage: "ndx init [options] [dir]",
    options: [
      { flag: "--project=<name>", description: "Project name for config (default: directory basename)" },
      { flag: "--provider=<vendor>", description: "LLM vendor to configure: claude, codex, google, or local (skips interactive prompt)" },
      { flag: "--model=<id>", description: "Model ID to persist (used with --provider)" },
      { flag: "--claude-model=<id>", description: "Claude model ID (implies --provider=claude)" },
      { flag: "--codex-model=<id>", description: "Codex model ID (implies --provider=codex)" },
      { flag: "--analyze", description: "Also run SourceVision analysis after init" },
      { flag: "--git", description: "Create a git repository when the target directory is not in one (answers the preflight prompt; required for non-interactive runs)" },
      { flag: "--no-git", description: "Never create a git repository — skip the preflight prompt and leave auto-commit features off" },
      { flag: "--no-commit", description: "Leave the files init writes uncommitted (by default init commits exactly the paths it created or changed)" },
      { flag: "--no-claude", description: "Skip Claude Code integration (no CLAUDE.md, .claude/ modifications)" },
      { flag: "--no-codex", description: "Skip Codex integration (no AGENTS.md, .agents/, .codex/ modifications)" },
      { flag: "--claude-only", description: "Provision only Claude Code surfaces (equivalent to --no-codex)" },
      { flag: "--codex-only", description: "Provision only Codex surfaces (equivalent to --no-claude)" },
      { flag: "--assistants=<list>", description: "Comma-separated list of assistants to provision (e.g. --assistants=claude,codex)" },
      { flag: "--mcp-scope=local", description: "Register Claude MCP servers via 'claude mcp add --scope local' instead of the tracked .mcp.json default" },
      { flag: "--no-llm", description: "Static-only, for batch runs: spawn no vendor CLI and make no model or network call (no auth check, no claude MCP lookup, no update check, no provider or model prompt); the vendor is recorded only from --provider or existing config" },
      { flag: "--readme", description: "Also generate a README from the project's manifest: README.md, or README.proposed.md beside an existing README (which is never touched). Off by default" },
    ],
    examples: [
      { command: "ndx init", description: "Initialize in current directory (prompts for vendor)" },
      { command: "ndx init --provider=claude .", description: "Initialize with Claude (skips vendor prompt)" },
      { command: "ndx init --provider=codex .", description: "Initialize with Codex (skips vendor prompt)" },
      { command: "ndx init --provider=claude --model=claude-sonnet-5-6 .", description: "Set vendor and model explicitly" },
      { command: "ndx init --claude-model=claude-sonnet-5-6 .", description: "Set Claude model (implies --provider=claude)" },
      { command: "n-dx init --codex-model=gpt-6.2-sol .", description: "Set Codex model (implies --provider=codex)" },
      { command: "n-dx init --claude-model=claude-sonnet-5-6 --codex-model=gpt-6.2-sol .", description: "Configure both vendors at once" },
      { command: "ndx init --analyze .", description: "Initialize and analyze codebase" },
      { command: "ndx init --git .", description: "Initialize a blank folder and create a git repository in it" },
      { command: "ndx init --claude-only .", description: "Initialize with Claude surfaces only" },
      { command: "ndx init --codex-only .", description: "Initialize with Codex surfaces only" },
      { command: "ndx init --no-codex .", description: "Initialize without Codex integration" },
      { command: "ndx init --assistants=claude .", description: "Initialize with only Claude surfaces" },
      { command: "ndx init --mcp-scope=local .", description: "Register Claude MCP servers via local scope instead of tracked .mcp.json" },
      { command: "ndx init --no-llm --no-commit .", description: "Initialize with no model, vendor CLI or network call (batch scans)" },
      { command: "ndx init --readme .", description: "Initialize and generate a README (or README.proposed.md)" },
    ],
    related: ["plan", "status", "config"],
  },
  analyze: {
    summary: "run SourceVision codebase analysis",
    description: "Runs the SourceVision analysis pipeline on the target directory.\nProduces zone maps, import graphs, component catalogs, and findings.\nBy default it sends code facts to the configured model; --fast sends nothing.\nOutput is written to .sourcevision/.",
    usage: "ndx analyze [options] [dir]",
    sections: [{ title: "Model use", content: ANALYZE_MODEL_USE }],
    options: [
      { flag: "--narrate", description: "Send every zone's facts to the text model, even when a TypeSafe key selects the judgment cascade" },
      { flag: "--wait", description: "Cascade mode: narrate uncertain zones before returning instead of in a background child" },
      { flag: "--deep", description: "Analyze each detected sub-package first, then the root (same model use as the chosen mode)" },
      { flag: "--full", description: "Re-analyze all phases, ignoring cache" },
      { flag: "--lite", description: "File-name-only scan (faster, less detail)" },
      { flag: "--fast", description: "Static only: no model or network calls, the update check included (for batch scans)" },
      { flag: "--include-minified", description: "Map minified bundles (*.min.js, long-line files) in callgraph.json too" },
      { flag: "--third-party=<glob>", description: "Treat files matching <glob> as copied-in third-party code (repeatable; !<glob> denies)" },
      { flag: "--third-party-file=<path>", description: "Read third-party globs from a file (one per line, or a JSON array)" },
      { flag: "--include-third-party", description: "Map third-party and mirror-copy files in callgraph.json too" },
      { flag: "--exclude-dir=<dir>", description: "Never enter <dir> (relative to the project root, no '..'), e.g. one it cannot read (repeatable)" },
      { flag: "--quiet, -q", description: "Suppress informational output" },
    ],
    examples: [
      { command: "ndx analyze", description: "Run analysis in current directory" },
      { command: "ndx analyze --fast .", description: "Static analysis only: no model or network calls" },
      { command: "ndx analyze --deep .", description: "Analyze each sub-package, then the root" },
      { command: "ndx analyze --deep --full .", description: "Full deep re-analysis" },
    ],
    related: ["recommend", "plan", "init"],
  },
  recommend: {
    summary: "show or accept SourceVision-based recommendations",
    description: "Reads SourceVision findings and maps them to actionable PRD recommendations.\nFindings are grouped by zone and category into hierarchical tasks.\nUse --accept to add recommendations to the PRD, --acknowledge to dismiss findings.",
    usage: "ndx recommend [options] [dir]",
    options: [
      { flag: "--accept", description: "Accept all recommendations into the PRD" },
      { flag: "--accept=<sel>", description: "Accept specific recommendations (=1,3,5 or =all)" },
      { flag: "--actionable-only", description: "Filter to anti-patterns, suggestions, and move-file findings only" },
      { flag: "--acknowledge=<sel>", description: "Acknowledge specific findings (=all or =1,2,3)" },
      { flag: "--acknowledge-completed", description: "Acknowledge findings from completed PRD tasks" },
      { flag: "--show-all", description: "Include acknowledged findings in output" },
      { flag: "--format=json", description: "Machine-readable JSON output" },
      { flag: "--max-findings-per-task=<n>", description: "Findings per task (default: 10)" },
    ],
    examples: [
      { command: "ndx recommend", description: "Show current recommendations" },
      { command: "ndx recommend --accept .", description: "Accept all into PRD" },
      { command: "ndx recommend --actionable-only .", description: "Show only actionable findings" },
      { command: "ndx recommend --acknowledge=all .", description: "Acknowledge all findings" },
    ],
    related: ["analyze", "plan", "work"],
  },
  plan: {
    summary: "analyze codebase and generate PRD proposals",
    description: "Runs SourceVision analysis then Rex analyze to scan the codebase and\ngenerate PRD proposals. Proposals are reviewed interactively unless\n--accept is passed.",
    usage: "ndx plan [options] [dir]",
    options: [
      { flag: "--accept", description: "Accept all proposals without review" },
      { flag: "--guided", description: "Interactive spec builder for new projects" },
      { flag: "--file=<path>", description: "Import from a document (skip SourceVision scan)" },
      { flag: "--lite", description: "File-name-only scan (faster, less detail)" },
      { flag: "--no-llm", description: "Force algorithmic pipeline, skip LLM" },
      { flag: "--model=<name>", description: "Override LLM model" },
      { flag: "--chunk-size=<n>", description: "Proposals per page in interactive review" },
      { flag: "--quiet, -q", description: "Suppress informational output" },
    ],
    examples: [
      { command: "ndx plan", description: "Analyze and review proposals interactively" },
      { command: "ndx plan --accept .", description: "Auto-accept all proposals" },
      { command: "ndx plan --file=spec.md .", description: "Generate PRD from a spec document" },
      { command: "ndx plan --guided .", description: "Guided setup for a new project" },
    ],
    related: ["init", "add", "work", "status"],
  },
  add: {
    summary: "add items to the PRD",
    description: "Add items to the PRD from freeform descriptions, files, or stdin.\nDelegates to 'rex add' — supports smart-add (LLM-powered),\nmanual level-based add, and file import.\nOn a v2 PRD (product/ and changes/) each add creates a change in the Inbox\nand prints it with its suggested placement ('rex change place' records one).\n--criterion is the item's acceptance criteria; a capability's capability\ncriteria are edited with 'rex product edit'.",
    usage: [
      "ndx add <level> [dir]",
      'ndx add "<description>" ["<desc2>"]',
      "ndx add --file=<path> [dir]",
      "echo \"desc\" | ndx add [dir]",
      'ndx add <level> --title="..." [--parent=<id>] [--criterion="..."] [--blocked-by=<id,...>] [dir]',
    ],
    sections: [
      {
        title: "Manual mode",
        content:
          "--title adds one item exactly as written and skips the smart-add model call.\n" +
          "--parent, --criterion and --blocked-by apply only in manual mode.",
      },
    ],
    options: [
      { flag: "--file=<path>", description: "Import ideas from a freeform text file (repeatable)" },
      { flag: "--model=<name>", description: "Override LLM model for smart-add" },
      { flag: "--title=\"...\"", description: "Manual mode: the item's title (no model call)" },
      { flag: "--parent=<id>", description: "Manual mode: parent item ID to nest under" },
      { flag: "--criterion=\"...\"", description: "Manual mode: acceptance criterion (repeatable, one per flag)" },
      { flag: "--blocked-by=<id,...>", description: "Manual mode: IDs this item waits on (comma-separated or repeated)" },
      { flag: "--quiet, -q", description: "Suppress informational output" },
    ],
    examples: [
      { command: 'ndx add "Add user authentication"', description: "Smart-add from description" },
      { command: 'ndx add task --title="Login form" --parent=abc --criterion="Rejects an empty password" --blocked-by=t1', description: "Manually add a task with no model call" },
      { command: "ndx add epic", description: "Manually add an epic" },
      { command: "ndx add --file=ideas.md .", description: "Import from a text file" },
      { command: 'echo "dark mode" | ndx add', description: "Pipe description via stdin" },
    ],
    related: ["plan", "status", "work"],
  },
  refresh: {
    summary: "refresh dashboard data and UI artifacts",
    description: "Runs SourceVision analysis and rebuilds dashboard UI artifacts.\nOptionally regenerates PR markdown.",
    usage: "ndx refresh [options] [dir]",
    options: [
      { flag: "--ui-only", description: "Rebuild UI artifacts only (skip data analysis)" },
      { flag: "--data-only", description: "Refresh SourceVision data only (skip UI build)" },
      { flag: "--pr-markdown", description: "Regenerate .sourcevision/pr-markdown.md only (skip analyze/build)" },
      { flag: "--no-build", description: "Skip UI build step after data refresh" },
      { flag: "--fast", description: "Structural-only analysis — skip LLM archetype/zone enrichment (much faster)" },
      { flag: "--live-server", description: "Dashboard-triggered mode: keep the running server alive (requires --data-only, --no-build, or --pr-markdown)" },
      { flag: "--quiet, -q", description: "Suppress informational output from delegated tools" },
    ],
    examples: [
      { command: "ndx refresh", description: "Run full refresh (data + UI build)" },
      { command: "ndx refresh --data-only .", description: "Refresh SourceVision data only" },
      { command: "ndx refresh --ui-only .", description: "Rebuild UI only" },
      { command: "ndx refresh --pr-markdown .", description: "Run only PR markdown regeneration path" },
    ],
    related: ["plan", "start", "web"],
  },
  work: {
    summary: "execute the next task autonomously",
    description: "Picks the next actionable task from the PRD and runs an autonomous\nagent (hench) to implement it. Delegates to 'hench run'.\nRequires explicit vendor config: run 'ndx config llm.vendor claude',\n'ndx config llm.vendor codex', or 'ndx config llm.vendor local' before using this command.",
    usage: "ndx work [options] [dir]",
    options: [
      { flag: "--task=<id>", description: "Target a specific Rex task or a change that runs as one task, by ID" },
      { flag: "--epic=<id|title>", description: "Only consider tasks within the specified epic" },
      { flag: "--epic-by-epic", description: "Process epics sequentially" },
      { flag: "--mine", description: "Only pick tasks whose assignee matches the current user (resolved from git identity). An explicit --task bypasses it. Refused with --epic-by-epic" },
      { flag: "--tags=<a,b>", description: "Only pick tasks carrying at least one of these tags" },
      { flag: "--auto", description: "Skip interactive selection, autoselect by priority" },
      { flag: "--iterations=<n>", description: "Run multiple tasks sequentially" },
      { flag: "--loop", description: "Run continuously until all tasks complete or Ctrl+C" },
      { flag: "--dry-run", description: "Print the task brief without calling Claude" },
      { flag: "--resolve", description: "With --task: print, as JSON, the settings an autonomous run would use, the config key behind each, and every reason it would refuse to start. Runs nothing, and works without a configured vendor (reported as a refusal). See 'hench run --help'" },
      { flag: "--plan-queue", description: "Print tracks of ready tasks that can run side by side, each with its command, and a reason for every ready task left out (--format=json for JSON). Advisory: runs nothing, claims nothing, writes nothing. See 'hench run --help'" },
      { flag: "--require-unblocked", description: "With --task: refuse to start the task while any of its blockers is not completed (an explicit --task otherwise ignores blockers). --plan-queue track commands pass it on each blocked step" },
      { flag: "--review", description: "Run an adversarial review pass after each task validates: fix must-fix findings in-session, capture the rest to the PRD" },
      { flag: "--review-mode=<off|self|pair>", description: "Who reviews: self (this vendor), pair (another vendor reviews, the executor fixes) or off. --review is self, --no-review is off; overrides a task's saved reviewMode" },
      { flag: "--reviewer=<claude|codex>", description: "The pair reviewer's vendor, over the task's saved reviewVendor and hench.review.vendor. Must differ from the executor's vendor; refused with --review or --no-review" },
      { flag: "--review-model=<model>", description: "Model for the review pass (default: the recommended reviewer for your vendor)" },
      { flag: "--review-optional", description: "Accept a best-effort review: warn instead of refusing the completion when the reviewer cannot start" },
      { flag: "--no-review", description: "No review pass for this run, even when the task saved review:true. Refused with --review, --review-model or --review-optional" },
      { flag: "--quick-review", description: "Experimental: run the quick review step for this run, over hench.quickReview.enabled. Fresh reviewers (hench.quickReview.reviews, default 3) read the validated diff, and one fresh session fixes their must-fix and should-fix findings. Needs the CLI provider; refused with --no-quick-review" },
      { flag: "--no-quick-review", description: "Experimental: no quick review for this run, even when hench.quickReview.enabled is true. Refused with --quick-review" },
      { flag: "--skip-test-gate", description: "Skip the mandatory full test suite gate before commit for this run (persistent equivalent: hench.skipFullTestGate)" },
      { flag: "--no-skip-test-gate", description: "Run the full test suite gate even when the task saved skipTestGate:true or hench.skipFullTestGate is set. Refused with --skip-test-gate" },
      { flag: "--accept-config-changes", description: "Take n-dx's own config files as reviewed when one changed after the last run ended and no n-dx command wrote it (the run is refused otherwise). `ndx config accept` does the same without starting a run" },
      { flag: "--approve-diff", description: "Show proposed changes and prompt for approval (was --review before the review pass took that flag)" },
      { flag: "--max-turns=<n>", description: "Override max agent turns per task" },
      { flag: "--token-budget=<n>", description: "Cap total tokens per run (0 = unlimited)" },
      { flag: "--model=<model>", description: "Override the Claude model" },
      { flag: "--yes", description: "Auto-confirm the proposed commit and skip rollback prompts" },
      { flag: "--queue-only", description: "Run only what is on the planned run queue (the dashboard's Queue panel): each autoselected task comes from the queue and the run ends when none of its items can run, never falling back to the PRD's own next task; a --task that is on the queue is taken off as it starts. The dashboard's Run button on the queue passes it" },
      { flag: "--allow-dirty", description: "Let autonomous runs (--auto/--loop/--epic-by-epic) start with an uncommitted working tree (they abort by default)" },
      { flag: "--keep-unsaved", description: "Start over unsaved files without asking and leave them alone: the run commits none of them, and fails naming the file if one changed or was committed while it ran. A copy of each is kept on this computer until it is as it was at the end ('hench unsaved' puts one back). n-dx's planning files are committed first. For one run only; it cannot be saved on a task or in the settings" },
      { flag: "--fresh", description: "Discard the cached orientation session so this run re-orients before forking task spawns (see hench.sessionStrategy)" },
    ],
    examples: [
      { command: "ndx work", description: "Run next task interactively" },
      { command: "ndx work --task=abc123 .", description: "Run a specific task" },
      { command: "ndx work --task=abc123 --resolve .", description: "Show what a run of abc123 would use, without running it" },
      { command: "ndx work --plan-queue .", description: "Show which ready tasks can run side by side, without running any" },
      { command: "ndx work --auto --loop .", description: "Continuously auto-run tasks" },
      { command: "ndx work --auto --yes .", description: "Run unattended, auto-commit each task" },
      { command: "ndx work --dry-run .", description: "Preview the brief without execution" },
      { command: "ndx work --auto --review .", description: "Auto-run with an adversarial review pass after each task" },
      { command: "ndx work --review --review-model=claude-fable-5-1 .", description: "Review on a specific model" },
      { command: "ndx work --task=abc123 --no-review .", description: "Run abc123 once without the review pass it saved" },
    ],
    sections: [
      {
        title: "Settings saved on a task",
        content:
          "A PRD item can carry a `run` block saying how it should be run,\n" +
          "written by the rex MCP tools, `rex update --run`, or the dashboard's\n" +
          "Prepare task modal. Each setting resolves as:\n" +
          "\n" +
          "  CLI flag > the task's run block > hench.* > llm.* > the default\n" +
          "\n" +
          "Resolution happens per task, after selection, so in --loop,\n" +
          "--iterations and --epic-by-epic every task runs with its own saved\n" +
          "settings -- a saved provider even chooses the cli or api loop for\n" +
          "that task alone. An explicit flag applies to every task in the loop.\n" +
          "\n" +
          "--no-review and --no-skip-test-gate turn a saved setting off for one\n" +
          "run. Passing a flag with its own negation is an error.\n" +
          "\n" +
          "A saved value this vendor cannot honour is skipped with a warning and\n" +
          "never stops a loop; a malformed block is ignored whole. Preview any of\n" +
          "it with --resolve, which names the key behind every setting.",
      },
    ],
    related: ["plan", "status"],
  },
  status: {
    summary: "show PRD status tree",
    description: "Displays the PRD hierarchy with status icons and completion stats.\nDelegates to 'rex status'. Completed items are hidden by default.",
    usage: "ndx status [options] [dir]",
    options: [
      { flag: "--all", description: "Show all items including completed" },
      { flag: "--coverage", description: "Show test coverage per task" },
      { flag: "--tokens=false", description: "Hide token usage summary" },
      { flag: "--since=<ISO>", description: "Filter token usage after timestamp" },
      { flag: "--until=<ISO>", description: "Filter token usage before timestamp" },
      { flag: "--format=tree|json", description: "Output format (default: tree)" },
    ],
    examples: [
      { command: "ndx status", description: "Show PRD tree" },
      { command: "ndx status --all", description: "Include completed items" },
      { command: "ndx status --format=json .", description: "JSON output for scripting" },
    ],
    related: ["plan", "usage", "work"],
  },
  usage: {
    summary: "token usage analytics",
    description: "Shows token consumption and cost estimates across all LLM operations.\nDelegates to 'rex usage'.",
    usage: "ndx usage [options] [dir]",
    options: [
      { flag: "--group=day|week|month", description: "Group usage by time period" },
      { flag: "--since=<ISO>", description: "Filter usage after timestamp" },
      { flag: "--until=<ISO>", description: "Filter usage before timestamp" },
      { flag: "--format=tree|json", description: "Output format (default: tree)" },
    ],
    examples: [
      { command: "ndx usage", description: "Show total token usage" },
      { command: "ndx usage --group=week", description: "Usage grouped by week" },
      { command: "ndx usage --format=json .", description: "Machine-readable output" },
    ],
    related: ["status"],
  },
  start: {
    summary: "serve this repository through the n-dx hub",
    description:
      "Registers this repository with the per-user hub and serves it at\n" +
      "http://127.0.0.1:3117/p/<id>/ — dashboard UI and MCP HTTP endpoints for\n" +
      "Rex and SourceVision. The hub starts on first use and runs one server per\n" +
      "repository, so several projects share the port without colliding.\n\n" +
      "--here opts out to the single-project server, which owns the port itself.",
    usage: "ndx start [subcommand] [options] [dir]",
    sections: [
      {
        title: "Subcommands",
        content:
          "(none)              Register with the hub (or start the server, with --here)\n" +
          "stop                Unregister this worktree (--here: stop the background server)\n" +
          "status              Report the hub, this project and its URL",
      },
      {
        title: "Stopping",
        content:
          "'ndx start stop' unregisters the worktree it runs in. While another\n" +
          "worktree of the repository is still registered, the project keeps being\n" +
          "served; the last one unregisters the project and stops its server. A hub\n" +
          "with no projects left exits, unless ~/.ndx/config.json sets\n" +
          "hub.keepAlive to true. 'ndx hub stop' stops the hub and every project.",
      },
      {
        title: "An older hub",
        content:
          "A hub keeps running across rebuilds and upgrades. When the one on the port\n" +
          "is another build than this ndx starts, 'ndx start' replaces it on the same\n" +
          "port and home, and every project it served comes back on its own /p/<id>/\n" +
          "URL. If an agent run or an MCP session is live on it, the replacement waits\n" +
          "for the next 'ndx start' after that work ends; --replace-hub does it now.",
      },
      {
        title: "Port handling (--here)",
        content:
          "Starting again for the same directory restarts that server on the same port.\n" +
          "If the port is held by an n-dx dashboard for a DIFFERENT directory, that\n" +
          "server is left running and this one moves to the next free port in\n" +
          "3117–3200. A non-n-dx occupant is cleared to free the port.",
      },
      {
        title: "Access token",
        content:
          "Every account on a machine can reach 127.0.0.1, so the hub and the\n" +
          "project servers require a per-user token. 'ndx start'\n" +
          "creates it at <ndx home>/auth.token (mode 0600) and passes it to every\n" +
          "server it starts. The URL it prints carries a one-time sign-in nonce,\n" +
          "never the token: valid once, for 30 minutes, it signs that browser\n" +
          "tab in (run 'ndx start' again for a fresh link). Scripts and MCP\n" +
          "clients send it as 'X-Ndx-Token: <token>' or 'Authorization: Bearer\n" +
          "<token>'; the printed 'claude mcp add' lines include the header.\n" +
          "--no-auth, or web.auth false in .n-dx.local.json, turns it off.",
      },
    ],
    options: [
      { flag: "--port=<N>", description: "Hub port (default: 3117, or hub.port in ~/.ndx/config.json); with --here, this server's port" },
      { flag: "--here", description: "Single-project server instead of the hub (also: web.mode \"here\" in .n-dx.json)" },
      { flag: "--hub", description: "Register with the hub — the default since 0.7.0; accepted for compatibility" },
      { flag: "--background", description: "With --here, run as a background daemon" },
      { flag: "--open", description: "Open the project URL in the browser (through an owner-only sign-in page in the ndx home, so the one-time link never appears in a process list)" },
      { flag: "--replace-hub", description: "Replace a hub that is another build than this ndx now, even while an agent run or MCP session is live on it" },
      { flag: "--no-auth", description: "Run without the per-user dashboard token (also: web.auth false in .n-dx.local.json; the tracked .n-dx.json cannot turn it off). Loopback is shared by every account on the host; the token is what keeps another account out" },
    ],
    examples: [
      { command: "ndx start .", description: "Register with the hub; several repos share port 3117" },
      { command: "ndx start status .", description: "Report the hub, this project and its URL" },
      { command: "ndx start stop .", description: "Unregister this worktree" },
      { command: "ndx start --here .", description: "Single-project server on this port" },
      { command: "ndx start --here --background .", description: "Single-project server as a background daemon" },
    ],
    related: ["hub", "web", "dev"],
  },
  hub: {
    summary: "inspect, start or stop the per-user n-dx hub",
    description:
      "The hub is one process per user: it owns port 3117, keeps the project\n" +
      "registry in ~/.ndx/hub.json, and runs one dashboard server per registered\n" +
      "repository. 'ndx start' starts and registers with it; these subcommands\n" +
      "address the hub itself, from any directory. A machine that still has\n" +
      "~/.n-dx keeps using it; $NDX_HOME overrides either.",
    usage: "ndx hub [status|start|stop] [options]",
    sections: [
      {
        title: "Subcommands",
        content:
          "status              Hub pid, port, uptime and every registered project (default)\n" +
          "start               Start the hub when none runs; it brings back every project in hub.json\n" +
          "stop                Stop the hub and every project server it runs",
      },
      {
        title: "Stopping for an update",
        content:
          "'stop --for-update --holder=<name>' is what the desktop app runs before it\n" +
          "installs n-dx. It stops the hub only while <name> holds new runs and nothing\n" +
          "is running; otherwise it exits with code 75 and changes nothing. The hub\n" +
          "writes its signed-in tabs and its queue, held loops included, for the next\n" +
          "hub: 'ndx hub start' within 30 minutes brings them back. A plain stop\n" +
          "discards them, so every tab signs in again and the queue starts empty.",
      },
    ],
    options: [
      { flag: "--port=<N>", description: "Hub port (default: 3117, or hub.port in ~/.ndx/config.json)" },
      { flag: "--for-update", description: "stop: only when quiet, keeping tabs and queue for the next hub" },
      { flag: "--holder=<name>", description: "stop --for-update: the holder whose hold must be in force" },
    ],
    examples: [
      { command: "ndx hub status", description: "What the hub is serving right now" },
      { command: "ndx hub start", description: "Start the hub and its registered projects" },
      { command: "ndx hub stop", description: "Stop the hub and every project server" },
      { command: "ndx hub stop --for-update --holder=desktop", description: "Stop it for an update, keeping tabs and queue" },
    ],
    related: ["start"],
  },
  web: {
    summary: "alias for 'ndx start'",
    description: "Legacy alias for 'ndx start'. See 'ndx start --help' for full details.",
    usage: "ndx web [subcommand] [options] [dir]",
    examples: [
      { command: "ndx web .", description: "Start server" },
      { command: "ndx web --background .", description: "Start as background daemon" },
    ],
    related: ["start"],
  },
  "migrate-layout": {
    summary: "move an existing project's n-dx state into .ndx/",
    description:
      "Projects initialized before the .ndx/ layout keep their state in .rex/,\n" +
      ".hench/, .sourcevision/ and five loose .n-dx* files at the project root.\n" +
      "Every command reads either shape, so migrating is optional — this is how\n" +
      "you do it when you choose to.\n\n" +
      "The result is renames plus two dotfiles. Tracked paths move with 'git mv'\n" +
      "so 'git log --follow' still reaches their history; ignored and untracked\n" +
      "state moves with them; and the .gitignore and .gitattributes patterns are\n" +
      "rewritten to name the new paths, because an eol pin on the old PRD\n" +
      "directory matches nothing once the PRD lives in .ndx/rex/.\n\n" +
      "The move is then verified — every path arrived, and 'rex validate' gives\n" +
      "the same answer it gave before. A failed check restores the project to\n" +
      "the legacy layout and commits nothing. Running it on a project already on\n" +
      ".ndx/ is a no-op.",
    usage: "ndx migrate-layout [options] [dir]",
    options: [
      { flag: "--dry-run", description: "Print the moves and change nothing" },
      { flag: "--no-commit", description: "Stage the migration but leave the commit to you" },
    ],
    examples: [
      { command: "ndx migrate-layout --dry-run .", description: "See what would move" },
      { command: "ndx migrate-layout .", description: "Migrate, verify, and commit" },
      { command: "ndx migrate-layout --no-commit .", description: "Migrate and review before committing" },
    ],
    related: ["init", "which"],
  },
  migrate: {
    summary: "migrate to the current layout and PRD schema, or plan and apply v1 → v2",
    description:
      "With neither --plan nor --apply, runs every step the project still\n" +
      "needs, in order: the layout move into .ndx/ (as migrate-layout), the\n" +
      "prd.md / prd.json conversion to the folder tree, then the v1 → v2 plan\n" +
      "(to --out, default ./migration-plan.json) and its apply. A step already\n" +
      "done is skipped, so a failed run resumes where it stopped. --dry-run\n" +
      "rehearses each step that can, and stops before the first that cannot.\n" +
      "It runs no model by default (the plan is rules-only); --with-models\n" +
      "turns the model passes on.\n\n" +
      "--plan classifies every v1 item into the v2 product and change layers\n" +
      "and writes the proposal to two files: the JSON plan, keyed by v1 item id,\n" +
      "which --apply reads, and a Markdown summary for a person.\n\n" +
      "Planning writes nothing to the PRD. The two output files are the only\n" +
      "artifacts; they must sit outside the rex directory and the command\n" +
      "refuses a path inside it.\n\n" +
      "--apply writes the v2 tree from the reviewed plan and removes the v1\n" +
      "tree, in one PRD transaction. --plan=<path> names the plan (default\n" +
      "./migration-plan.json, where --plan writes it). --dry-run rehearses the\n" +
      "apply, reports what each v1 kind becomes, and writes nothing.\n\n" +
      "Re-planning reads the plan already at --out and reuses every model\n" +
      "answer whose item, question and model still match, so an unchanged PRD\n" +
      "is re-planned into a byte-identical file without asking anything. That\n" +
      "is also the retry path after a model error: the answers already paid\n" +
      "for are kept and the next run continues from them.\n\n" +
      "Delegates to 'rex migrate-plan' and 'rex migrate-apply', which document\n" +
      "the full flag sets.",
    usage: "ndx migrate [options] [dir] | ndx migrate --plan [options] [dir] | ndx migrate --apply [--plan=<path>] [--dry-run] [dir]",
    options: [
      { flag: "--plan", description: "Plan the migration; with --apply, --plan=<path> names the plan to apply" },
      { flag: "--apply", description: "Apply the reviewed plan (default ./migration-plan.json)" },
      { flag: "--dry-run", description: "Rehearse and report; write nothing (without --plan or --apply the plan file is still written, rules-only unless --with-models)" },
      { flag: "--with-models", description: "With --dry-run and no --plan or --apply: run the model passes too" },
      { flag: "--no-commit", description: "Without --plan or --apply: move the layout without committing the move" },
      { flag: "--out=<path>", description: "Where to write the JSON plan (default: ./migration-plan.json)" },
      { flag: "--summary=<path>", description: "Where to write the Markdown summary (default: --out with .md)" },
      { flag: "--rules-only", description: "Run the rules alone: no model calls, no cost" },
      { flag: "--no-jev-review", description: "Skip the Jev review pass" },
    ],
    examples: [
      { command: "ndx migrate .", description: "Run every step the project still needs" },
      { command: "ndx migrate --plan --rules-only .", description: "A free, deterministic first look" },
      { command: "ndx migrate --plan .", description: "Plan with the configured models" },
      { command: "ndx migrate --plan --out=./plans/v2.json .", description: "Write the plan somewhere else" },
      { command: "ndx migrate --apply --dry-run .", description: "See what applying the plan would do" },
      { command: "ndx migrate --apply --plan=./plans/v2.json .", description: "Apply a reviewed plan" },
    ],
    related: ["migrate-layout", "validate"],
  },
  ci: {
    summary: "run analysis pipeline and validate PRD health",
    description: "Runs the full CI pipeline: SourceVision analysis followed by PRD\nvalidation. Reports pass/fail status suitable for CI systems.",
    usage: "ndx ci [options] [dir]",
    options: [
      { flag: "--format=json", description: "Machine-readable JSON output" },
    ],
    examples: [
      { command: "ndx ci", description: "Run CI pipeline" },
      { command: "ndx ci --format=json .", description: "JSON output for CI integration" },
    ],
    related: ["plan", "status"],
  },
  dev: {
    summary: "start dev server with live reload",
    description: "Starts the development server with hot module replacement for the\nweb dashboard. Requires .sourcevision/ to exist.",
    usage: "ndx dev [options] [dir]",
    options: [
      { flag: "--port=<N>", description: "Server port (default: 3117)" },
      { flag: "--scope=<pkg>", description: "Limit to a specific package" },
    ],
    examples: [
      { command: "ndx dev .", description: "Start dev server" },
      { command: "ndx dev --port=8080 .", description: "Custom port" },
    ],
    related: ["start"],
  },
  "install-sample": {
    summary: "install a safe, easily destroyable sample webapp",
    description:
      "Writes a small static webapp to <dir>/sample-app/ and adds a sample change\n" +
      "to the PRD with two tasks: a counter bug to fix and a dark mode to add.\n" +
      "Use it to try 'ndx work' and the dashboard on something disposable.\n" +
      "'ndx destroy-sample' removes both again.",
    usage: "ndx install-sample [dir]",
    examples: [
      { command: "ndx install-sample .", description: "Install into the current project" },
      { command: "ndx work --auto .", description: "Then let the agent pick up a sample task" },
    ],
    related: ["destroy-sample", "start", "work"],
  },
  "destroy-sample": {
    summary: "remove the sample webapp and its PRD items",
    description:
      "Removes <dir>/sample-app/ and the sample PRD items 'ndx install-sample'\n" +
      "added. It removes the PRD items first, and stops without deleting\n" +
      "anything when the PRD is locked by another writer.",
    usage: "ndx destroy-sample [dir]",
    examples: [{ command: "ndx destroy-sample .", description: "Remove the sample from the current project" }],
    related: ["install-sample"],
  },
  iso: {
    tool: "ndx",
    command: "iso",
    summary: "render a standalone isometric architecture map",
    usage: "ndx iso [options] [dir]",
    description:
      "Renders a single self-contained HTML page showing each architectural zone\n" +
      "as an extruded 3D block: footprint from file count, height from line count,\n" +
      "colour from what the zone mostly does. Import relationships are drawn as\n" +
      "connectors, and clicking a block or a connector opens its detail.\n" +
      "\n" +
      "Uses .sourcevision/ analysis when present. Pass --source=scan to derive\n" +
      "zones directly from the file tree instead, which works on a project that\n" +
      "has never been analyzed.",
    options: [
      { flag: "--output=<path>, -o=<path>", description: "Write somewhere other than .sourcevision/iso-map.html" },
      { flag: "--max-nodes=<N>", description: "Cap drawn zones, largest first (default 40)" },
      { flag: "--no-externals", description: "Omit the shared third-party dependency column" },
      { flag: "--source=<mode>", description: "auto | sourcevision | scan (default auto)" },
      { flag: "--link-base=<url>", description: "Base URL for source links (default: the git remote)" },
      { flag: "--analyzed-at=<t>", description: "Timestamp to stamp (default: the HEAD commit time)" },
    ],
    examples: [
      { command: "ndx iso .", description: "Render the map for the current project" },
      { command: "ndx iso --max-nodes=15 .", description: "Draw only the 15 largest zones" },
      { command: "ndx iso --source=scan .", description: "Skip analysis and scan the file tree" },
    ],
    related: ["analyze", "start"],
  },
  graview: {
    tool: "ndx",
    command: "graview",
    summary: "project the PRD, analysis and runs into Graview and drive the graview CLI",
    usage: "ndx graview <emit|check|describe|serve|mcp|info> [dir] [flags]",
    description:
      "Writes a graview-document declaration (areas, capabilities, constraints,\n" +
      "changes, tasks, releases, zones, components, runs, commits, with every\n" +
      "rex relation as a typed edge) and a {nodes, edges} snapshot of this project\n" +
      "under the layout's graview dir, then spawns the graview CLI on them:\n" +
      "check validates the declaration, describe reads the graph out as text,\n" +
      "serve runs the product face (@n-dx/graview-face, published on its own and\n" +
      "found beside the adapter or installed) on the fresh projection, or with\n" +
      "--no-face the bare store over HTTP and a live WebSocket wire for a Graview\n" +
      "face to connect to; mcp speaks MCP over stdio read-only; info names the\n" +
      "projection dir, the binary, the face and the hub's rex endpoint.\n" +
      "\n" +
      "Every command re-emits first, so the graph is never older than the tree.\n" +
      "The projection is read-only: nothing is written under the rex,\n" +
      "sourcevision or hench directories. No @graview/* dependency: the binary\n" +
      "comes from graview.bin in the project config, $NDX_GRAVIEW_BIN, PATH, a\n" +
      "@n-dx/graview-face checkout's own graview; npx -y graview@<pinned> only\n" +
      "with graview.allowNpx: true or NDX_GRAVIEW_NPX=1.",
    options: [
      { flag: "--no-files", description: "Leave source files out (default: every file, with its zone, the commits that changed it and the capabilities living there)" },
      { flag: "--place=<slug>", description: "describe: one place (a titled lens) instead of the whole graph" },
      { flag: "--port=<n>", description: "serve: the port the product face (or the bare graview store) listens on" },
      { flag: "--no-face", description: "serve: the bare graview store even when a product face is installed" },
      { flag: "--list", description: "mcp: print the derived tools as tools/list JSON and exit" },
      { flag: "--quiet", description: "Print nothing but errors" },
    ],
    examples: [
      { command: "ndx graview emit .", description: "Write document.json and snapshot.json" },
      { command: "ndx graview check .", description: "Validate the declaration with graview check, and hold the emitted snapshot to it" },
      { command: "ndx graview serve .", description: "Run the product face on the fresh projection (http://localhost:5188)" },
      { command: "ndx graview serve --no-face .", description: "Serve the bare store for a Graview face to connect to" },
      { command: "ndx graview mcp . --list", description: "List the read tools an agent would get" },
      { command: "ndx graview info .", description: "The projection dir, the binary, and the hub's rex endpoint a face writes back through" },
    ],
    related: ["iso", "analyze", "status"],
  },
  export: {
    summary: "export static deployable dashboard",
    description: "Generates a self-contained static directory from the current\nSourceVision and Rex data. Deployable to GitHub Pages, Netlify, S3,\nor any static host. All read-only views work; mutation UI is hidden.",
    usage: "ndx export [options] [dir]",
    sections: [
      {
        title: "What is published",
        content:
          "Published:     PRD items (titles, descriptions, acceptance criteria,\n" +
          "               status), SourceVision analysis data (file inventory,\n" +
          "               import graph, zones), and hench run summaries (status,\n" +
          "               token usage, activity counts).\n" +
          "Not published: anything free-text a run recorded — tool-call inputs and\n" +
          "               outputs, event streams, error bodies, test-runner output,\n" +
          "               and the command lines the agent ran. These can contain\n" +
          "               anything the agent read or printed (.env contents, an env\n" +
          "               dump from a failing test, an inline API token).\n" +
          "               A run record is published through an allowlist, so a field\n" +
          "               added to it later is excluded until named there.\n" +
          "               Pass --include-transcripts to publish them deliberately.\n" +
          "\n" +
          "--deploy=github force-pushes the export to origin/n-dx-dashboard. It\n" +
          "prints what will be published and asks first; unattended runs (no TTY)\n" +
          "must pass --yes or the command stops before writing or pushing.",
      },
    ],
    options: [
      { flag: "--out-dir=<path>", description: "Output directory (default: ./ndx-export, gitignored on first run)" },
      { flag: "--base-path=<path>", description: "Base URL path for deployment (default: /)" },
      { flag: "--deploy=github", description: "Push to the n-dx-dashboard branch for GitHub Pages (asks first)" },
      { flag: "--yes", description: "Skip the deploy confirmation (required when stdin is not a TTY)" },
      { flag: "--include-transcripts", description: "Publish the full hench run records — transcripts, events, test and error output" },
    ],
    examples: [
      { command: "ndx export", description: "Export to ./ndx-export" },
      { command: "ndx export --out-dir=dist .", description: "Export to ./dist" },
      { command: "ndx export --base-path=/my-project/ .", description: "Export with subpath" },
      { command: "ndx export --deploy=github .", description: "Export and deploy to GitHub Pages (confirms first)" },
      { command: "ndx export --deploy=github --yes .", description: "Deploy unattended, e.g. from CI" },
    ],
    related: ["start", "status"],
  },
  auth: {
    summary: "verify LLM provider credentials",
    description:
      "Re-runs the provider auth preflight for the active vendor (llm.vendor)\nand reports pass/fail. Use it to confirm credentials after re-authenticating\n(e.g. after 'claude logout && claude login' or updating an API key).\n\nExits 0 when credentials are valid, non-zero on auth failure. On failure\nthe same actionable guidance shown by the runtime error path is printed.\nWorks without an initialized project — the default vendor (claude) is\nchecked when no config exists.",
    usage: "ndx auth [dir]",
    examples: [
      { command: "ndx auth", description: "Verify credentials for the active vendor" },
      { command: "ndx auth ~/projects/app", description: "Verify using another project's vendor config" },
    ],
    related: ["config", "init"],
  },
  which: {
    summary: "show which n-dx is running",
    description:
      "Reports the identity of the CLI executing right now, not just its version.\n" +
      "\n" +
      "The package version is the same string in every checkout and every\n" +
      "install, so it cannot distinguish a globally installed ndx from the\n" +
      "worktree you are standing in. When a terminal, a dashboard tab and a run\n" +
      "record disagree, this is the command that says why.\n" +
      "\n" +
      "Five fields are printed:\n" +
      "\n" +
      "  version   the @n-dx/core version\n" +
      "  cli       absolute path of the cli.js actually running\n" +
      "  install   npm registry install, pnpm global link, or workspace checkout\n" +
      "  git       branch and short SHA, or detached@<sha>, of the install\n" +
      "  project   the resolved project directory\n" +
      "\n" +
      "'install' distinguishes a linked checkout from one invoked directly by\n" +
      "comparing the invoked path against the resolved one — a global shim is a\n" +
      "symlink, so the two differ.\n" +
      "\n" +
      "Always exits 0. A missing git binary, or an install that is not a git\n" +
      "working tree, reports no git identity rather than failing — this command\n" +
      "is for use when something is already confusing, so it never adds a new\n" +
      "way to fail.\n" +
      "\n" +
      "'ndx --version --verbose' prints exactly this report.",
    usage: "ndx which [dir]",
    options: [
      { flag: "--json", description: "Emit the report as a single JSON object" },
    ],
    examples: [
      { command: "ndx which", description: "Identify the ndx on PATH" },
      { command: "node packages/core/cli.js which", description: "Identify a specific checkout" },
      { command: "ndx which --json", description: "Machine-readable identity record" },
      { command: "ndx --version --verbose", description: "Same report via the version flag" },
    ],
    related: ["config", "init"],
  },
  validate: {
    summary: "check PRD integrity",
    description: "Validates the PRD structure: checks DAG integrity, schema conformance,\nparent-child references, and ID uniqueness. Delegates to 'rex validate'.",
    usage: "ndx validate [options] [dir]",
    options: [
      { flag: "--format=json", description: "Machine-readable JSON output" },
    ],
    examples: [
      { command: "ndx validate", description: "Check PRD integrity" },
      { command: "ndx validate --format=json .", description: "JSON output for CI" },
    ],
    related: ["fix", "health", "report"],
  },
  fix: {
    summary: "auto-fix common PRD issues",
    description: "Automatically repairs common PRD problems: missing timestamps,\nbroken parent references, orphaned items. Delegates to 'rex fix'.",
    usage: "ndx fix [options] [dir]",
    options: [
      { flag: "--dry-run", description: "Preview fixes without applying" },
    ],
    examples: [
      { command: "ndx fix", description: "Fix PRD issues" },
      { command: "ndx fix --dry-run .", description: "Preview fixes" },
    ],
    related: ["validate", "health"],
  },
  health: {
    summary: "show PRD health summary",
    description: "Displays a summary of PRD health including validation results,\ncompletion stats, and potential issues. Delegates to 'rex health'.",
    usage: "ndx health [options] [dir]",
    options: [
      { flag: "--format=json", description: "Machine-readable JSON output" },
    ],
    examples: [
      { command: "ndx health", description: "Show health summary" },
      { command: "ndx health --format=json .", description: "JSON output" },
    ],
    related: ["validate", "report"],
  },
  report: {
    summary: "generate JSON health report",
    description: "Generates a comprehensive JSON health report for CI/CD integration\nor dashboard consumption. Delegates to 'rex report'.",
    usage: "ndx report [options] [dir]",
    options: [
      { flag: "--format=json", description: "Machine-readable JSON output" },
    ],
    examples: [
      { command: "ndx report", description: "Generate health report" },
      { command: "ndx report --format=json .", description: "JSON report for CI" },
    ],
    related: ["validate", "health"],
  },
  verify: {
    summary: "run tests for acceptance criteria",
    description: "Runs test suites associated with PRD task acceptance criteria.\nVerifies that completed tasks actually pass their defined tests.\nDelegates to 'rex verify'.",
    usage: "ndx verify [options] [dir]",
    examples: [
      { command: "ndx verify", description: "Run acceptance criteria tests" },
      { command: "ndx verify .", description: "Verify in target directory" },
    ],
    related: ["status", "validate"],
  },
  log: {
    summary: "append an execution-log entry (non-MCP route to append_log)",
    description:
      "Appends a structured entry to .rex/execution-log.jsonl. Use this when the\n" +
      "session has no rex MCP server connected — the ordinary case for a\n" +
      "claude/codex CLI-provider run — since append_log is otherwise only\n" +
      "reachable as an MCP tool. Delegates to 'rex log'.",
    usage: 'ndx log <event> [--item=<id>] [--detail="..."] [dir]',
    options: [
      { flag: "--item=<id>", description: "Related PRD item ID" },
      { flag: "--detail=\"...\"", description: "Event details" },
      { flag: "--format=json", description: "Print the written entry as JSON" },
    ],
    examples: [
      { command: "ndx log task_started --item=abc123", description: "Log an event tied to a task" },
      { command: "ndx log implementation_note --detail=\"Extracted shared writer\"", description: "Log a freeform note" },
    ],
    related: ["status"],
  },
  update: {
    summary: "update a PRD item",
    description: "Updates the status, priority, or title of a PRD item by ID.\nDelegates to 'rex update'.",
    usage: "ndx update <id> [options] [dir]",
    options: [
      { flag: "--status=<status>", description: "New status (pending, in-progress, done, blocked)" },
      { flag: "--priority=<priority>", description: "New priority (low, medium, high, critical)" },
      { flag: "--title=<title>", description: "New title" },
    ],
    examples: [
      { command: "ndx update abc123 --status=done", description: "Mark item as done" },
      { command: "ndx update abc123 --priority=high", description: "Change priority" },
    ],
    related: ["add", "remove", "move"],
  },
  remove: {
    summary: "remove a PRD item",
    description: "Removes an item (and its children) from the PRD.\nDelegates to 'rex remove'.",
    usage: ["ndx remove <id> [dir]", "ndx remove <level> <id> [dir]"],
    examples: [
      { command: "ndx remove abc123", description: "Remove item by ID" },
      { command: "ndx remove epic abc123", description: "Remove epic by ID" },
    ],
    related: ["add", "update", "prune"],
  },
  move: {
    summary: "reparent a PRD item",
    description: "Moves an item to a new parent in the PRD tree.\nDelegates to 'rex move'.",
    usage: "ndx move <id> --parent=<new-parent-id> [dir]",
    options: [
      { flag: "--parent=<id>", description: "New parent ID" },
    ],
    examples: [
      { command: "ndx move abc123 --parent=def456", description: "Move item under new parent" },
    ],
    related: ["reshape", "reorganize"],
  },
  reshape: {
    summary: "LLM-powered PRD restructuring",
    description: "Uses an LLM to analyze and restructure the PRD tree for better\norganization. Can merge duplicates, split oversized items, and\nrebalance the hierarchy. Delegates to 'rex reshape'.",
    usage: "ndx reshape [options] [dir]",
    examples: [
      { command: "ndx reshape", description: "Restructure PRD" },
      { command: "ndx reshape .", description: "Restructure PRD in target directory" },
    ],
    related: ["prune", "move", "reorganize"],
  },
  reorganize: {
    summary: "reorganize PRD structure",
    description: "Reorganizes the PRD structure for better grouping and hierarchy.\nDelegates to 'rex reorganize'.",
    usage: "ndx reorganize [options] [dir]",
    examples: [
      { command: "ndx reorganize", description: "Reorganize PRD" },
      { command: "ndx reorganize .", description: "Reorganize PRD in target directory" },
    ],
    related: ["reshape", "move"],
  },
  prune: {
    summary: "remove completed subtrees",
    description: "Removes completed epics, features, and tasks from the PRD tree.\nArchives pruned items to .rex/archive.json for recovery.\nDelegates to 'rex prune'.",
    usage: "ndx prune [options] [dir]",
    options: [
      { flag: "--dry-run", description: "Preview what would be pruned without applying" },
    ],
    examples: [
      { command: "ndx prune", description: "Prune completed items" },
      { command: "ndx prune --dry-run .", description: "Preview pruning" },
    ],
    related: ["reshape", "status", "remove"],
  },
  next: {
    summary: "print next actionable task",
    description: "Shows the next task that should be worked on, based on priority\nand dependency ordering. Delegates to 'rex next'.",
    usage: "ndx next [options] [dir]",
    options: [
      { flag: "--format=json", description: "Machine-readable JSON output" },
    ],
    examples: [
      { command: "ndx next", description: "Show next task" },
      { command: "ndx next --format=json .", description: "JSON output" },
    ],
    related: ["status", "work", "update"],
  },
  tree: {
    summary: "show the full PRD hierarchy with color-coded status",
    description: "Prints every PRD item as an indented tree, colored by status.\nDeleted items are left out. Delegates to 'rex tree'.",
    usage: "ndx tree [options] [dir]",
    options: [
      { flag: "--format=json", description: "Print the same items as JSON ({ items })" },
    ],
    examples: [
      { command: "ndx tree", description: "Show the PRD tree" },
      { command: "ndx tree --format=json .", description: "Machine-readable hierarchy" },
    ],
    related: ["status", "next", "tree-diff"],
  },
  "tree-diff": {
    summary: "compare two PRD trees",
    description:
      "Diffs two versions of the PRD tree by item id into added, changed,\n" +
      "completed, moved and removed. With no flags it compares this checkout's\n" +
      "working tree against the default branch. Read-only: takes no PRD lock\n" +
      "and writes nothing. Delegates to 'rex tree-diff'.",
    usage: "ndx tree-diff [options] [dir]",
    options: [
      { flag: "--from=<ref>", description: "Baseline commit (default: the default branch)" },
      { flag: "--to=<ref>", description: "Target commit (default: the working tree)" },
      { flag: "--against=<dir>", description: "Compare against another checkout's tree instead of a commit" },
      { flag: "--json", description: "Machine-readable output (same as --format=json)" },
      { flag: "--format=markdown", description: "Pull-request comment as host-neutral Markdown" },
      { flag: "--out=<file>", description: "Write the report to a file instead of stdout" },
    ],
    examples: [
      { command: "ndx tree-diff", description: "What this branch changed, against the default branch" },
      { command: "ndx tree-diff --from=v0.7.0 --to=HEAD", description: "Compare two commits" },
      { command: "ndx tree-diff --against=../main-checkout", description: "Compare this worktree against its anchor" },
    ],
    related: ["tree", "status"],
  },
  claim: {
    summary: "inspect and free cross-worktree task claims",
    description:
      "Lists the task claims worktrees hold, and frees them. A claim is held\n" +
      "deliberately when a run refused to complete its task because the work\n" +
      "was still uncommitted; releasing it says that work has been dealt with.\n" +
      "Delegates to 'rex claim'.",
    usage: [
      "ndx claim list [dir]",
      "ndx claim release <taskId> [dir]",
      "ndx claim release --all [dir]",
    ],
    options: [
      { flag: "--force", description: "Release even while the holding process is alive" },
      { flag: "--format=json", description: "Machine-readable output" },
    ],
    examples: [
      { command: "ndx claim list", description: "Show every live claim in this repository" },
      { command: "ndx claim release abc123", description: "Free one task's claim" },
      { command: "ndx claim release --all", description: "Free every claim this worktree holds" },
    ],
    related: ["next", "work", "status"],
  },
  readiness: {
    summary: "score how ready this repo is to be worked by an agent",
    description:
      "Scores the SDLC profile the last analysis detected across nine weighted\n" +
      "dimensions — testing, CI, CD, rollback, migrations, feature flags,\n" +
      "quality gates, observability and agent safety — and names the gap that\n" +
      "would raise each one. Delegates to 'sourcevision readiness'.\n" +
      "\n" +
      "Heuristic: it detects whether a practice exists and is wired up, not\n" +
      "whether it is good. Requires a prior 'ndx analyze' run.",
    usage: "ndx readiness [--json] [dir]",
    options: [
      { flag: "--json", description: "Print the machine-readable score instead of the scorecard" },
    ],
    examples: [
      { command: "ndx readiness .", description: "Print the scorecard" },
      { command: "ndx readiness --json .", description: "Machine-readable score, evidence and gaps" },
    ],
    related: ["analyze", "status"],
  },
  reset: {
    summary: "remove .sourcevision/ and start fresh",
    description: "Deletes the .sourcevision/ directory so analysis can start from\nscratch. Delegates to 'sourcevision reset'.",
    usage: "ndx reset [dir]",
    examples: [
      { command: "ndx reset", description: "Reset sourcevision data" },
      { command: "ndx reset .", description: "Reset in target directory" },
    ],
    related: ["init", "analyze"],
  },
  show: {
    summary: "show details of a hench run",
    description: "Displays full details of a specific hench agent run, including\ntiming, token usage, and conversation. Delegates to 'hench show'.",
    usage: "ndx show <run-id> [dir]",
    examples: [
      { command: "ndx show abc123", description: "Show run details" },
    ],
    related: ["work", "status"],
  },
  "pair-programming": {
    summary: "run agent then cross-vendor review",
    description:
      "Two-step execution: the primary vendor runs the agent on the freeform description;\n" +
      "the opposing vendor then acts as reviewer by running the project's configured test\n" +
      "command and reporting a pass/fail verdict.\n\n" +
      "Cross-vendor review direction:\n" +
      "  • active vendor = claude  →  codex reviews\n" +
      "  • active vendor = codex   →  claude reviews\n\n" +
      "The reviewer output is printed under a clearly labelled\n" +
      "'Reviewer (claude|codex)' section. If tests fail the overall\n" +
      "command exits non-zero and the full failure output is shown verbatim.\n\n" +
      "Fallback behaviour:\n" +
      "  • If the reviewer vendor's CLI binary is not installed or not on\n" +
      "    PATH, the review step is skipped with a warning — the command\n" +
      "    still exits 0 (primary work succeeded).\n" +
      "  • If no test command is configured in .rex/config.json (the `test`\n" +
      "    field), the review step is skipped with a warning.\n\n" +
      "Configure the test command:\n" +
      "  ndx config hench.test \"pnpm test\"\n\n" +
      "Configure the reviewer CLI path (if not on PATH):\n" +
      "  ndx config llm.claude.cli_path /path/to/claude\n" +
      "  ndx config llm.codex.cli_path  /path/to/codex\n\n" +
      "Alias: bicker",
    usage: [
      'ndx pair-programming "<description>" [options] [dir]',
      'ndx bicker "<description>" [options] [dir]',
    ],
    options: [
      { flag: "--dry-run", description: "Print the brief without calling the agent or running tests" },
      { flag: "--skip-review", description: "Skip the cross-vendor review step" },
      { flag: "--no-context", description: "Skip context injection (CONTEXT.md + PRD status) — useful for debugging or CI" },
      { flag: "--max-turns=<n>", description: "Override max agent turns" },
      { flag: "--model=<model>", description: "Override the configured LLM model" },
      { flag: "--token-budget=<n>", description: "Cap total tokens (0 = unlimited)" },
    ],
    examples: [
      { command: 'ndx pair-programming "fix failing tests"', description: "Run agent and cross-vendor review" },
      { command: 'ndx bicker "fix failing tests"', description: "Same via alias" },
      { command: 'ndx pair-programming "fix failing tests" --skip-review', description: "Skip review step" },
      { command: 'ndx pair-programming "remove unused exports" .', description: "Specify project directory" },
    ],
    related: ["work", "self-heal"],
  },
  bicker: {
    summary: "alias for pair-programming",
    description: "Alias for 'ndx pair-programming'. See 'ndx pair-programming --help' for full details.",
    usage: 'ndx bicker "<description>" [options] [dir]',
    examples: [
      { command: 'ndx bicker "fix failing tests"', description: "Run agent and cross-vendor review" },
      { command: 'ndx bicker "fix failing tests" --skip-review', description: "Skip review step" },
    ],
    related: ["pair-programming", "work"],
  },
  trust: {
    summary: "review or accept what this checkout ships as execution config",
    description:
      "Files n-dx reads to decide what it may execute usually live in the\n" +
      "repository and are tracked by git: the hench guard in .hench/config.json\n" +
      "(command allowlist, blocked paths, git subcommands, permission mode),\n" +
      "the test command in .rex/config.json, and the MCP servers in .mcp.json.\n" +
      "A clone, a fork or a checked-out pull request can therefore widen them.\n\n" +
      "'ndx trust' compares them to the defaults for the project's language and\n" +
      "lists what is wider, plus what else came with the checkout (PRD items,\n" +
      "analysis, run records). 'ndx init' runs the same review at the end.\n\n" +
      "Until you accept, 'ndx work' runs under the default guard (the\n" +
      "repository's allowlists are intersected with it, its blocked paths added,\n" +
      "its guard.env.allow ignored), lowers bypassPermissions to acceptEdits,\n" +
      "ignores the cli_path, claudePath, api_endpoint, local host and apiKeyEnv\n" +
      "the checkout sets (your .n-dx.local.json still applies), and neither\n" +
      "verify_criteria nor 'ndx pair-programming' runs the repository's test\n" +
      "command. The dashboard shows the same warning as a strip.\n\n" +
      "'accept' records the configuration's digest in your ndx home, not in the\n" +
      "repository, so another account on the machine cannot pre-approve it for\n" +
      "you. A later change to those files shows as CHANGED and restricts again\n" +
      "until reviewed. 'revoke' forgets the decision. Delegates to 'hench trust'.",
    usage: "ndx trust [status|accept|revoke] [options] [dir]",
    options: [
      { flag: "--format=json", description: "Print the full evaluation as JSON" },
    ],
    examples: [
      { command: "ndx trust .", description: "Review this checkout" },
      { command: "ndx trust accept .", description: "Accept its execution config" },
      { command: "ndx trust revoke .", description: "Forget the decision" },
    ],
  },
  extensions: {
    summary: "list, add, remove, enable, disable and check n-dx extensions",
    description:
      "An extension is an npm package whose package.json has an ndx.extension\n" +
      "block; it adds 'ndx <name>' commands and, through the hub, a web app.\n" +
      "n-dx finds extensions in the project's dependencies, in your ndx home\n" +
      "(installed by 'add'), in the global install n-dx came from, and in the\n" +
      "paths listed under extensions.paths in <ndx home>/config.json.\n\n" +
      "'add' installs into <ndx home>/extensions with npm, never into a\n" +
      "project, and with install scripts off. A relative path or tarball is\n" +
      "read from the current directory; npm flags are refused, so set the\n" +
      "registry through npm's config. An extension runs only once you\n" +
      "approve it: 'enable' shows the package, version, source, commands and\n" +
      "sidecar, then asks. The approval is tied to that manifest, version,\n" +
      "source and install path; a change to any of them asks again.\n" +
      "'disable' hides an extension but keeps its approval, config and state\n" +
      "folder. 'remove' uninstalls what 'add' installed and forgets the\n" +
      "approval; --purge also deletes <ndx home>/ext/<name>/.\n\n" +
      "States: enabled, disabled, unapproved, incompatible (unsupported\n" +
      "apiVersion, or this n-dx is outside its ndxVersion), invalid (the\n" +
      "manifest breaks the contract) and conflict (two packages claim a name).\n" +
      "'doctor' checks every manifest, version range, declared path and name\n" +
      "clash, prints one line per problem with its fix, and exits 1 if any.\n" +
      "'sidecar' prints how the hub starts an enabled extension's web app at\n" +
      "/x/<name>/ (bin, health path, idle limit, log file); the hub runs it.\n" +
      "See docs/architecture/extensions.md.",
    usage: [
      "ndx extensions [list] [--json] [dir]",
      "ndx extensions add <package | path | tarball>",
      "ndx extensions remove <name> [--purge]",
      "ndx extensions enable <name> [--yes]",
      "ndx extensions disable <name>",
      "ndx extensions info <name> [--json]",
      "ndx extensions doctor [dir]",
      "ndx extensions sidecar <name> [--json]",
    ],
    options: [
      { flag: "--json", description: "list, info, sidecar: print JSON (name, version, source, state, reason)" },
      { flag: "--yes", description: "enable: approve without a prompt (CI, provisioning)" },
      { flag: "--purge", description: "remove: also delete the extension's state folder" },
    ],
    examples: [
      { command: "ndx extensions add @acme/ndx-recon", description: "Install an extension for your user" },
      { command: "ndx extensions enable recon", description: "Review and approve it" },
      { command: "ndx extensions list --json", description: "Every extension with its state and reason" },
      { command: "ndx extensions doctor", description: "One line per problem, with its fix" },
    ],
    related: ["config", "hub"],
  },
  "self-heal": {
    summary: "iterative codebase improvement loop",
    description:
      "Runs N iterations of the full improvement cycle:\n" +
      "  1. sourcevision analyze --deep --full  (deep static analysis)\n" +
      "  2. rex recommend                       (zone-scoped, ≤3 findings/task)\n" +
      "     → pre-execution prompt: lists queued tasks, asks y/N to proceed\n" +
      "  3. rex recommend --accept              (accept into PRD)\n" +
      "  4. hench run --auto --loop --self-heal (execute with code-change focus)\n" +
      "  5. rex recommend --acknowledge-completed (prevent finding regeneration)\n\n" +
      "Capture-only mode (--capture-only): runs only steps 1–3 (analyze,\n" +
      "recommend, persist to PRD) and exits without invoking hench. Use this\n" +
      "to populate the PRD with tagged self-heal tasks for review or manual\n" +
      "prioritization before committing to autonomous execution. No LLM vendor\n" +
      "is required in capture-only mode. The pre-execution prompt is skipped.\n\n" +
      "Tasks are scoped by zone and capped at 3 findings each for actionable\n" +
      "granularity. Self-heal mode instructs the agent to make source code\n" +
      "changes (not documentation) and rejects doc-only completions.\n" +
      "Completed findings are acknowledged to prevent regeneration.\n" +
      "The loop terminates early if no progress is made between iterations.\n\n" +
      "Pre-execution gate: in a TTY, self-heal prints the queued task list\n" +
      "before iteration 1 and waits for y/N confirmation. Declining exits\n" +
      "non-zero before any PRD writes occur. Pass --auto / --yes, or set\n" +
      "`selfHeal.autoConfirm` to true in .n-dx.json, to bypass the prompt\n" +
      "(required for non-TTY / CI invocations).\n\n" +
      "Precedence: --auto / --yes on the command line always wins over the\n" +
      "`selfHeal.autoConfirm` config value. A flag of true bypasses the\n" +
      "prompt even when config is false, and config=true bypasses the\n" +
      "prompt when no flag is passed. The two never conflict — both routes\n" +
      "lead to the same auto-confirm behavior; the flag is just the\n" +
      "per-invocation override.",
    usage: "ndx self-heal [N] [options] [dir]",
    options: [
      { flag: "--capture-only", description: "Analyze + recommend + persist to PRD, then exit — no hench run. Use to preview or audit findings before autonomous execution." },
      { flag: "--include-structural", description: "Include structural findings (excluded by default)" },
      { flag: "--auto", description: "Skip the pre-execution confirmation prompt (overrides selfHeal.autoConfirm)" },
      { flag: "--yes", description: "Skip the pre-execution prompt AND auto-confirm commits inside the hench loop (overrides selfHeal.autoConfirm)" },
    ],
    examples: [
      { command: "ndx self-heal --capture-only .", description: "Capture findings into PRD without executing — inspect before committing to a run" },
      { command: "ndx self-heal 3 .", description: "Run 3 improvement iterations (prompts for confirmation)" },
      { command: "ndx self-heal .", description: "Run 1 iteration (default; prompts for confirmation)" },
      { command: "ndx self-heal 5", description: "Run 5 iterations in current directory" },
      { command: "ndx self-heal 3 --yes .", description: "Unattended: skip prompt and auto-commit each task" },
      { command: "ndx self-heal --auto .", description: "Skip prompt; let inner hench loop ask its own questions" },
      { command: "ndx config selfHeal.autoConfirm true", description: "Persistently bypass the prompt for every self-heal run" },
    ],
    related: ["plan", "work", "refresh"],
  },
};

/**
 * Format help for an orchestration command using consistent styling.
 * Returns null if the command has no help definition.
 *
 * @param {string} command - Command name
 * @returns {string | null}
 */
export function formatOrchestratorCommandHelp(command) {
  const def = ORCHESTRATOR_HELP_DEFS[command];
  if (!def) return null;

  const lines = [];

  // ── Title ──
  lines.push(`${cmd("ndx")} ${cmd(command)} ${dim("—")} ${def.summary}`);
  lines.push("");

  // ── Description ──
  if (def.description) {
    lines.push(bold("DESCRIPTION"));
    for (const line of def.description.split("\n")) {
      lines.push(line ? `  ${line}` : "");
    }
    lines.push("");
  }

  // ── Usage ──
  const usageLines = Array.isArray(def.usage) ? def.usage : [def.usage];
  lines.push(bold("USAGE"));
  for (const u of usageLines) {
    lines.push(`  ${u}`);
  }
  lines.push("");

  // ── Custom sections ──
  if (def.sections) {
    for (const section of def.sections) {
      lines.push(bold(section.title.toUpperCase()));
      for (const line of section.content.split("\n")) {
        lines.push(line ? `  ${line}` : "");
      }
      lines.push("");
    }
  }

  // ── Options ──
  if (def.options && def.options.length > 0) {
    lines.push(bold("OPTIONS"));
    const maxFlagLen = Math.max(...def.options.map((o) => o.flag.length));
    const pad = Math.max(maxFlagLen + 4, 24);
    for (const opt of def.options) {
      const flagText = formatFlag(opt.flag);
      const rawFlagLen = opt.flag.length;
      const spacing = " ".repeat(Math.max(pad - rawFlagLen - 2, 2));
      lines.push(`  ${flagText}${spacing}${opt.description}`);
    }
    lines.push("");
  }

  // ── Examples ──
  if (def.examples && def.examples.length > 0) {
    lines.push(bold("EXAMPLES"));
    const maxCmdLen = Math.max(...def.examples.map((e) => e.command.length));
    const pad = Math.max(maxCmdLen + 4, 36);
    for (const ex of def.examples) {
      const cmdText = cmd(ex.command);
      const rawCmdLen = ex.command.length;
      const spacing = " ".repeat(Math.max(pad - rawCmdLen - 2, 2));
      lines.push(`  ${cmdText}${spacing}${dim(ex.description)}`);
    }
    lines.push("");
  }

  // ── See also ──
  if (def.related && def.related.length > 0) {
    const relatedStr = def.related.map((r) => cmd(`ndx ${r}`)).join(dim(", "));
    lines.push(dim("See also: ") + relatedStr);
  }

  return lines.join("\n");
}

/**
 * Format the main ndx help page with workflow-based grouping, then the enabled
 * extension commands under their own heading when there are any.
 * @param {{extensions?: {name: string, summary: string}[]}} [options]
 * @returns {string}
 */
export function formatMainHelp({ extensions = [] } = {}) {
  const lines = [];

  lines.push(`${bold("n-dx")} ${dim("—")} AI-powered development toolkit`);
  lines.push("");

  /**
   * Render a section with a bold header and aligned command/description rows.
   * @param {string} title
   * @param {[string, string][]} items
   * @param {number} pad
   */
  function section(title, items, pad) {
    lines.push(bold(title));
    for (const [name, desc] of items) {
      const spacing = " ".repeat(Math.max(pad - name.length - 2, 2));
      lines.push(`  ${cmd(name)}${spacing}${desc}`);
    }
    lines.push("");
  }

  const pad = 28;

  section("SETUP", [
    ["init [dir]", "Initialize project"],
    ["migrate-layout [dir]", "Move existing state into .ndx/ (--dry-run, --no-commit)"],
    ["migrate [dir]", "Run every layout and PRD schema migration step still needed (--dry-run)"],
    ["migrate --plan [dir]", "Plan the PRD's v1 → v2 migration for review (--rules-only)"],
    ["migrate --apply [dir]", "Apply the reviewed migration plan (--plan=<path>, --dry-run)"],
    ["which [dir]", "Show which n-dx is running (version, path, install, git)"],
    ["config [key] [value]", "View or edit settings"],
    ["auth [dir]", "Verify LLM provider credentials"],
    ["extensions <sub>", "Manage extensions (list|add|remove|enable|disable|info|doctor)"],
    ["install-sample [dir]", "Install a safe, destroyable sample webapp"],
    ["destroy-sample [dir]", "Remove the sample webapp and its PRD items"],
  ], pad);

  section("ANALYZE", [
    ["analyze [dir]", "Run codebase analysis (--deep, --full, --lite)"],
    ["recommend [dir]", "Show or accept recommendations (--accept, --actionable-only)"],
  ], pad);

  section("PLAN", [
    ["plan [dir]", "Analyze and generate PRD proposals (--guided, --accept)"],
    ['add "<desc>" [dir]', "Add items from descriptions, files, or stdin"],
  ], pad);

  section("EXECUTE", [
    ["work [dir]", "Run next task autonomously (--task=ID, --auto, --loop)"],
    ['pair-programming "<desc>"', "Agent + cross-vendor review (alias: bicker)"],
    ["self-heal [N] [dir]", "Iterative improvement loop (analyze, recommend, execute)"],
  ], pad);

  section("MANAGE", [
    ["status [dir]", "Show PRD status tree (--format=json, --all)"],
    ["next [dir]", "Print next actionable task"],
    ["update <id>", "Update item status, priority, or title"],
    ["remove <id>", "Remove an item from the PRD"],
    ["move <id>", "Reparent an item (--parent=<id>)"],
    ["validate [dir]", "Check PRD integrity"],
    ["fix [dir]", "Auto-fix common PRD issues"],
    ["health [dir]", "Show PRD health summary"],
    ["report [dir]", "Generate JSON health report"],
    ["verify [dir]", "Run tests for acceptance criteria"],
    ["reshape [dir]", "LLM-powered PRD restructuring"],
    ["reorganize [dir]", "Reorganize PRD structure"],
    ["prune [dir]", "Remove completed subtrees"],
    ["show <run-id>", "Show details of a hench run"],
    ["readiness [dir]", "Score SDLC readiness for agent work (--json)"],
    ["reset [dir]", "Remove .sourcevision/ and start fresh"],
  ], pad);

  section("SERVE", [
    ["start [dir]", "Dashboard + MCP through the hub (--here: single-project server)"],
    ["hub [status|stop]", "Inspect or stop the per-user hub"],
    ["dev [dir]", "Start dev server with live reload"],
    ["refresh [dir]", "Refresh dashboard artifacts (--ui-only, --data-only)"],
    ["export [dir]", "Export static deployable dashboard (--deploy=github)"],
    ["iso [dir]", "Render a standalone isometric architecture map"],
    ["graview <sub> [dir]", "Project the PRD, analysis and runs into Graview (emit|check|describe|serve|mcp|info)"],
  ], pad);

  section("TRACK", [
    ["usage [dir]", "Token usage analytics (--group=day|week|month)"],
    ["ci [dir]", "Run analysis pipeline and validate PRD health"],
  ], pad);

  if (extensions.length > 0) {
    section("EXTENSIONS", extensions.map(({ name, summary }) => [name, summary]), pad);
  }

  // ── Options ──
  lines.push(bold("OPTIONS"));
  lines.push(`  ${formatFlag("--quiet, -q")}           Suppress informational output`);
  lines.push(`  ${formatFlag("--verbose")}             Show step-level progress; ndx itself shows a heartbeat while a spawned tool runs`);
  lines.push(`  ${formatFlag("--debug")}               Show verbose output plus stack traces on error`);
  lines.push(`  ${formatFlag("-v, --version")}        Print the installed n-dx version`);
  lines.push("");

  // ── Usage ──
  lines.push(bold("USAGE"));
  lines.push(`  ${cmd("ndx")} ${dim("<command>")} ${dim("[args...]")}`);
  lines.push(`  ${cmd("n-dx")} ${dim("<command>")} ${dim("[args...]")}`);
  lines.push("");

  // ── Footer ──
  lines.push(dim("Run 'ndx <command> --help' for detailed help on any command."));
  lines.push(dim("Run 'ndx help <keyword>' to search all commands by keyword."));
  lines.push(dim("Run 'ndx <tool> <command>' for direct tool access (rex, sourcevision, hench)."));

  return lines.join("\n");
}
