---
id: "fcdcd05f-a6cb-40a8-96d4-e3a828b5c1c4"
type: "task"
title: "Give every test worker its own Claude config directory"
slug: "give-every-test-worker-its-own-claude"
summary: "Stops n-dx's own tests from reading the Claude settings file of whoever runs them, so the suite gives the same verdict on every machine and cannot touch a developer's real Claude configuration."
description: "`tests/hermetic-harness.mjs` `clearSessionEnv()` deletes `CLAUDE_CONFIG_DIR` from each test worker. The worker keeps the real HOME, since only harness-built children get the temp home. So code under test running in the worker resolves Claude Code's config through `homedir()` and reads the developer's or runner's real files:\n- `packages/core/claude-integration.js`: `CLAUDE_CONFIG_DIR || homedir()` + `.claude.json`\n- `packages/hench/src/process/claude-mcp-registration.ts`: the same resolution\n- `packages/hench/src/store/session-usage.ts`: `CLAUDE_CONFIG_DIR ?? ~/.claude`\n- `packages/hench/src/guard/sandbox.ts`: the same resolution\n\nThe MCP isolation lane found 13 hench test files that read the real `~/.claude.json` this way. Harness-built children already get a throwaway dir from `claudeConfigDir()`.\n\nThe change: `installWorkerEnv()` sets `process.env.CLAUDE_CONFIG_DIR` to the worker's own `claudeConfigDir()`, under the per-worker harness root, instead of deleting it. Children keep the same dir.\n\nTests that set `CLAUDE_CONFIG_DIR` themselves keep working:\n- `packages/hench/tests/integration/mcp-registration-preflight.test.ts`\n- `packages/hench/tests/integration/worktree-mcp-pinning.test.ts`\n- `packages/hench/tests/integration/worktree-mcp-run-wiring.test.ts`\n\nTwo tests depend on the variable being unset: `packages/hench/tests/unit/store/session-usage.test.ts` and the \"macOS Security MDS cache\" block in `packages/hench/tests/unit/guard/sandbox.test.ts`. Each sets up the variable itself: it sets or deletes it in its own `beforeEach` and restores it in `afterEach`. Neither may be weakened.\n\nAlso check the other tests that name the variable:\n- llm-client: `child-env`, `vendor-auth`\n- root: `init-model-confirmation`, `claude-mcp-pinned-registration`, `claude-mcp-scope-flag`\n- e2e: `hermetic-harness`, `mcp-registration-scope`, `codex-integration`\n\nScope limits: change no file under `packages/hench/src/**`, `packages/sourcevision/**`, `packages/lang-kit/**`, `packages/rex/src/workflow/default.ts`, `.rex/n-dx_workflow.md`, root `.gitignore`, or any CLAUDE.md or AGENTS.md. The fix lives in the test harness and the tests. Never skip, weaken or delete a test, and never raise a timeout."
acceptanceCriteria:
  - "Each test worker's process.env.CLAUDE_CONFIG_DIR is a throwaway directory under that worker's own temp harness root, and harness-built child spawns get the same directory; no test worker or child resolves .claude.json or .claude/ under the real home"
  - "A test that fails on the code before this change and passes after it shows that, inside a test worker, the Claude config path n-dx resolves (packages/core/claude-integration.js and hench's claude-mcp-registration) is under the worker's temp directory, not under os.homedir()"
  - "mcp-registration-preflight, worktree-mcp-pinning and worktree-mcp-run-wiring pass with their assertions unchanged"
  - "session-usage and the macOS Security MDS cache tests set up CLAUDE_CONFIG_DIR themselves and restore it afterwards, and assert everything they assert today: no assertion removed or loosened, no skip added, no timeout raised"
  - "TESTING.md#hermetic-harness says each test worker gets a throwaway CLAUDE_CONFIG_DIR"
  - "A patch changeset follows .claude/skills/ndx-release-notes/SKILL.md"
  - "If tests/unit-tier-guard.mjs or tests/unit-tier-register.md changes, node scripts/unit-tier-register.mjs record prints 0 unregistered, 0 stale, 0 missing"
priority: "high"
tags:
  - "testing"
  - "test-health"
  - "flake-resistance"
source: "delivery-hub"
---
