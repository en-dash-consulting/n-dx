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

- **During a run.** `ndx work` keeps a hold file, `<hench dir>/locks/config-run-<pid>.json`,
  for as long as a task runs. `ndx config` waits while a live hold exists and
  saves after it goes. The dashboard refuses the save with a 409 naming the
  run (its pid and start time), writes nothing and keeps nothing to apply
  later; save again after the run ends. Any other write is reverted as before.
- **After a run.** The run's end records a fingerprint of each protected path
  in `<hench dir>/locks/protected-config.json`. The next run refuses to start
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

The hold only decides whether to wait or refuse: forging one delays or
refuses a save, and deleting one lets the save land where the backstop
reverts it. Nothing on disk is read to accept a save, the dashboard needs
the per-user token that the run's sandbox denies the agent, and the sandbox
keeps `<hench dir>` read-only to it. An unsandboxed agent that runs
`ndx config` itself, or reads the token, acts as the user would; n-dx cannot
tell those apart.
