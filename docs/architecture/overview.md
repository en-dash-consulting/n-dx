# Architecture Overview

n-dx is organized as a pnpm monorepo with a strict four-tier dependency hierarchy.

## Dependency Tiers

```
  Orchestration   cli.js, web.js, ci.js        (spawns CLIs, no library imports)
                  config.js                     (spawn-exempt — see below)
       ↓
  Execution       hench                         (agent loops, tool dispatch)
       ↓
  Domain          rex · sourcevision            (independent, never import each other)
       ↓
  Foundation      @n-dx/llm-client              (shared types, API client)
                  @n-dx/lang-kit                (language facts, pack contract)
```

**Rules:**
- Each layer imports only from the layer below
- Domain packages never import each other
- Orchestration scripts spawn CLIs via `execFile` — they never `import` from packages
- Zero circular dependencies

The web package sits alongside orchestration — it imports domain packages through [gateway modules](./gateways) to serve the dashboard and MCP endpoints.

### Spawn-exempt exception

`config.js` directly reads/writes package config files (`.rex/config.json`, `.hench/config.json`, `.sourcevision/manifest.json`, `.n-dx.json`) rather than spawning CLIs. Config operations require cross-package reads, atomic merges, and validation logic that can't be expressed as a single CLI spawn.

## Monorepo Structure

```
packages/
  core/            # CLI orchestrator (published as @n-dx/core)
    cli.js         #   n-dx entry point (orchestration + delegation)
    ci.js          #   CI pipeline (analysis + PRD health validation)
    web.js         #   server orchestration (start/stop/status)
    config.js      #   unified config command (view/edit all package settings)
  sourcevision/    # analysis engine
  rex/             # PRD + task tracker
  hench/           # autonomous agent
  llm-client/      # vendor-neutral LLM foundation
  lang-kit/        # language facts + pack contract (foundation, no deps)
  web/             # dashboard + MCP HTTP server
```

## Cross-Tier Communication

### Spawn vs. Gateway

| Signal | Use spawn | Use gateway |
|--------|-----------|-------------|
| Caller tier | Orchestration (cli.js, ci.js, web.js) | Execution or Domain |
| Data flow | Fire-and-forget or exit-code only | Structured return values |
| Frequency | Per-command (once per CLI invocation) | Per-request (hot path) |
| Error handling | Exit code + stderr | Typed errors, retries, partial results |
| State sharing | None (stateless) | Shared in-memory state |

See [Gateway Modules](./gateways) for the full gateway pattern.

### Extensions

Extensions sit outside the tiers. An extension is a separately installed npm package that core discovers by reading its `package.json`. Core spawns the extension's commands, and the hub spawns and proxies its sidecar at `/x/<name>/`. No package imports extension code, and extensions reach n-dx only by spawning `ndx` or calling the hub and project endpoints. The design is in [Extensions](./extensions), and the author-facing contract is in the [extension guide](../extensions/).

## Shared State via Filesystem

Packages share state through filesystem rather than runtime imports:

| Directory | Owner | Readers |
|-----------|-------|---------|
| `.sourcevision/` | sourcevision | rex, web |
| `.rex/` | rex | hench, web |
| `.hench/` | hench | web |

Single writer per file. Hench and web read `.rex/` files but modify PRD state by invoking rex APIs. See [PACKAGE_GUIDELINES.md](https://github.com/en-dash-consulting/n-dx/blob/main/PACKAGE_GUIDELINES.md) for the full write-access protocol.

## Concurrency

| Command pair | Safe? | Notes |
|-------------|-------|-------|
| `start` + `status` | Yes | Status is read-only |
| `start` + `work` | Yes | Different write targets. A dashboard settings save to n-dx's own config (`.n-dx.json`, `.n-dx.local.json`, `.ndx/config*.json`, `.mcp.json`) while a run holds it is refused with a 409 (save again after the run ends); see [config writes during a run](#config-writes-during-a-run) |
| `start` + `plan` | Warning | Plan writes PRD roots; restart server to flush in-process caches |
| `ci` + `work` | No | Both write analysis and PRD roots |
| `plan` + `work` | No | Both write PRD roots |
| `refresh` + any writer | No | Refresh can rewrite analysis and PRD state |
| `config` + `config` | No | Both merge shared config files |
| `config` + `work` | Yes | A save waits for the run to end, then lands; Ctrl-C cancels it |
| `extensions add\|remove` + another extension writer | No | Both run npm in the shared per-user extensions folder and rewrite `extensions.json`; serialize them across worktrees. |
| `work` + `work` in different worktrees | Yes | Each has its own PRD tree. With `hench.testGate.hostSlot`, their test gates, post-task tests and completion test runs queue for one host-wide slot under `<ndx home>/validation-slot/<host>/`; an agent's own shell commands are not covered |
| `sv pack add\|remove` + another `sv pack add\|remove` | No | Both write the per-user pack directory, shared by every worktree and project on one ndx home; the second fails naming the holder's PID |

**General rule:** Commands that write to PRD roots, analysis output, or hench
config must not run concurrently. On v2 the PRD roots are `product/` and
`changes/` under the resolved rex directory (`.ndx/rex/` or legacy `.rex/`);
on v1 it is `prd_tree/`. A PRD lock is per workspace, so separate worktrees
can each write their own tree. A lock around a save alone cannot repair a
stale snapshot. See [PRD write concurrency](./prd-write-concurrency) and the
[public contract and merge requirements](./public-surface).

### Config writes during a run

A run's config backstop snapshots n-dx's own config (both layouts' config and
local config, `.mcp.json`, `.claude/settings*.json`, `.codex/config.toml`) and
puts it back at every seam where an agent hands control back, failing the run
on a write. It cannot tell who wrote, so n-dx's own writers stay out of its way:

- **During a run.** `ndx work` keeps a hold file,
  `<ndx home>/config-runs/<project key>/config-run-<pid>.json`, for as long
  as a task runs. `ndx config` and `ndx init` wait while a live hold exists
  and write after it goes. `hench config` refuses a key it keeps in the local
  config (`apiKeyEnv`, `claudePath`) and saves nothing. The dashboard refuses
  the save with a 409 naming the
  run (its pid, start time and hold file), writes nothing and keeps nothing to apply
  later; save again after the run ends. Any other write is reverted as before.
  The run touches its hold every 15 seconds; a hold whose process is gone, or
  that has not been touched for two minutes, is ignored and removed, so a
  hard-killed run whose pid the OS reused holds saves up for two minutes at
  most. Every message about a hold names its file, to remove by hand when no
  run is behind it. A writer checks for a hold and writes under a short
  per-project lock (`write.lock` beside the holds), and the run writes its
  hold and snapshots the config under the same lock, so under `ndx work
  --loop` a save that wakes between two tasks lands before the next task's
  snapshot rather than after it. `ndx config credentials --import` can stop
  to ask before it moves a key, so it checks for a hold without the lock.
- **After a run.** The run's end records a fingerprint of each protected path
  in `<ndx home>/config-runs/<project key>/record.json`; a marker in
  `<hench dir>/locks/` notes that one exists, so a deleted record counts as
  a change rather than a first run. The next run refuses to start
  while a path differs and no n-dx command made the change (a process the run
  started can outlive it), naming the paths, never their content.
  `ndx config`, `ndx init`, `hench config`, the dashboard and the pre-run
  gate's stash or discard move the record forward for the paths they write, but only for a path that still matched it
  when they began, so a save never launders someone else's change. After
  reviewing a hand edit, accept it once: `ndx config accept .` (no run),
  `ndx work --accept-config-changes .`, or Accept changes beside the
  dashboard's refused start, which lists the changed files. The dashboard
  refuses the start before spawning (409 `configChanged` with `paths`), and
  its accept (`POST /api/hench/config/accept`, through `ndx config accept`)
  is refused while a run is active.

The record and the holds live under ndx home, not in the project, because
the agent's sandbox can write the project: Codex's `workspace-write` grants
the whole project root, and the Claude CLI's sandbox masks only
`<hench dir>/config.json` there. Neither grants ndx home (a confined process
may write only its `validation-slot/`), so the agent and any process it
leaves behind can neither delete the record, rewrite a fingerprint nor forge
a hold. The dashboard's accept needs the per-user token, which the sandbox
also denies. With the sandbox off, the agent runs as the user and can reach
ndx home and the token too; an agent that runs `ndx config` itself, or
rewrites the record, then acts as the user would, and n-dx cannot tell those
apart.
