<!-- ndx:begin — do not edit manually; re-run ndx init to update -->
# n-dx

AI-powered development toolkit. Three packages that chain together: analyze a codebase, build a PRD, execute tasks autonomously.

## Packages

- **sourcevision** — Static analysis: file inventory, import graph, zone detection (Louvain community detection), React component catalog. Produces `.sourcevision/CONTEXT.md` and `llms.txt` for AI consumption.
- **rex** — PRD management: the v2 product layer holds areas, capabilities and constraints; the change layer holds changes, tasks and subtasks. Capability criteria describe standing requirements; acceptance criteria describe when work is done. `analyze` proposes changes, `status` shows progress. Intent is Markdown; tool state is committed `state.yaml`.
- **hench** — Autonomous agent: picks next rex task, builds a brief, drives an LLM in a tool-use loop, records runs in `.hench/runs/`.
- **lang-kit and packs** — `@n-dx/lang-kit`: language facts and the pack contract (foundation, no dependencies). `@n-dx/lang-runtime` and the `@n-dx/lang-*` packs: sourcevision loads them at run time. See each package's `AGENTS.md`.
- **graview** — Graview projection: `ndx graview emit|check|describe|serve|mcp` writes a `graview-document` declaration and a `{nodes, edges}` snapshot of the PRD, the analysis and the runs under the layout's graview dir, then spawns the `graview` CLI on them. No `@graview/*` dependency; the binary is a peer tool.
- **graview-face** — The product face on Graview: a Vite + React app, published on its own, that lays n-dx's shell, home and record pages over the emitted document. `ndx graview serve` runs it as the `graview-face` extension.

### Architecture

Four-tier dependency hierarchy (each layer imports only from the layer below):

```
  Orchestration   packages/core/               (spawns CLIs, no library imports)
                  config.js                     (spawn-exempt — see note below)
       ↓
  Execution       hench                         (agent loops, tool dispatch)
       ↓
  Domain          rex · sourcevision            (independent, never import each other)
  Packs           @n-dx/lang-runtime, lang-*    (beside Domain: loaded, never imported)
       ↓
  Foundation      @n-dx/llm-client              (shared types, API client)
                  @n-dx/lang-kit                (language facts, pack contract)
```

Zero circular dependencies. The web package sits alongside orchestration — it imports all domain packages to serve the unified dashboard.

The web package's internal layering (`web-server` → `web-viewer` →
`viewer-message-pipeline` → `src/shared/`) is package-level policy and lives in
`packages/web/AGENTS.md`.

##### Monorepo-wide zone fragility governance

A production zone with **cohesion < 0.5 AND coupling > 0.5** is a dual-fragility
zone and needs active governance. Zone ids and metrics are Louvain output and
move between analyses, so read the live values with `ndx analyze --deep .` then
`ndx zone <id>` (or the `/ndx-zone` skill) rather than trusting a list. Three
rules hold whatever the current zones are:

- **Two-consumer rule.** A new module in a shared directory needs at least two
  distinct consumer zones; a single-consumer utility belongs next to its use site.
- **Cohesion monitoring.** A change that drops a zone's cohesion below its
  current value needs explicit justification.
- **Directory policies outlive zone detection.** A rule tied to a directory
  stays in force whether or not Louvain still emits a zone for it — tests
  enforce it, not the analyser. Correct a stale metric; do not delete a policy
  because its zone stopped appearing.

Per-package zone policy lives in `packages/<pkg>/AGENTS.md`; the threshold and
the web package's internal layering are covered fully in
[docs/architecture/overview.md](docs/architecture/overview.md).

> **Spawn-exempt exception:** `config.js` directly reads/writes package config files (`.rex/config.json`, `.hench/config.json`, `.sourcevision/manifest.json`, `.n-dx.json`) rather than delegating to spawned CLIs. This is intentional — config operations require cross-package reads, atomic merges, and validation logic that cannot be expressed as a single CLI spawn. It is the only orchestration-tier script that breaks the spawn-only rule.

### Gateway modules

Cross-package runtime imports concentrate into one gateway module per upstream
package, so the dependency surface stays explicit and auditable.

| Package | Gateway file | Imports from |
|---------|-------------|--------------|
| hench | `src/prd/rex-gateway.ts` | rex |
| hench | `src/prd/llm-gateway.ts` | @n-dx/llm-client |
| web | `src/server/rex-gateway.ts` | rex |
| web | `src/server/domain-gateway.ts` | sourcevision |
| web | `src/viewer/external.ts` | `src/viewer/messaging/`, `src/shared/`, `src/schema/` |
| web | `src/viewer/api.ts` | `src/viewer/types.ts`, `src/viewer/route-state.ts` |

Export inventories and the ceiling `tests/e2e/architecture-policy.test.js`
holds them to are in
[docs/architecture/gateways.md](docs/architecture/gateways.md) — read it before
adding to a gateway.

Rules:
- **One gateway per source package** — all runtime imports from a given upstream package pass through a single gateway. A consumer may have multiple gateways (e.g. web has separate gateways for rex and sourcevision).
- **Re-export only** — gateways re-export; they contain no logic. Enforced by `domain-isolation.test.js`.
- **Type imports through gateway** — `import type` flows through the gateway
  too, or a type import gets silently promoted to a runtime one in a later
  refactor. Per-package exemptions are documented in that package's `AGENTS.md`.
- **New cross-package imports** require a deliberate edit to the gateway, not a casual import in a leaf file.

Per-package gateways, exemptions and seam registries are in that package's
`AGENTS.md`; the pattern reference is `PACKAGE_GUIDELINES.md`.

**Package-level guidance lives in `packages/<pkg>/AGENTS.md`.** Zone policies, seam registries and any other note that governs one package belong there, because every assistant reads a package's `AGENTS.md`. The `CLAUDE.md` beside it is a one-line `@AGENTS.md` import and holds nothing of its own; `tests/e2e/instruction-alignment.test.js` fails a package that breaks either half of that pair.

### Tier boundary crossing: spawn vs gateway

When a new feature requires crossing a tier boundary, use this decision rule:

The signal table — caller tier, data flow, frequency, error handling, state
sharing — is in [docs/architecture/overview.md](docs/architecture/overview.md).

**Rules of thumb:**
- Orchestration-tier scripts **always spawn** — they must not `import` from packages (exception: `config.js` for cross-package config reads).
- If the consumer is a library (hench, web), use a **gateway module** to keep the import surface explicit and auditable.
- If in doubt, prefer spawn — it provides stronger isolation and can always be replaced with a gateway later if performance requires it.

### Concurrency contract

The four orchestration entry points (`cli.js`, `web.js`, `ci.js`, `config.js`)
share mutable state on disk. `ndx status` and `ndx usage` are read-only and
safe against anything. `ndx start` runs alongside `ndx work`, and tolerates
`ndx plan` — though only a restart flushes its in-process caches. During
`ndx work`, `ndx config` saves to `.n-dx.json`, `.n-dx.local.json` or
`.mcp.json` wait; dashboard saves get a 409. Other writes are
reverted, or refuse the next run if they land after it. Never pair
two writers: `ndx ci` with `ndx work`, `ndx plan` with `ndx work`, `ndx refresh`
with any write command, or two `ndx config` runs. The full table is in
[docs/architecture/overview.md](docs/architecture/overview.md#concurrency).

**General rule:** Commands that write to the PRD backend (`product/` and `changes/` under the resolved rex directory on v2, `prd_tree/` on v1), sourcevision output, or hench config must not run concurrently. Read-only commands (`status`, `usage`) are always safe.

**Lock scope.** V2 writes use `withPrdModelTransaction`; store consumers use
`store.withTransaction`. The PRD lock covers read-modify-write and a refused
writer names its holder. It is per workspace (`rexDir`), so it does not
serialize two worktrees. A lock around a save alone cannot refresh an older
snapshot; keep writers sequential. Reasoning and the export carve-outs:
[docs/architecture/prd-write-concurrency.md](docs/architecture/prd-write-concurrency.md).

**PRD invariant.** On v2 the only writable PRD roots are `product/` and `changes/` under the resolved rex directory (`.ndx/rex/`, or `.rex/` on the legacy directory layout): Markdown intent plus committed `state.yaml`. On v1 the writable backend remains `prd_tree/` until migration. Ordinary PRD mutations never write `prd.md`, branch-scoped `prd_*.md`, or `prd.json`; legacy conversion commands are explicit migration exceptions. Avoid parallel writers.

**Export carve-outs.** `ndx prd export` writes a JSON bundle, and
`--format=narrative` writes prose Markdown; both go to an operator-chosen
path outside `.rex/`, enforced in code, and neither is a PRD backend. The
bundle round-trips through `rex import-bundle`; the narrative is one-way and
lossy by construction — do not add a parser for it. (`ndx export` is a
different command: it publishes the static dashboard.) The export path must be
outside the resolved rex directory, including `.ndx/rex/` on the current layout.

**Public contract.** The [public surface](docs/architecture/public-surface.md)
declares the 0.9.0 soft freeze, 1.0.0 freeze and host-neutral merge requirements:
scoped tests, patch changesets, atomic code/PRD commits and final `N-DX-Item`
trailers. Experimental surfaces stay changeable until promoted.


### Package conventions

| Convention | Pattern | Notes |
|-----------|---------|-------|
| Naming | All packages are `@n-dx/` scoped (`@n-dx/core`, `@n-dx/rex`, `@n-dx/sourcevision`, `@n-dx/hench`, `@n-dx/llm-client`, `@n-dx/lang-*`, `@n-dx/web`) | The unscoped `rex` / `hench` / `sourcevision` / `sv` names are **bin aliases**, not package names — they exist so the CLIs can be invoked directly after install, not for `npx <name>`. Changesets must use the scoped name — an unscoped name fails `changeset status` with "not in the workspace" |
| Subpath exports | `"./dist/*": "./dist/*"` | Intentional escape hatch — not public API, no stability guarantee. See `PACKAGE_GUIDELINES.md` for acceptable/prohibited uses |

## Assistant Instruction Files

`ndx init` generates every assistant's instruction file from one source,
`packages/core/assistant-assets/project-guidance.md`. `AGENTS.md` is the
canonical shared surface: that guidance, filtered, plus the manifest-derived
workflow, skills and MCP sections and `codex-troubleshooting.md`. `CLAUDE.md`
is the same guidance plus `claude-addendum.md`. `.codex/config.toml` carries
the MCP server descriptors.

**Design invariant:** codebase documentation belongs in `project-guidance.md`;
only Claude Code's own behaviour belongs in `claude-addendum.md`, which never
reaches `AGENTS.md`. `tests/e2e/instruction-alignment.test.js` enforces this.

Re-run `ndx init --no-commit .` after editing `packages/core/assistant-assets/`.
`tests/e2e/agents-md-size-budget.test.js` caps root + nested instructions:
Codex truncates past `project_doc_max_bytes`. Put detail in `docs/`.

## n-dx Orchestration Commands

Run `ndx <command> --help` for full usage, or see `README.md` for the command reference and direct-tool-access aliases (`ndx rex`, `ndx hench`, `ndx sv`, or the standalone binaries).

**Gotcha:** `ndx work` autonomous runs (`--auto`/`--loop`/`--epic-by-epic`) default `--permission-mode` to `acceptEdits` so the spawned Claude session won't stall in plan mode — override with `--permission-mode` or `hench.permissionMode`. This default is enforced repo-wide via the hench system prompt for all CLI-provider runs (see the `/no-plan-mode` skill).

**Gotcha:** `ndx iso` renders a standalone isometric architecture map. Its portable `/iso-map` skill script is **generated** from `packages/sourcevision/src/export/` by `scripts/build-iso-skill.mjs` — edit the TypeScript and re-run it; hand-editing `.claude/skills/iso-map/scripts/iso-map.mjs` fails `tests/e2e/iso-skill-drift.test.js`. Injection seams and runtime infrastructure, which no import graph can show, are declared under `sourcevision.isoMap` in `.n-dx.json`; see [`docs/architecture/iso-map-data-flow.md`](docs/architecture/iso-map-data-flow.md).

**Extensions:** `ndx.extension` packages add `ndx <name>` commands and `/x/<name>/` hub apps, spawned and never imported. Contract: [`docs/extensions/`](docs/extensions/index.md).

## Changeset Versioning

- **Default changeset bumps to `patch`** for every affected package unless the user says otherwise.
- **Use the scoped package name** (`@n-dx/rex`, …) in frontmatter. An unscoped name fails `changeset status` and breaks the release.
- **Read `.claude/skills/ndx-release-notes/SKILL.md` before writing one.**

## Key Files

| Path | Purpose |
|------|---------|
| `.ndx/rex/product/`, `.ndx/rex/changes/` | v2 PRD roots; `.rex/product/` and `.rex/changes/` on the legacy directory layout |
| `.rex/prd_tree/` | v1 backend, retained only for projects not yet migrated |
| `.rex/prd.md` | (Legacy) flat Markdown PRD; migration source for `rex migrate-to-folder-tree`. Absent after migration. |
| `.rex/prd.json` | (Legacy) JSON PRD; migration source when neither `prd.md` nor the tree exists. |
| `.rex/execution-log.jsonl` | Append-only structured activity log (rotates to `.rex/execution-log.1.jsonl` at 1 MB) |
| `.n-dx.json` | Project-level config overrides (web.port, llm.vendor, llm.claude.model, llm.codex.model) |
| `OPEN_SOURCE_SCOPE.md` | Licensing boundaries, included/excluded components, and contribution expectations |

The policy suites that enforce the rules above — spawn-only and intra-package
layering (`architecture-policy`), gateway and tier isolation
(`domain-isolation`), MCP transport, integration coverage — live under
`tests/e2e/`. `tests/e2e/cli-dev.test.js` and
`tests/integration/scheduler-startup.test.js` are required on every change:
see [TESTING.md](TESTING.md#required-tests).

Derived files an assistant never edits — the sourcevision caches, the hench
usage cursors, the archive and the dashboard spend ledger — are described in
[docs/architecture/generated-files.md](docs/architecture/generated-files.md).
All of them are machine-local and safe to delete.

> **PRD layout.** V2 changes always have `index.md` folders; other nodes use folders with children and `<slug>.md` leaves. `state.yaml` keeps tool state apart. Never commit the rex directory's dashboard-derived `.cache/prd.json` or use it as a backend. See the [v2 schema](docs/architecture/prd-folder-tree-schema.md).

## Workflow

Follow `.rex/workflow.md` for task execution discipline. Key steps:

1. Run the project's validation command to ensure a clean state.
2. Call `get_next_task` to pick up an actionable task, then `claim_task` so another worktree's agent skips it.
3. Read the task's full context: parent chain, description, acceptance criteria.
4. Find the tests that already cover the code you are changing and extend them. Add a new test file only when none fits. Test a behaviour at one tier (unit, integration or e2e), not at several. Write the failing test first, then make it pass, then refactor.
5. Run validation and tests.
6. Call `update_task_status` to mark the task complete.
7. Call `append_log` with what was done, decisions made, and issues encountered.
8. Commit changes.
9. Exit after one task. One task per execution, no exceptions.

## Available Skills

The following skills are installed in `.agents/skills/`.

- **no-plan-mode** — Prevent plan-mode stalls in autonomous hench agent runs
- **ndx-plan** — Analyze the codebase and propose PRD updates
- **ndx-status** — Show comprehensive project status combining PRD progress and codebase health
- **ndx-capture** `[description]` — Capture a requirement, feature idea, or task from conversation context
- **ndx-zone** `[zone-id]` — Deep-dive into an architectural zone's structure and health
- **ndx-work** `[task-id]` — Pick up a task from the PRD and begin working on it
- **ndx-config** `[key] [value]` — View or change n-dx configuration with guided assistance
- **ndx-reshape** — Restructure the PRD — regroup, reparent, merge overlaps and place changes
- **ndx-feedback** `[description]` — Submit feedback, bug reports, or feature requests for n-dx
- **ndx-graview** — Run the product map and report what is wrong
- **ndx-adversarial-review** `[task-id | name | topic]` — Attack a change or a completion claim, triage what breaks, and capture only what the user approves

## MCP Servers

Two MCP servers provide structured access to project data. They are configured in `.codex/config.toml` (stdio transport).

### rex

**Read tools** (safe to call frequently, no side effects):

- `get_prd_status`
- `get_next_task`
- `get_item`
- `get_capabilities`
- `get_recommendations`
- `get_token_usage`
- `health`
- `facets`
- `get_product`
- `get_capability`

**Write tools** (modify project state, use with care):

- `claim_task`
- `release_task`
- `update_task_status`
- `add_item`
- `edit_item`
- `move_item`
- `merge_items`
- `append_log`
- `verify_criteria`
- `reorganize`
- `place_change`
- `apply_change`

### sourcevision

**Read tools** (safe to call frequently, no side effects):

- `get_overview`
- `get_next_steps`
- `get_zone`
- `get_findings`
- `get_file_info`
- `search_files`
- `get_imports`
- `get_classifications`
- `get_route_tree`
- `get_readiness`
- `get_tests_map`

**Write tools** (modify project state, use with care):

- `set_file_archetype`

## When to Use Each Server

**Rex** — PRD and task management. Use rex tools when you need to:

- Find out what to work on next (`get_next_task`)
- Read task details and acceptance criteria (`get_item`)
- Update task status as you work (`update_task_status`)
- Save how a task should run — a portable model tier plus optional per-vendor model pins, provider, review, permission mode, test gate and budgets (`add_item` / `edit_item` with a `run` block; an object replaces the whole block, `null` removes it)
- Log what you did (`append_log`)
- Check overall project progress (`get_prd_status`)

> **`ndx work` applies a saved `run` block.** Precedence per setting: CLI flag > the task's `run` > `hench.*` > `llm.*` > default, resolved per task after selection — so each task in a `--loop` uses its own saved settings while an explicit flag applies to every task. A value the active vendor cannot honour is skipped with a warning; a malformed block is ignored whole. `ndx work --task=<id> --resolve .` prints every setting with the key that supplied it.

**Sourcevision** — Codebase analysis. Use sourcevision tools when you need to:

- Understand a file's role and dependencies (`get_file_info`, `get_imports`)
- Find files related to a feature or module (`search_files`)
- Understand architectural zones (`get_zone`, `get_overview`)
- Check for known issues before modifying code (`get_findings`)

## Codex Troubleshooting

Two failures are specific to running hench against the `codex` CLI. Both are
survivable — the run continues — so they show up as a wrong number or odd text
rather than an error.

### Malformed Codex output (parse fallback)

A summary that contains raw payload text, with `[Warn] Codex block missing
type` or `[Warn] Unknown Codex block type` on the run. `normalizeCodexResponse`
in `packages/hench/src/agent/lifecycle/cli-loop.ts` treats malformed JSON as
plain text rather than failing. If you wrap `codex exec`, give every block a
`type` and a text field (`text`, `content`, `delta` or `output_text`).

### Missing usage fields / token mismatch

`hench show` reports `0 in / 0 out` against a non-empty response.
`mapCodexUsageToTokenUsage` in `token-usage.ts` reads `input_tokens |
prompt_tokens | input` and the output and total equivalents; when none is
present it records zeros and the diagnostic key `codex_usage_missing`. The zero
is intentional — treat it as a data-quality signal from the wrapper.

Both have verify commands, expected strings and the suites that pin them in
[docs/guide/troubleshooting.md](docs/guide/troubleshooting.md).
<!-- ndx:end -->
