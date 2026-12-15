/**
 * Command-specific help content for the sourcevision CLI.
 *
 * Each command has a dedicated help definition that includes:
 *   - Synopsis / usage pattern
 *   - Relevant flags only
 *   - 2–3 practical examples
 *
 * Uses the shared formatHelp() from @n-dx/llm-client for consistent
 * presentation with semantic color coding across all n-dx packages.
 *
 * @module sourcevision/cli/help
 */

import { formatHelp, formatUsage } from "@n-dx/llm-client";
import type { HelpDefinition } from "@n-dx/llm-client";
import { DEFAULT_SERVE_PORT } from "../constants.js";

/**
 * What each analyze mode sends to a model. `ndx analyze --help`
 * (packages/core/help.js) carries a copy;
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

/** Map of command name → help definition. */
const COMMAND_DEFS: Record<string, HelpDefinition> = {
  init: {
    tool: "sourcevision",
    command: "init",
    summary: "set up .sourcevision/ directory",
    usage: "sourcevision init [dir]",
    description:
      "Creates .sourcevision/ with a manifest.json in the target directory.\n" +
      "If .sourcevision/ already exists, reports it and suggests running analyze.",
    examples: [
      { command: "sourcevision init", description: "Initialize in current directory" },
      { command: "sourcevision init ./my-project", description: "Initialize in a specific directory" },
      { command: "sv init .", description: "Using the 'sv' alias" },
    ],
    related: ["analyze"],
  },
  analyze: {
    tool: "sourcevision",
    command: "analyze",
    summary: "run the analysis pipeline",
    usage: "sourcevision analyze [options] [dir]",
    description:
      "Runs the seven-phase analysis pipeline: inventory, imports,\n" +
      "classifications, zone detection, component cataloging, the call graph\n" +
      "and the tests map. Generates CONTEXT.md, llms.txt, and structured JSON\n" +
      "data files in .sourcevision/.",
    sections: [
      {
        title: "Phases",
        content:
          "1. Inventory        File listing with metadata and roles\n" +
          "2. Imports          Dependency graph and import edges\n" +
          "3. Classifications  File archetypes\n" +
          "4. Zones            Architectural zone detection (Louvain community detection)\n" +
          "5. Components       React component catalog and prop analysis\n" +
          "6. Call graph       Function definitions and call edges (optional)\n" +
          "7. Tests map        Which tests reach which source (optional)",
      },
      {
        title: "Model use",
        content: ANALYZE_MODEL_USE,
      },
    ],
    options: [
      { flag: "--phase=<N>", description: "Run only phase N (1–7)" },
      { flag: "--only=<module>", description: "Run only a named module: inventory, imports, classifications, zones, components, callgraph, tests" },
      { flag: "--fast", description: "Static only: no model or network calls (algorithmic names, no judgment)" },
      { flag: "--narrate", description: "Send every zone's facts to the text model, even when a TypeSafe key selects the judgment cascade" },
      { flag: "--wait", description: "Narrate escalated zones before returning instead of in a background child (cascade mode)" },
      { flag: "--full", description: "Run all 4 enrichment passes in sequence" },
      { flag: "--target-pass=<N>", description: "Run enrichment passes up to pass N (2–4)" },
      { flag: "--deep", description: "Analyze each detected sub-package first, then the root (same model use as the chosen mode)" },
      { flag: "--per-zone", description: "Per-zone enrichment (smaller context, parallelizable)" },
      { flag: "--include-minified", description: "Map minified bundles (*.min.js, long-line files) in callgraph.json too" },
      { flag: "--third-party=<glob>", description: "Treat files matching <glob> as copied-in third-party code (repeatable; !<glob> denies)" },
      { flag: "--third-party-file=<path>", description: "Read third-party globs from a file (one per line, or a JSON array)" },
      { flag: "--include-third-party", description: "Map third-party and mirror-copy files in callgraph.json too" },
      { flag: "--exclude-dir=<dir>", description: "Never enter <dir> (relative to the project root, no '..'), e.g. one it cannot read (repeatable)" },
      { flag: "--quiet, -q", description: "Suppress informational output" },
    ],
    examples: [
      { command: "sourcevision analyze", description: "Full analysis of current directory" },
      { command: "sourcevision analyze --fast .", description: "Static analysis only: no model or network calls" },
      { command: "sourcevision analyze --phase=1", description: "Run only the inventory phase" },
      { command: "sv analyze --only=zones .", description: "Re-run zone detection only" },
    ],
    related: ["validate", "serve"],
  },
  narrate: {
    tool: "sourcevision",
    command: "narrate",
    usage: "sourcevision narrate [dir]",
    summary: "Narrate the zones a cascade analysis left pending",
    description:
      "With a TypeSafe key (`ndx config credentials.typesafe`, or an exported\n" +
      "TYPESAFE_API_KEY), `analyze` returns as soon as its judged results\n" +
      "are on disk and narrates the escalated zones in a detached child running\n" +
      "this command. Run it by hand to retry a failed or interrupted narration;\n" +
      "the pending zone ids are read from manifest.narration.",
    options: [],
    examples: [
      { command: "sourcevision narrate .", description: "Narrate the zones listed in manifest.narration" },
    ],
    related: ["analyze"],
  },
  serve: {
    tool: "sourcevision",
    command: "serve",
    summary: "start a local viewer server",
    usage: "sourcevision serve [options] [dir]",
    description:
      "Starts an HTTP server to browse the analysis results interactively.\n" +
      "Requires .sourcevision/ to exist (run 'sourcevision init' and\n" +
      "'sourcevision analyze' first).",
    options: [
      { flag: "--port=<N>", description: `Server port (default: ${DEFAULT_SERVE_PORT})` },
    ],
    examples: [
      { command: "sourcevision serve", description: "Start viewer on default port" },
      { command: "sourcevision serve --port=8080", description: "Start viewer on custom port" },
      { command: "sv serve .", description: "Using the 'sv' alias" },
    ],
    related: ["analyze"],
  },
  validate: {
    tool: "sourcevision",
    command: "validate",
    summary: "validate analysis output files",
    usage: "sourcevision validate [dir]",
    description:
      "Checks that .sourcevision/ contains valid manifest.json and data files.\n" +
      "Useful for CI pipelines to ensure analysis output is consistent.",
    examples: [
      { command: "sourcevision validate", description: "Validate current directory" },
      { command: "sourcevision validate ./project", description: "Validate a specific project" },
      { command: "sv validate .", description: "Using the 'sv' alias" },
    ],
    related: ["analyze"],
  },
  readiness: {
    tool: "sourcevision",
    command: "readiness",
    summary: "score how ready this repo is to be worked by an agent",
    usage: "sourcevision readiness [--json] [dir]",
    description:
      "Scores the SDLC profile a prior analysis detected — tests, CI, CD,\n" +
      "rollback, migrations, feature flags, quality gates, observability and\n" +
      "agent safety — into a weighted 0-100 readiness score with the evidence\n" +
      "behind each dimension and the gap that would raise it.\n" +
      "\n" +
      "Heuristic: it detects whether a practice exists and is wired up, not\n" +
      "whether it is good. Requires a prior 'analyze' run.",
    sections: [
      {
        title: "Artifacts",
        content:
          "sdlc-profile.json  What was detected, each claim tied to the file proving it\n" +
          "readiness.json     The score analyze computed from that profile",
      },
    ],
    options: [
      { flag: "--json", description: "Print the machine-readable score instead of the scorecard" },
    ],
    examples: [
      { command: "sourcevision readiness .", description: "Print the scorecard" },
      { command: "sourcevision readiness --json .", description: "Machine-readable score, evidence and gaps" },
      { command: "sv readiness .", description: "Using the 'sv' alias" },
    ],
    related: ["analyze", "validate"],
  },
  "needs-work": {
    tool: "sourcevision",
    command: "needs-work",
    summary: "list which analysis items need work and the zones they mark",
    usage: "sourcevision needs-work [--json] [dir]",
    description:
      "Applies sourcevision's needs-work rule to the last analysis: the\n" +
      "recommended next steps, then the problems, suggestions, architecture\n" +
      "findings and files to move no step covers, and the zones they mark\n" +
      "with a \"!\" (zones whose cohesion or coupling flags them, and zones an\n" +
      "item at warning or above touches). The dashboard's Recommended fixes\n" +
      "and the Graview projection read the same rule.\n" +
      "\n" +
      "Recomputed from zones.json on each call. Requires a prior 'analyze' run.",
    options: [
      { flag: "--json", description: "Print the machine-readable needs-work set instead of the summary" },
    ],
    examples: [
      { command: "sourcevision needs-work .", description: "List the items and the marked zones" },
      { command: "sourcevision needs-work --json .", description: "The set the dashboard serves at /api/sv/needs-work" },
    ],
    related: ["analyze", "readiness"],
  },
  reset: {
    tool: "sourcevision",
    command: "reset",
    summary: "remove .sourcevision/ and start fresh",
    usage: "sourcevision reset [dir]",
    description:
      "Deletes the entire .sourcevision/ directory. Use this when you want\n" +
      "a clean re-analysis or when troubleshooting stale data.",
    examples: [
      { command: "sourcevision reset", description: "Reset current directory" },
      { command: "sourcevision reset ./project", description: "Reset a specific project" },
      { command: "sv reset .", description: "Using the 'sv' alias" },
    ],
    related: ["init"],
  },
  "export-pdf": {
    tool: "sourcevision",
    command: "export-pdf",
    summary: "export analysis as PDF report",
    usage: "sourcevision export-pdf [options] [dir]",
    description:
      "Generates a PDF report from the analysis data. Requires .sourcevision/\n" +
      "to exist with completed analysis.",
    options: [
      { flag: "--output=<path>", description: "Output file path (default: .sourcevision/report.pdf)" },
    ],
    examples: [
      { command: "sourcevision export-pdf", description: "Export to default location" },
      { command: "sourcevision export-pdf --output=report.pdf", description: "Custom output path" },
      { command: "sv export-pdf .", description: "Using the 'sv' alias" },
    ],
    related: ["analyze"],
  },
  "pr-markdown": {
    tool: "sourcevision",
    command: "pr-markdown",
    summary: "regenerate pull-request markdown on demand",
    usage: "sourcevision pr-markdown [dir]",
    description:
      "Generates PR-ready markdown from git diff metadata and writes it to\n" +
      "pr-markdown.md in the target directory's analysis folder.",
    sections: [
      {
        title: "Output",
        // Named relative to the analysis directory rather than spelled out:
        // help text is a static table with no project root to resolve, and
        // the folder is `.ndx/sourcevision` on the new layout.
        content: "pr-markdown.md, in the project's analysis directory",
      },
    ],
    examples: [
      { command: "sourcevision pr-markdown", description: "Regenerate markdown in current directory" },
      { command: "sourcevision pr-markdown ./project", description: "Regenerate markdown for a specific project" },
      { command: "sv pr-markdown .", description: "Using the 'sv' alias" },
    ],
    related: ["serve", "git-credential-helper"],
  },
  "git-credential-helper": {
    tool: "sourcevision",
    command: "git-credential-helper",
    summary: "run interactive GitHub credential setup",
    usage: "sourcevision git-credential-helper",
    description:
      "Checks GitHub CLI auth state (`gh auth status`). If unauthenticated,\n" +
      "hands off to `gh auth login`. If `gh` is unavailable, shows platform\n" +
      "credential-manager guidance for git remote operations.",
    examples: [
      { command: "sourcevision git-credential-helper", description: "Start interactive GitHub auth setup" },
    ],
    related: ["pr-markdown"],
  },
  mcp: {
    tool: "sourcevision",
    command: "mcp",
    summary: "start MCP server for AI tool integration",
    usage: "sourcevision mcp [dir]",
    description:
      "Starts a Model Context Protocol (MCP) server over stdio for integration\n" +
      "with AI coding assistants. Exposes tools for querying the codebase:\n" +
      "inventory, imports, zones, components, and full context.",
    examples: [
      { command: "sourcevision mcp", description: "Start MCP server in current directory" },
      { command: "sourcevision mcp /path/to/proj", description: "Start MCP server for a specific project" },
      { command: "sv mcp .", description: "Using the 'sv' alias" },
    ],
    related: [],
  },
  iso: {
    tool: "sourcevision",
    command: "iso",
    summary: "render a standalone isometric architecture map",
    usage: "sourcevision iso [options] [dir]",
    description:
      "Renders .sourcevision/iso-map.html: a single self-contained page showing\n" +
      "each architectural zone as an extruded 3D block. Footprint scales with file\n" +
      "count, height with line count, and colour with the zone's dominant archetype.\n" +
      "Import relationships are drawn as connectors; clicking a block opens its\n" +
      "files, findings and cross-zone edges.\n" +
      "\n" +
      "Requires a prior 'analyze' run. Never runs as part of analyze.",
    options: [
      { flag: "--output=<path>, -o=<path>", description: "Write the map somewhere other than .sourcevision/iso-map.html" },
      { flag: "--max-nodes=<N>", description: "Cap drawn zones, largest first (default 40)" },
      { flag: "--no-externals", description: "Omit the shared third-party dependency column" },
      { flag: "--quiet, -q", description: "Suppress informational output" },
    ],
    examples: [
      { command: "sourcevision iso .", description: "Render the map for the current project" },
      { command: "sv iso --max-nodes=20 .", description: "Draw only the 20 largest zones" },
      { command: "sv iso -o=docs/architecture.html .", description: "Write to a custom path" },
    ],
    related: ["analyze", "export-pdf"],
  },
  workspace: {
    tool: "sourcevision",
    command: "workspace",
    summary: "aggregate multiple analyzed repos into a unified view",
    usage: "sourcevision workspace [--add <dir>]... [--remove <dir>]... [--status] [--root=<dir> | <root>]\n" +
      "       sourcevision workspace --discover <dir> [--jobs=<n>] [--timeout=<s>] [--json]",
    description:
      "Aggregates pre-analyzed repositories into a unified .sourcevision/ output.\n" +
      "Each member repo must already have .sourcevision/ from a prior analysis run.\n" +
      "Members are configured in .n-dx.json or auto-detected from nested\n" +
      ".sourcevision/ directories.\n" +
      "\n" +
      "The root is the workspace whose config is read and written. Flag values\n" +
      "(--add <dir>, --add=<dir>) are consumed first; the root is --root=<dir> or\n" +
      "the one argument left over, and defaults to the current directory. Two\n" +
      "leftover arguments, or --root naming a different directory from the\n" +
      "leftover argument, are an error and nothing is written.\n" +
      "\n" +
      "--discover <dir> finds the repositories under <dir> (a .git or .svn\n" +
      "directory; never inside a found repository, never through a symlink),\n" +
      "runs 'analyze --fast' (no model or network call) on each without an\n" +
      "analysis of its current HEAD, registers them as members of <dir> and\n" +
      "aggregates. Repositories that fail, time out or have no supported files\n" +
      "are listed with the reason and left out.",
    options: [
      { flag: "--add <dir>", description: "Add a directory as a workspace member (persists to .n-dx.json); repeatable" },
      { flag: "--remove <dir>", description: "Remove a workspace member; repeatable" },
      { flag: "--root=<dir>", description: "The workspace root (default: the leftover argument, else .)" },
      { flag: "--status", description: "List members with analysis freshness, zone counts, file counts" },
      { flag: "--discover <dir>", description: "Find, statically analyse and aggregate the repositories under <dir>" },
      { flag: "--jobs=<n>", description: "With --discover: analyses run at once (default 2)" },
      { flag: "--timeout=<s>", description: "With --discover: seconds before one repository's analysis is stopped (default 600)" },
      { flag: "--json", description: "With --discover: print the found and skipped repositories as JSON" },
      { flag: "--quiet, -q", description: "Suppress informational output" },
    ],
    examples: [
      { command: "sourcevision workspace --add packages/api --add packages/web .", description: "Add workspace members" },
      { command: "sourcevision workspace --status --root=../ws", description: "Name the root explicitly" },
      { command: "sourcevision workspace .", description: "Run workspace aggregation" },
      { command: "sourcevision workspace --status .", description: "Check member status" },
      { command: "sourcevision workspace --discover ~/clones --jobs=4", description: "Analyse and aggregate a folder of clones" },
      { command: "sv workspace .", description: "Using the 'sv' alias" },
    ],
    related: ["analyze", "validate"],
  },
  pack: {
    tool: "sourcevision",
    command: "pack",
    summary: "install, bundle, list and remove language packs",
    usage: "sourcevision pack <add [<lang>] [--from <bundle> [--sha256 <hex>]] | bundle <lang> | list | remove <lang>> [options]",
    description:
      "Manages opt-in language packs (java, go, sql, terraform) in the per-user\n" +
      "pack directory, <ndx home>/packs/<sourcevision version>/, where analysis\n" +
      "looks for a pack before module resolution.\n" +
      "\n" +
      "  add <lang>      npm install --ignore-scripts --no-audit --no-fund\n" +
      "                  --prefix <pack dir> @n-dx/lang-<lang>@<version>, then\n" +
      "                  loads the pack; a pack of another version or one that\n" +
      "                  will not load is an error\n" +
      "  add             Installs each pack the project lists in sourcevision.packs\n" +
      "                  (project config) that is not already found\n" +
      "  list            Each pack: installed, resolved (e.g. the default Go pack),\n" +
      "                  missing or refused, with its version; listed packs marked\n" +
      "  remove <lang>   npm uninstall --ignore-scripts --prefix <pack dir>\n" +
      "                  @n-dx/lang-<lang>; a pack found only by module\n" +
      "                  resolution is left alone\n" +
      "\n" +
      "Offline: on a connected machine with the same sourcevision version,\n" +
      "  bundle <lang>   installs the pack into a temporary prefix and writes one\n" +
      "                  .tgz with the pack, its dependencies and a manifest\n" +
      "                  (grammars are WebAssembly: one bundle serves every platform),\n" +
      "                  prints its SHA-256 and writes it to <bundle>.sha256;\n" +
      "then on the offline machine,\n" +
      "  add <lang> --from <bundle> --sha256 <hex>\n" +
      "                  checks the hash before reading the bundle, then installs\n" +
      "                  the pack and its dependencies with no npm call; a hash\n" +
      "                  mismatch, a bundle of another pack or version, or a\n" +
      "                  corrupt one, is refused. Without --sha256 it checks\n" +
      "                  <bundle>.sha256 if present, else says it did not verify\n" +
      "\n" +
      "A bundle is trusted like any npm tarball: validating it runs its entry\n" +
      "module before anything is installed, so only add bundles from a trusted\n" +
      "source. Take the hash from whoever made the bundle, not from beside it.\n" +
      "\n" +
      "add and remove hold <pack dir>.lock while they run: a second one fails\n" +
      "naming the holder's PID. Run one pack writer at a time.",
    options: [
      { flag: "--from <bundle>", description: "Install from a bundle made by pack bundle, with no network (add)" },
      { flag: "--sha256 <hex>", description: "Refuse the bundle unless its SHA-256 is this, before reading it (add --from)" },
      { flag: "--out <file>", description: "Where to write the bundle; default n-dx-lang-<lang>-<version>.tgz (bundle)" },
      { flag: "--dry-run", description: "Print what would run without running it (add, remove)" },
      { flag: "--json", description: "Machine-readable output (list)" },
    ],
    examples: [
      { command: "ndx sv pack add java", description: "Install the Java pack" },
      { command: "sv pack add", description: "Install the packs the project lists in sourcevision.packs" },
      { command: "sv pack bundle java --out java.tgz", description: "Make an offline bundle of the Java pack" },
      { command: "sv pack add java --from java.tgz --sha256 <hex>", description: "Verify and install that bundle with no network" },
      { command: "sv pack add java --dry-run", description: "Show the npm command it would run" },
      { command: "sv pack list --json", description: "Every pack's state as JSON" },
      { command: "sv pack remove java", description: "Remove the Java pack from the pack directory" },
    ],
    related: ["analyze"],
  },
};

/** Related commands for each sourcevision command (shown as "See also"). */
const RELATED_COMMANDS: Record<string, string[]> = {
  init: ["analyze"],
  analyze: ["validate", "serve"],
  serve: ["analyze"],
  validate: ["analyze"],
  readiness: ["analyze", "validate"],
  "needs-work": ["analyze", "readiness"],
  reset: ["init"],
  "export-pdf": ["analyze"],
  iso: ["analyze", "export-pdf"],
  "pr-markdown": ["serve", "git-credential-helper"],
  "git-credential-helper": ["pr-markdown"],
  mcp: [],
  workspace: ["analyze", "validate"],
};

/**
 * Get the help text for a command without printing it.
 * Returns null if the command has no dedicated help.
 */
export function getCommandHelp(command: string): string | null {
  const def = COMMAND_DEFS[command];
  if (!def) return null;

  const related = def.related && def.related.length > 0
    ? def.related
    : RELATED_COMMANDS[command];

  const fullDef: HelpDefinition = {
    ...def,
    related: related && related.length > 0 ? related : undefined,
  };

  return formatHelp(fullDef);
}

/**
 * Print top-level usage (all commands) to stdout.
 */
export function usage(): void {
  console.log(formatUsage({
    title: "sourcevision — codebase analysis tool",
    usage: "sourcevision <command> [options] [dir]",
    sections: [
      {
        title: "Commands",
        items: [
          { name: "sourcevision init [dir]", description: "Set up .sourcevision/ in the current project" },
          { name: "sourcevision analyze [dir]", description: "Run analysis pipeline (default: .)" },
          { name: "sourcevision narrate [dir]", description: "Narrate zones a cascade analysis left pending" },
          { name: "sourcevision serve [dir]", description: "Start local viewer (default: .)" },
          { name: "sourcevision validate [dir]", description: "Validate .sourcevision/ output files" },
          { name: "sourcevision readiness [dir]", description: "Score SDLC readiness for autonomous agent work" },
          { name: "sourcevision needs-work [dir]", description: "List which analysis items need work and the zones they mark" },
          { name: "sourcevision export-pdf [dir]", description: "Export analysis as a PDF report" },
          { name: "sourcevision iso [dir]", description: "Render a standalone isometric architecture map" },
          { name: "sourcevision pr-markdown [dir]", description: "Regenerate PR markdown at .sourcevision/pr-markdown.md" },
          { name: "sourcevision git-credential-helper", description: "Run interactive GitHub credential setup helper" },
          { name: "sourcevision reset [dir]", description: "Remove .sourcevision/ and start fresh" },
          { name: "sourcevision workspace [dir]", description: "Aggregate multiple analyzed repos into a unified view" },
          { name: "sourcevision mcp [dir]", description: "Start MCP server for AI tool integration" },
          { name: "sourcevision pack <add|bundle|list|remove>", description: "Install, bundle, list and remove language packs" },
        ],
      },
    ],
    options: [
      { flag: "--help, -h", description: "Show this help" },
      { flag: "--quiet, -q", description: "Suppress informational output (for scripting)" },
      { flag: "--verbose", description: "Show step-level progress during long operations (analyze)" },
      { flag: "--debug", description: "Show verbose output plus stack traces on error" },
    ],
    footer: [
      "Run 'sourcevision <command> --help' for detailed help on any command.",
      "Alias: 'sv' works in place of 'sourcevision'.",
    ],
  }));
}

/**
 * Show command-specific help. Returns true if help was shown, false if
 * the command has no dedicated help.
 */
export function showCommandHelp(command: string): boolean {
  const text = getCommandHelp(command);
  if (!text) return false;
  console.log(text);
  return true;
}
