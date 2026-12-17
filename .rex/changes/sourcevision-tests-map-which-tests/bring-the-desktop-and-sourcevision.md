---
id: "882dc137-fa5c-4225-828b-08094ac31e15"
type: "task"
title: "Bring the desktop and sourcevision AGENTS.md chains back under Codex's project-doc budget after the main merge"
slug: "bring-the-desktop-and-sourcevision"
shortTitle: "AGENTS.md chains back under the size budget"
summary: "After main was merged in, two of the instruction files that coding assistants read became slightly too long, so one assistant would silently cut off their last sections. This shortens the wording, without dropping any instruction, so the whole text fits again."
description: "Found by PR 3's own suite run outside the sandbox at merge commit 85df4d4f7 (main 9369a73e2 merged into 5d6d9fc51), 2026-12-17. `tests/e2e/agents-md-size-budget.test.js` fails \"keeps every AGENTS.md chain inside the budget\":\n\n- `packages/desktop`: 30898 bytes, 178 over the 30720-byte budget;\n- `packages/sourcevision`: 30877 bytes, 157 over.\n\nA chain is the root `AGENTS.md` plus the package's own `AGENTS.md`; Codex reads them together and drops the tail past `project_doc_max_bytes`. Neither side alone was over: this branch grew the root `AGENTS.md` by 200 bytes (20325 → 20525: the `get_tests_map` tool line from 122402e9a and its manifest entry), and main grew `packages/desktop/AGENTS.md` (9918 → 10374) and `packages/sourcevision/AGENTS.md` (+230 bytes). On main alone, root plus desktop is 30699 bytes.\n\nChange:\n- Shorten prose so every chain is under the budget, with some headroom. Prefer moving detail into `docs/` with a link, or tightening wording, as the test's own advice says. Candidates: the root text this branch added, and the sourcevision and desktop `AGENTS.md` sections.\n- The root `AGENTS.md` is generated: edit `packages/core/assistant-assets/project-guidance.md` or `manifest.json`, then re-run `ndx init --no-commit .`, never the root file by hand. `CLAUDE.md` must stay in step (`tests/e2e/instruction-alignment.test.js`).\n- Every rule, policy and pointer that is in the files today must still be stated somewhere an assistant reads, in the same meaning. Moving a paragraph to `docs/` is fine only with a link left in its place.\n\nConstraints: do not raise the budget or edit the test. Do not edit n-dx config, `.github/workflows/**` or any timeout. Do not skip, weaken or delete a test. No changeset: nothing that ships changes, unless `packages/core/assistant-assets/` counts as shipped content, in which case a patch changeset for `@n-dx/core`.\n\nTests: `tests/e2e/agents-md-size-budget.test.js`, `tests/e2e/instruction-alignment.test.js`, and the required `tests/e2e/cli-dev.test.js` and `tests/integration/scheduler-startup.test.js`, in the foreground. Commit before you finish."
acceptanceCriteria:
  - "The packages/desktop and packages/sourcevision AGENTS.md chains (root AGENTS.md plus the package's) are each under 30720 bytes, and so is every other chain."
  - "No instruction content is lost: every rule, policy and pointer in the root, desktop and sourcevision AGENTS.md files before the change is still stated in a file an assistant reads, or in docs/ with a link left in its place."
  - "tests/e2e/agents-md-size-budget.test.js passes without raising the budget or editing the test, and tests/e2e/instruction-alignment.test.js still passes."
  - "The root AGENTS.md and CLAUDE.md are regenerated from packages/core/assistant-assets/ with ndx init --no-commit, not edited by hand."
priority: "high"
tags:
  - "instructions"
  - "agents-md"
source: "pr3-overnight-suite-run"
---
