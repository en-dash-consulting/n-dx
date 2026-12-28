# n-dx

[![Socket Badge](https://socket.dev/api/badge/npm/package/@n-dx/core)](https://socket.dev/npm/package/@n-dx/core)

AI-powered development toolkit. Analyze a codebase, build a PRD, execute tasks autonomously.

| | | |
|:---:|:---:|:---:|
| [![SourceVision](packages/sourcevision/SourceVision.png)](packages/sourcevision) | [![Rex](packages/rex/Rex.png)](packages/rex) | [![Hench](packages/hench/Hench.png)](packages/hench) |
| **[SourceVision](packages/sourcevision)** | **[Rex](packages/rex)** | **[Hench](packages/hench)** |
| Static analysis & zone detection | PRD management & task tracking | Autonomous agent execution |

## Quick Start / Try the Sample App

Want to explore `n-dx` features in a safe, sandboxed environment? You can generate a sample web application complete with a pre-populated `.rex` PRD tree.

```sh
ndx install-sample .
ndx start .
```

Open the dashboard (default `http://127.0.0.1:3117`) to explore the generated PRD items, view codebase analysis, and use the autonomous agent to fix bugs in the sample app.

When you're done, you can cleanly remove the sample app and its PRD items:
```sh
ndx destroy-sample .
```
*(You can also install and destroy the sample app directly from the Commands view in the dashboard).*

## Requirements

**Node.js ≥ 22** (22 LTS recommended) · **pnpm ≥ 10**

### Platform Support

| Platform | Support | Notes |
|----------|---------|-------|
| macOS | ✅ Supported | One CI job on `macos-15-intel` every run: CLI smoke tests plus the test files a Mac can break (`scripts/lib/macos-tests.mjs`); every suite runs on macOS by hand before a release (`macos-full.yml`) |
| Linux | ✅ Supported | Full CI (build, typecheck, unit tests, root e2e / integration) on `ubuntu-latest` every run |
| Windows — WSL2 | ✅ Supported | Runs as Linux; no separate CI coverage needed |
| Windows — native | ⚠️ Experimental | CLI smoke tests plus the root and per-package suites run in CI on every run, with macOS parity checks; process group management and shell spawning differ from POSIX; `ndx work` agent loop has reduced native test coverage |

CI structure for the cross-OS stage — which checks run in which job, and why — is documented in [`docs/contributing/cli-smoke-parity.md`](docs/contributing/cli-smoke-parity.md).

For a supported Linux environment on Windows, use **WSL2** (recommended) or the Docker infrastructure in [`.local_testing/`](.local_testing/).

## Local Platform Testing

If you're on **native Windows** or want to test against multiple platforms, use the Docker-based local test suite:

### Prerequisites

- **Docker Desktop** ≥ 20 (download from [docker.com](https://www.docker.com/products/docker-desktop))
- **Disk space:** ~2GB for Windows Server Core image; Linux image is smaller
- **Docker daemon must be running** before starting tests

### Quick Test

Run tests in an isolated environment matching native Windows or macOS:

**macOS / Linux (bash):**
```sh
./.local_testing/run-gauntlet.sh
```

**Windows (PowerShell):**
```powershell
.\.local_testing\run-gauntlet.ps1
```

Both scripts:
- Detect your platform automatically
- Build the Docker image (cached after first run)
- Run `pnpm test` inside the container
- Clean up automatically on completion
- Return meaningful exit codes

### Exit Codes

- **0** — All tests passed ✓
- **1** — Tests failed (one or more test case failed)
- **2** — Docker error (build, run, or daemon issue)
- **3** — Configuration error (Docker not found, invalid options)

### Advanced Options

See [`.local_testing/README.md`](.local_testing/) for advanced usage:
- Custom image tags and container names
- Keeping containers for inspection (`--keep-container`)
- Background execution (`--detach`)
- Verbose debugging (`--verbose`)
- CI/CD pipeline integration examples
- Troubleshooting Docker and container issues

## Quick Start

**Prerequisites:** Node.js ≥ 22 (22 LTS recommended).

**Recommended:** install `@n-dx/core` globally with npm.

```sh
npm install -g @n-dx/core
```

Alternatives: `pnpm add -g @n-dx/core` (equivalent), or `yarn global add @n-dx/core`
(best-effort, untested). For one-off use without a global install, run
`npx -p @n-dx/core ndx <command>` — bare `npx @n-dx/core` does not work.
See [Install Path Validation](docs/process/install-path-validation.md) for the tested-behavior rationale.

**Upgrading:** always pass an explicit `@latest` tag — `npm i -g @n-dx/core@latest`
or `pnpm add -g @n-dx/core@latest`. While the project is on 0.x, a bare upgrade
re-resolves inside the caret range recorded at install time (`^0.3.1` means
`>=0.3.1 <0.4.0`), so it cannot cross a minor boundary. Upgrade with the same
package manager you installed with; see
[Troubleshooting](docs/guide/troubleshooting.md) if `ndx --version` does not change.

Then run:

```sh
ndx init .                  # initialize project (.sourcevision/.rex/.hench)
ndx config llm.vendor claude .

ndx analyze .               # run SourceVision codebase analysis
ndx recommend --accept .    # turn findings into PRD tasks
ndx add "Add SSO support" . # add custom feature requests
ndx work --auto .           # execute the next task autonomously
ndx status .                # check progress
```

## Workflow

The core loop: **analyze** your codebase, **build** a PRD from findings and ideas, **execute** tasks with an autonomous agent.

### 1. Analyze

```sh
ndx analyze .
```

Runs SourceVision static analysis: file inventory, import graph, zone detection (Louvain community detection), and React component catalog. Outputs `.sourcevision/CONTEXT.md`, `llms.txt`, zones, and architectural findings.

### 2. Recommend

```sh
ndx recommend .                # show findings and recommendations
ndx recommend --accept .       # add all recommendations to PRD
ndx recommend --acknowledge=1,2 .  # skip specific findings
ndx recommend --actionable-only .  # only anti-patterns, suggestions, move-files
```

Translates SourceVision findings into concrete PRD tasks. The `--actionable-only` flag filters out non-actionable observations (metrics, patterns, relationships) and keeps only findings that describe concrete problems to fix.

### 3. Add Ideas

```sh
ndx add "Add SSO support with Google and Okta" .    # natural language
ndx add --file=ideas.txt .                           # import from file
```

Smart add uses an LLM to decompose descriptions into structured epic/feature/task proposals with duplicate detection against existing PRD items.

### 4. Plan (Full Pipeline)

```sh
ndx plan .                  # analyze + generate PRD proposals (interactive)
ndx plan --accept .         # analyze + auto-accept proposals
ndx plan --file=spec.md .   # import PRD from a document (skips analysis)
```

`plan` combines analysis and proposal generation in one step. For existing codebases scanned for the first time, baseline detection automatically marks implemented functionality as "completed" and only gaps/improvements as "pending."

### 5. Execute

```sh
ndx work --auto .                          # next highest-priority task
ndx work --auto --iterations=4 .           # run 4 tasks sequentially
ndx work --epic="Auth System" --auto .     # scope to an epic
ndx work --task=abc123 .                   # specific task
ndx work --auto --yes .                    # unattended: auto-confirm commit + rollback prompts
```

Hench picks a task, builds a brief with codebase context, runs an LLM tool-use loop to implement it, then records the run. Pass `--yes` to skip the interactive commit-confirmation prompt (the agent's proposed message is committed automatically).

### 6. Self-Heal

```sh
ndx self-heal 3 .           # 3 iterations of analyze → recommend → execute
ndx self-heal 3 --yes .     # unattended: forward --yes to the inner hench loop
```

Iterative improvement loop: re-analyze the codebase, accept new recommendations (filtered to actionable findings), execute tasks, acknowledge completed findings, and repeat. Fuzzy acknowledgment matching prevents fixed findings from regenerating as "new" after code changes alter zone names.

### 7. Monitor

```sh
ndx status .                # PRD tree with completion stats
ndx start .                 # register with the hub; dashboard + MCP at /p/<id>/ on 3117
ndx start status .          # hub, project and URL
ndx start stop .            # unregister this worktree
ndx start --here .          # single-project server that owns the port instead
ndx usage .                 # token usage analytics
```

The hub's chooser at `http://127.0.0.1:3117/hub` lists every registered project — and starts new ones: **New project** asks for a folder name and the directory to put it in, shows the exact absolute path it will create (checked against the filesystem as you type), creates and registers it, then opens its setup page. That page is the same setup wizard an empty folder gets, so the new project picks its assistants, its LLM vendor and whether to create a git repository there, and lands on its dashboard.

## LLM Configuration

**Claude (recommended):**
```sh
ndx config llm.vendor claude .
# CLI login (default): sign in with the vendor CLI
claude login
ndx config llm.claude.cli_path claude .
# API key, only if you want API mode: hidden prompt, stored per user
ndx config credentials.claude
ndx config llm.claude.auth api .
```

A key never goes on the command line. See [API keys and auth modes](docs/guide/configuration.md#api-keys-and-auth-modes).

**Codex:**
```sh
ndx config llm.vendor codex .
ndx config llm.codex.cli_path codex .
```

## Commands

### Primary

| Command | Description |
|---------|-------------|
| `ndx init [dir]` | Initialize all tools (sourcevision + rex + hench) |
| `ndx analyze [dir]` | Run SourceVision codebase analysis (`--deep`, `--full`, `--lite`) |
| `ndx recommend [dir]` | Show/accept SourceVision recommendations (`--accept`, `--actionable-only`) |
| `ndx add "<desc>" [dir]` | Add PRD items from descriptions, files, or stdin |
| `ndx work [dir]` | Run next task (`--task=ID`, `--epic=ID`, `--auto`, `--loop`, `--yes`) |
| `ndx self-heal [N] [dir]` | Iterative improvement loop (analyze + recommend + execute) |
| `ndx start [dir]` | Start server: dashboard + MCP (`--port=N`, `--background`, `stop`, `status`) |

### More

| Command | Description |
|---------|-------------|
| `ndx plan [dir]` | Analyze codebase and generate PRD proposals (`--guided`, `--accept`) |
| `ndx migrate-layout [dir]` | Move an existing project's state into `.ndx/` (`--dry-run`, `--no-commit`) |
| `ndx migrate [dir]` | Run every migration step the project still needs: the layout move into `.ndx/`, the `prd.md` / `prd.json` conversion, then the v1 → v2 plan (to `./migration-plan.json`) and apply. Steps already done are skipped (`--dry-run`, `--no-commit`, `--rules-only`) |
| `ndx migrate --plan [dir]` | Plan the PRD's v1 → v2 migration and write it out for review; writes nothing to the PRD (`--out`, `--rules-only`) |
| `ndx migrate --apply [dir]` | Apply the reviewed plan: write the v2 tree and remove the v1 tree (`--plan=<path>`, default `./migration-plan.json`; `--dry-run` writes nothing) |
| `ndx status [dir]` | Show PRD status (`--format=json`, `--since`, `--until`) |
| `ndx readiness [dir]` | Score SDLC readiness for autonomous agent work — tests, CI, CD, rollback, migrations, quality gates, observability, agent safety (`--json`). Heuristic: detects whether a practice exists, not whether it is good |
| `ndx refresh [dir]` | Refresh dashboard artifacts (`--ui-only`, `--data-only`, `--no-build`) |
| `ndx usage [dir]` | Token usage analytics (`--format=json`, `--group=day\|week\|month`) |
| `ndx dev [dir]` | Start dev server with live reload |
| `ndx ci [dir]` | Run analysis pipeline and validate PRD health |
| `ndx config [key] [value]` | View and edit settings (`--json`, `--help`) |
| `ndx export [dir]` | Export static deployable dashboard (`--out-dir`, `--deploy=github` confirms first — `--yes` for unattended; agent transcripts excluded unless `--include-transcripts`) |
| `ndx prd export\|import` | Carry the PRD between machines as a portable JSON bundle (`--out`, `--in`, `--replace`), scoped to one item with `--item` (its subtree, its `blockedBy` closure, and its ancestors), or write a stakeholder document with `--format=narrative` (`--include-completed`; one-way) — distinct from `ndx export` above |
| `ndx which` | Show which n-dx is running: version, `cli.js` path, install kind (registry, global link, checkout) and git ref |
| `ndx trust [status\|accept\|revoke] [dir]` | Review or accept the execution config a checkout ships (hench guard, test command, `.mcp.json`); `ndx work` runs under the default guard until accepted (`--format=json`) |
| `ndx extensions <list\|add\|remove\|enable\|disable\|info\|doctor>` | Manage extensions: npm packages with an `ndx.extension` block. `add` installs into `~/.ndx/extensions` (never a project), `enable` approves (`--yes` without a prompt), `remove --purge` also deletes the state folder, `list --json` gives each one's state and reason, `doctor` prints one line per problem with its fix |
| `ndx iso [dir]` | Render a standalone isometric architecture map (`--source=auto\|sourcevision\|scan`, `--max-nodes=N`, `--no-externals`) |
| `ndx graview <emit\|check\|describe\|serve\|mcp\|info> [dir]` | Project the PRD, analysis and runs into [Graview](https://graview.dev) and drive the `graview` CLI on the result; `serve` runs the separately published `@n-dx/graview-face` when installed (`--no-face` for the bare store; `--files` adds file nodes; binary from `graview.bin`, `$NDX_GRAVIEW_BIN`, PATH, a face checkout's own `graview`, or, with `graview.allowNpx` in your local config or `NDX_GRAVIEW_NPX=1`, `npx -y graview@<pinned>`) |
| `ndx auth [dir]` | Check and configure LLM provider credentials |
| `ndx web [dir]` | Dashboard server control (lower-level counterpart to `ndx start`) |
| `ndx install-sample [dir]` | Install the sandboxed sample app and its PRD items |
| `ndx destroy-sample [dir]` | Remove the sample app and its PRD items |
| `ndx pair-programming "<desc>" [dir]` | Run two vendors against one task, primary + reviewer |
| `ndx bicker [dir]` | Adversarial cross-vendor review of a change |
| `ndx reset [dir]` | Remove `.sourcevision/` and start fresh |

### PRD management

These are delegated to rex; `ndx <command>` and `rex <command>` are equivalent.

| Command | Description |
|---------|-------------|
| `ndx next [dir]` | Print the next actionable task |
| `ndx claim list\|release [dir]` | Inspect and free cross-worktree task claims: `list` shows every live claim with its worktree, holder, state and expiry; `release <taskId>` frees one (`--force` while its holder is alive); `release --all` frees this worktree's held and dead-holder claims (`--format=json` throughout) |
| `ndx log <event> [dir]` | Append an execution-log entry without the rex MCP server (`--item=ID`, `--detail="..."`) |
| `ndx tree [dir]` | Show the full PRD hierarchy with colour-coded status |
| `ndx tree-diff [dir]` | Compare two PRD trees into added/changed/completed/moved/removed, each with its ancestor chain. Defaults to this checkout against the default branch; `--from=<ref> --to=<ref>` compares commits, `--against=<dir>` compares two checkouts, `--json` for machine output. Read-only — takes no PRD lock |
| `ndx update <id> [dir]` | Update item status, priority, or title |
| `ndx remove <id> [dir]` | Remove an item and its children |
| `ndx move <id> [dir]` | Reparent an item under a new parent |
| `ndx reshape [dir]` | LLM-powered PRD restructuring (merge, split, regroup) |
| `ndx reorganize [dir]` | Detect and fix structural issues |
| `ndx prune [dir]` | Remove completed subtrees (archived to `.rex/archive.json`) |
| `ndx validate [dir]` | Check PRD integrity (DAG, schema) |
| `ndx fix [dir]` | Auto-fix common PRD issues |
| `ndx health [dir]` | PRD structure health score |
| `ndx report [dir]` | Generate a JSON health report |
| `ndx verify [dir]` | Run tests mapped to acceptance criteria |
| `ndx show <run-id> [dir]` | Show full details of a hench run |

Run `ndx <command> --help` for full flags on any command, or `ndx help <keyword>`
to search. `ndx --help` lists everything.

### Direct Tool Access

```sh
ndx rex <command> [args]          # or standalone: rex <command> [args]
ndx hench <command> [args]        # or standalone: hench <command> [args]
ndx sourcevision <command> [args] # or standalone: sv <command> [args]
```

Both `n-dx` and `ndx` work identically. `sv` is an alias for `sourcevision`.

### Desktop app (macOS beta)

`pnpm desktop` launches an Electron window around the hub-served dashboard with a machine-wide run monitor — see [`packages/desktop/README.md`](packages/desktop/README.md).

### Extensions

Separately installed npm packages can add `ndx <name>` commands and a web app that the hub mounts at `/x/<name>/`. n-dx runs them only as separate processes, and only after you approve them.

```sh
ndx extensions add <package>      # install into the n-dx home
ndx extensions enable <name>      # approve it
ndx extensions list               # state and reason for each installed extension
```

To write one, see the [extension authoring guide](docs/extensions/index.md).

## MCP Servers

Rex and SourceVision expose MCP servers for any MCP-compatible assistant (Claude Code, Codex, etc.).

### stdio transport (default)

`ndx init` writes a tracked `.mcp.json` at the project root with cwd-relative commands — no `claude mcp add` needed:

```json
{
  "mcpServers": {
    "rex": { "command": "ndx", "args": ["rex", "mcp", "."] },
    "sourcevision": { "command": "ndx", "args": ["sv", "mcp", "."] }
  }
}
```

`.mcp.json` is committed to the repo, not gitignored: every worktree and teammate clone runs the same servers, resolved against whatever directory Claude Code launches them from. Claude Code shows a one-time approval prompt for a project's servers the first time it opens the checkout — approve once and it's remembered for that project.

If `ndx` isn't on `PATH`, run the CLI through npx instead: `npx -y @n-dx/core rex mcp .` / `npx -y @n-dx/core sv mcp .`. Alternatively, `ndx init --mcp-scope=local` registers via the older `claude mcp add --scope local` path (per-machine, absolute server path) instead of writing `.mcp.json`. The project directory it records is cwd-relative, like `.mcp.json`'s — an absolute one would pin every worktree of the repository to a single checkout, because Claude Code applies a repository's local-scope entry to sessions started in its linked worktrees.

**Worktree sessions.** Claude desktop starts a worktree session's project servers in the main checkout (`.` resolves there) while the session itself runs in `<repo>/.claude/worktrees/<name>`. The stdio rex and sourcevision servers, and `ndx mcp <server>` when it bridges to the hub, therefore resolve their workspace from the client's MCP roots (`roots/list`) and rebind on `roots/list_changed`, so writes land in the session's own `.rex/prd_tree/`. A root outside the repository, or one that can't be served, refuses writes with an error rather than misrouting them. To verify a session's write target, call rex `get_capabilities` and read its `workspace` block: `source` is `roots` when the client's root was used (`startup` means the launch directory), `projectDir` is the tree being written, and `refused` is set while writes are refused.

Codex reads `.codex/config.toml` automatically — no manual registration required.

### HTTP transport — through the hub

The hub runs one dashboard server per registered repository and exposes each project's MCP endpoints under its id:

```sh
ndx start .                     # starts the hub if needed and registers this repository
ndx hub status                  # the hub's pid, port and every registered project
# Claude example, for the project registered as <id>. The hub requires the
# per-user token (see below), so pass it as a header:
claude mcp add --transport http rex http://127.0.0.1:3117/p/<id>/mcp/rex \
  --header "X-Ndx-Token: $(cat ~/.ndx/auth.token)"
claude mcp add --transport http sourcevision http://127.0.0.1:3117/p/<id>/mcp/sourcevision \
  --header "X-Ndx-Token: $(cat ~/.ndx/auth.token)"
```

**Per-user token.** Loopback is shared by every account on a machine, so the hub and the project servers require a token that `ndx start` creates in your ndx home (`~/.ndx/auth.token`, mode 0600). The browser never holds the token: the URL `ndx start` prints carries a single-use sign-in nonce (`?ndx_nonce=…`, valid for 30 minutes), which the page exchanges for a session credential of its own, kept in that tab's `sessionStorage` and scoped to that port. Reloading the tab keeps it; a tab opened from a signed-in one is handed it; anything else shows a sign-in notice — run `ndx start` again for a fresh link. No cookie is set. Scripts and MCP clients send it as `X-Ndx-Token` or `Authorization: Bearer`. A request without it is answered 401. Disable with `ndx start --no-auth`, or with `"web": { "auth": false }` in your git-ignored `.n-dx.local.json` (`ndx config web.auth false` writes it there) or in `<ndx home>/config.json` for every project. The same setting in the shared `.n-dx.json`, or in a `.n-dx.local.json` the repository commits, is ignored with a warning: a checkout cannot turn the token off for whoever clones it. A bare `web serve` without `--token-file` also runs without one. Printed URLs and the registration lines above use `127.0.0.1` rather than `localhost`, because the servers bind only `127.0.0.1` and `localhost` may resolve to `[::1]` first, where another account could be listening.

Sessions (`Mcp-Session-Id`), SSE responses and `DELETE` for session close are handled by the project's own server; the hub only proxies. Two registered projects have independent sessions, and a tool call on `/p/A/mcp/rex` writes to A's tree only. `GET /api/hub/projects` lists the registered ids.

While exactly one project is registered, the root `http://127.0.0.1:3117/mcp/rex` still aliases to it, so a single-project registration keeps working unchanged. With several registered, root MCP calls answer `409` with the list of ids — register the `/p/<id>/` URL instead.

The tracked `.mcp.json` (stdio, above) remains the recommended path: it needs no running server and resolves the project from the directory Claude Code launched in. Use HTTP when you want one long-lived server shared by several assistant sessions.

### Tools

**Rex:** `get_prd_status`, `get_next_task`, `claim_task`, `release_task`, `add_item`, `update_task_status`, `edit_item`, `get_item`, `move_item`, `merge_items`, `get_recommendations`, `verify_criteria`, `reorganize`, `health`, `facets`, `append_log`, `get_capabilities`

**SourceVision:** `get_overview`, `get_next_steps`, `get_zone`, `get_findings`, `get_file_info`, `search_files`, `get_imports`, `get_classifications`, `set_file_archetype`, `get_route_tree`

## Packages

| Package | Description |
|---------|-------------|
| **[@n-dx/sourcevision](packages/sourcevision)** | Static analysis: file inventory, import graph, zone detection (Louvain), React component catalog. Produces `.sourcevision/CONTEXT.md` and `llms.txt`. |
| **[@n-dx/rex](packages/rex)** | PRD management: hierarchical epics/features/tasks/subtasks, LLM-powered analysis and recommendations. Stores state in `.rex/prd_tree/` (slug-based folder tree). |
| **[@n-dx/hench](packages/hench)** | Autonomous agent: picks rex tasks, builds briefs, runs LLM tool-use loops with security guardrails. Records runs in `.hench/runs/`. |
| **[@n-dx/llm-client](packages/llm-client)** | Vendor-neutral LLM foundation: Claude and Codex adapters, provider registry, token usage tracking. |
| **[@n-dx/web](packages/web)** | Dashboard and unified MCP HTTP server: browser-based project dashboard with zone maps and PRD status. |

## Output Files

| Directory | Owner | Contents |
|-----------|-------|----------|
| `.sourcevision/` | sourcevision | `manifest.json`, `inventory.json`, `imports.json`, `zones.json`, `components.json`, `llms.txt`, `CONTEXT.md` |
| `.rex/` | rex | `prd_tree/` (folder tree), `config.json`, `execution-log.jsonl`, `workflow.md`, `acknowledged-findings.json` |
| `.hench/` | hench | `config.json`, `runs/` |

> **Legacy PRD migration.** If upgrading from a previous layout using `.rex/prd.md` (flat Markdown) or `.rex/prd.json`, run `rex migrate-to-folder-tree` to convert to the folder tree format. The command optionally deletes the legacy source file after migration. See the [rex README](packages/rex) for details.

### The PRD, by example

n-dx manages its own PRD with n-dx, so this repository doubles as a reference
for the format. Read these two together — they are the same project at both
ends of the workflow:

| Artifact | What it is |
|----------|-----------|
| [`prd.md`](prd.md) | The hand-written v1 spec that seeded the project. This is what a human writes, and the shape `ndx add --file=` / `ndx plan --file=` expect when importing an existing document. |
| [`.rex/prd_tree/`](.rex/prd_tree) | The live, tool-managed tree — slug-named folders with YAML front-matter, generated child tables, and status the agent reads and updates as it works. |

You interact with the tree through `ndx status` / `ndx tree` / `ndx next` /
`ndx add` / `ndx work`, through the rex MCP tools from an assistant session, or
by editing the Markdown directly — it is a normal git surface, so diffs and
review work as usual. The [PRD storage layout guide](docs/guide/prd-storage.md)
explains the rules the tree follows and when each surface is appropriate.

## .gitignore Setup

After `ndx init`, add the following block to your `.gitignore` before the first commit — ephemeral agent runs, caches, and PID files should not be tracked:

```gitignore
# n-dx runtime artifacts — keep .rex/prd_tree/ .rex/config.json .hench/config.json CLAUDE.md AGENTS.md
.sourcevision/
.hench/runs/
.hench/locks/
.hench-commit-msg.txt
.rex/.backups/
.rex/.cache/
.rex/prd.json.lock
.rex/pending-proposals.json
.rex/acknowledged-findings.json
.rex/execution-log*.jsonl
.rex/n-dx_workflow.md
.n-dx-web.pid
.n-dx-web.port
.run-logs/
.n-dx.local.json
*.local.json
.claude/settings.local.json
```

Remove `.sourcevision/` if you want to commit the analysis baseline so teammates skip a re-analysis pass. See the [.gitignore reference](https://n-dx.dev/guide/gitignore) for the full explanation of each path and a template file at [`packages/core/assistant-assets/ndx.gitignore`](packages/core/assistant-assets/ndx.gitignore).

## Security

n-dx runs an autonomous agent (hench) that reads, writes, and executes commands on your behalf. The security model is designed to keep all operations scoped to the project directory with no ambient access to the rest of your system.

Found a vulnerability? Please report it privately, not in a public issue. [SECURITY.md](SECURITY.md) has the reporting routes, what we treat as in scope, and how fixes are handled and disclosed.

### Filesystem boundary

Every file operation passes through a guard that validates the resolved path stays within the project directory. Directory traversal (`..`), null-byte injection, and symlink escapes are rejected before any I/O occurs. Additionally, `.hench/`, `.rex/`, `.git/`, and `node_modules/` are blocked by default — the agent cannot modify its own configuration or PRD state through file tools.

### Shell execution

Shell commands are restricted to an allowlist of executables: `npm`, `npx`, `node`, `git`, `tsc`, `vitest` by default. Shell metacharacters (`;`, `&`, `|`, `` ` ``, `$`) are rejected outright to prevent command injection. Git subcommands are separately allowlisted — `push`, `reset`, `clean`, `fetch`, and `rebase` are blocked by default. Dangerous patterns (`sudo`, `chmod 777`, `rm` with absolute paths, `eval`) are caught even for allowed executables.

### Network access

The only outbound network connections hench itself makes are to the configured LLM API (Anthropic by default) through `@n-dx/llm-client`. What the commands an agent runs may reach is set by the OS sandbox below.

### OS sandbox

The allowlist decides *which* commands run; it cannot bound what an allowlisted interpreter such as `node` does once it runs. So the processes an agent run starts — hench's own tool children (shell, git, the test runner) on the API loop, the vendor CLI on the CLI loop, and the git hooks of commits hench makes — run inside an operating-system sandbox: Seatbelt (`sandbox-exec`, built in) on macOS, [bubblewrap](https://github.com/containers/bubblewrap) (`bwrap`, install the `bubblewrap` package) on Linux. Windows has no backend yet.

- **Filesystem.** Read-write: the project directory and a private scratch directory (`TMPDIR`). Read-only: the toolchain (system directories, the Node install, the package store). Your home directory is unreachable except for what the policy names (the vendor CLI's own config and credentials). The one read-write path inside the ndx home is the host validation slot, `<ndx home>/validation-slot/`, which holds only pids, tokens, timestamps and project paths, so a confined test gate or agent shell can queue for it; the dashboard token, the credential store and the rest of the ndx home stay denied. Hench's state (`.hench/`, the `.ndx/` container and your `.n-dx.local.json`) is masked or read-only to the agent's commands. On Linux a mask covers what exists when the command starts, so a command can still create a missing `.n-dx.local.json`; hench removes it after the run and fails the run before the test gate, and Seatbelt refuses the creation outright. Tool children may read, but never write, the PRD directory (`.rex/` or `.ndx/rex/`) and hench's config file, so a test suite can check the checkout's own PRD and guard; hench's run records, MCP state and locks stay hidden.
- **Network.** `sandbox.network` sets it for tool children: `loopback` (the default), `none` or `allow`. `loopback` lets a build or test suite bind, accept and connect on localhost and use Unix sockets; other hosts, DNS and the Docker and ssh-agent sockets stay denied. On macOS, Seatbelt limits Unix sockets to the project and scratch directories. On Linux it is a private per-run network namespace (IP and abstract Unix sockets), so a test server is reachable and nothing on your machine's loopback is (`none` is the same namespace there); pathname Unix sockets are limited only by what the sandbox's mounts make writable — the project, scratch and the host validation slot. **On macOS, Seatbelt can name an exact port but not a range or the run's own ephemeral listeners, so `loopback` reaches every local listener** — other worktrees' dev servers, the hub, local databases. That is the accepted trade-off; set `none` to deny loopback on macOS. Two consequences: with dashboard auth off (`ndx start --no-auth` or `web.auth: false`), a confined command on macOS can call the dashboard's write routes, which start detected commands outside the sandbox and accept trust, so keep auth on while agents run; and a proxy or SOCKS tunnel listening on loopback lets a confined command reach other hosts through it. The vendor CLI needs its API: on macOS it gets outbound HTTPS (port 443) and the loopback services it needs, nothing else; **on Linux the vendor CLI's network is unrestricted**, because bubblewrap cannot filter by host or port.
- **Setting it.** `sandbox.mode` is `on` (the default) or `off`. Both settings are read only from places the repository cannot write: the `NDX_SANDBOX` / `NDX_SANDBOX_NETWORK` environment variables, your git-ignored `.n-dx.local.json`, and `<ndx home>/config.json` — never from `.n-dx.json` or `.hench/config.json`, so a clone cannot switch confinement off. Each run prints and records its posture (`sandbox: on (bwrap, tool network loopback)`).
- **When confinement is unavailable** (Windows, Linux without `bwrap` or with user namespaces disabled, or already inside a sandbox), an attended run proceeds with a warning that commands have your full user permissions, and an autonomous run (`ndx work --auto`, `--loop`, `--epic-by-epic`) refuses to start. The refusal names the file the switch lives in (`.n-dx.local.json` in the project, with its full path), says whether that file exists yet, and lists the ways forward: install the backend, run attended, or turn the sandbox off on this machine with `ndx config sandbox.mode off .`, which creates the file when it is missing. In a terminal, `ndx work` asks before the run starts whether to make that change for you; in the dashboard, the refused start shows a **Turn the sandbox off…** button whose dialog names the file and the setting before it writes anything. Neither starts the run, neither writes when git tracks the local file, and `ndx config sandbox.mode on .` turns it back on. `NDX_SANDBOX=off` does the same for one shell.

A way out of the sandbox — reading or writing outside the paths above, reaching state it masks, or network beyond the stated scope — is in scope for a security report; see [SECURITY.md](SECURITY.md#what-is-in-scope).

### Rate limiting

A policy engine enforces per-minute rate limits on commands (60/min) and file writes (30/min). Cumulative budgets for total bytes written and total commands are configurable in `.hench/config.json` under `guard.policy`.

### Repository trust

Several files n-dx reads to decide *what it may execute* live inside the repository and are usually tracked by git: the hench guard in `.hench/config.json` (command allowlist, blocked paths, git subcommands, permission mode), the test command in `.rex/config.json`, and the MCP servers in `.mcp.json`. A clone, a fork, or a checked-out pull request can therefore ship a looser policy than your own `ndx init` would have written, and the PRD it carries is what an autonomous run acts on.

`ndx init` ends with a review of what the checkout brought — the findings, plus the PRD items, analysis and run records that came with it — and asks whether to trust it. `ndx trust .` shows the same review at any time; `ndx trust accept .` records your decision in your ndx home (`~/.ndx/trust/`, mode 0600), never in the repository, so another account on the machine cannot pre-approve a repository for you. The dashboard shows the same warning as a strip at the top of every page until you accept.

Until a repository is trusted, `ndx work` runs under the **default guard** (the repository's allowlists are intersected with it, its blocked paths added to it, and its `guard.env.allow` ignored — the repository's config can only tighten the guard, never widen it), `bypassPermissions` is lowered to `acceptEdits`, the `cli_path`, `claudePath`, `api_endpoint`, `llm.local.host` and `apiKeyEnv` the checkout sets are ignored (your own `.n-dx.local.json` still applies), and neither the `verify_criteria` MCP tool nor `ndx pair-programming` runs the repository's test command. The digest also covers `.claude/settings.json`, `.claude/hooks/`, `.codex/config.toml`, `web.auth`, hench's `autonomous`/`autoCommit`/`skipFullTestGate`, and every `run` block saved on a PRD item. A later change to any of those shows as *changed* and restricts again until reviewed. `ndx trust revoke .` forgets the decision.

A task's saved `run` block can only *tighten* a run: it may lower the permission mode, re-enable a test gate, or cap turns and tokens below the project's values, never the reverse; `bypassPermissions` cannot be saved on an item at all, and the rex MCP tools refuse to save a `run` block from inside an agent run.

Two limits to know. With `provider: cli`, the vendor CLI (Claude Code, Codex) executes tools under its own permission system; hench's guard governs only hench's own tool loop, so the permission-mode clamp and the [OS sandbox](#os-sandbox) are what reach a CLI run. And the command allowlist bounds accidents, not adversaries: `node` and `npx` are in it, so an agent that wants to run arbitrary code can. The OS sandbox is the boundary that holds against that code; with it off or unavailable, the allowlist is all there is. The trust review is what tells you the repository asked for more than the defaults.

### Child-process environment

Commands the agent runs (shell, git, the test runner) receive `process.env` minus variables whose names look like credentials — `*TOKEN*`, `*SECRET*`, `*PASSWORD*`, `*_API_KEY`, `AWS_*`, and so on. Values are never inspected. A project whose tests need one of them lists it under `guard.env.allow` in `.hench/config.json`; `guard.env.deny` strips more. An allow entry the repository ships (`.hench/config.json` or `.n-dx.json`) applies only once you trust the repository; one under `hench.guard.env.allow` in your git-ignored `.n-dx.local.json` always applies. The default blocked paths also cover credential files (`.env`, `.env.*`, `*.pem`, `*.key`, `.npmrc`, `.netrc`, `.n-dx.local.json`, `.aws/`, `.ssh/`).

Every vendor CLI n-dx launches gets the same filter, plus that vendor's own
authentication. Claude retains `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`,
`CLAUDE_CODE_OAUTH_TOKEN`, and `CLAUDE_CONFIG_DIR`, and with
`CLAUDE_CODE_USE_BEDROCK` or `CLAUDE_CODE_USE_VERTEX` on, that mode's AWS or
Google credentials; Codex retains `OPENAI_API_KEY`, `CODEX_API_KEY`,
`CODEX_ACCESS_TOKEN`, and `CODEX_HOME`, and the `env_key` of the model provider
(Azure OpenAI, for example) that your own `$CODEX_HOME/config.toml` or
`~/.codex/config.toml` selects; a repository's `.codex/config.toml` is never
read for it. Configured API keys override exported keys. Google retains its
configured `apiKeyEnv` (default `GEMINI_API_KEY`), and with
`GOOGLE_GENAI_USE_VERTEXAI` on, `GOOGLE_API_KEY`,
`GOOGLE_APPLICATION_CREDENTIALS`, `GOOGLE_CLOUD_PROJECT` and
`GOOGLE_CLOUD_LOCATION`.
Which variable is sent as the key (`llm.google.apiKeyEnv`) and where a key is
sent (`api_endpoint` for any vendor) are honoured from your git-ignored
`.n-dx.local.json` always, and from the shared `.n-dx.json` only after you
trust the repository (`ndx trust accept .`), so a cloned repository cannot
send `GITHUB_TOKEN` to a host it chose.
Home, PATH, proxy and CA plumbing still passes unless explicitly denied.
Other tokens must be explicitly allowed.

The project's `guard.env` policy applies to hench runs (`ndx work`) and the
cross-vendor reviewer. The one-shot completions rex, sourcevision and the
dashboard make (analysis, proposals, Ask) need no project credentials and
always use the default filter; `guard.env.allow` does not reach them.

CLI-started MCP servers inherit this filtered environment, so an exported
`TYPESAFE_API_KEY` never reaches them. Store the key once with
`ndx config credentials.typesafe` instead: Jev reads it from the per-user
credential store (`credentials.json` in the ndx home) in-process, so MCP
servers inside a hench run, the hub and a fresh shell all find it while no
child environment carries it. An exported key still takes precedence over the
stored one. Test-suite credentials such as `GITHUB_TOKEN` still need
`hench.guard.env.allow` in `.n-dx.json` (or `guard.env.allow` in the hench
config); allowed credentials are then accessible to the vendor CLI's tools
too. Each hench run logs stripped names once, never their values.

### No install-time hooks

All packages use only `prepare` scripts (TypeScript compilation). There are no `preinstall`, `postinstall`, or native code compilation steps.

### Obfuscated code policy

`pnpm security:obfuscation` scans repository source and installed `node_modules` packages for obfuscation patterns such as eval-packed payloads, generated `_0x` dispatcher clusters, encoded dynamic loaders, and JSFuck-style encodings. The check runs in CI, release, and local preflight so unreadable payloads cannot be introduced through source changes or dependency updates.

### Configuration

Guard settings are loaded once per agent run and cannot be modified mid-execution. All defaults are restrictive — you can loosen them in `.hench/config.json` under `guard`, but the agent itself cannot write to that file.

See the [hench README](packages/hench#security) for the full configuration reference.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for the full contributor setup guide,
including Node.js / pnpm version requirements, workspace bootstrap, platform-
specific notes (macOS, Linux, Windows/WSL2), and Docker testing infrastructure.

Quick start:

```sh
git clone https://github.com/en-dash-consulting/n-dx.git
cd n-dx
pnpm install && pnpm build
```

### Build & test

```sh
pnpm build          # build all packages
pnpm test           # test all packages
pnpm typecheck      # typecheck all packages
```

### Issue triage

The `/triage` skill in Claude Code prioritizes and reprioritizes GitHub issues against strategic goals. See `.claude/skills/triage/` for the goals matrix and process.

### Resources

See [PACKAGE_GUIDELINES.md](PACKAGE_GUIDELINES.md) for package conventions, gateway patterns, and dependency hierarchy. See [TESTING.md](TESTING.md) for test tier requirements. See [OPEN_SOURCE_SCOPE.md](OPEN_SOURCE_SCOPE.md) for licensing boundaries, included/excluded components, and contribution expectations.

## Community

Please read our [Code of Conduct](CODE_OF_CONDUCT.md) before participating.

## License

[Elastic License 2.0](LICENSE)
