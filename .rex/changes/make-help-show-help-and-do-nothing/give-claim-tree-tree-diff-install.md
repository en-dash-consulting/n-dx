---
id: "6106b2b7-a480-47a0-a0ae-3c0e2074fbbe"
type: "task"
title: "Give claim, tree, tree-diff, install-sample and destroy-sample per-command --help that runs nothing"
slug: "give-claim-tree-tree-diff-install"
summary: "Add help text for five commands so asking for help prints it and changes nothing on disk, plus a regression test that proves it."
description: "Add ORCHESTRATOR_HELP_DEFS entries (packages/core/help.js) for claim, tree, tree-diff, install-sample and destroy-sample so packages/core/cli.js's per-command --help path prints help and exits 0 before any handler, project resolution or init check runs. Keep the text consistent with each command's existing usage/behaviour. Add an e2e regression test and a patch changeset for @n-dx/core (read .claude/skills/ndx-release-notes/SKILL.md first). Do not write the full 52-command routing test; that belongs to another task."
acceptanceCriteria:
  - "`ndx install-sample --help` and `ndx destroy-sample --help` print help naming the command, exit 0, and write nothing."
  - "`ndx claim --help`, `ndx tree --help` and `ndx tree-diff --help` exit 0 and name the command when run in a directory with no `.rex`."
  - "An e2e regression test covers all five: it runs each through the hermetic harness (tests/e2e/e2e-helpers.js / tests/hermetic-harness.mjs) with a temp cwd and a temp NDX_HOME, and asserts that no file in the temp dir was created or removed. It fails before the fix."
  - "A patch changeset for @n-dx/core, written per .claude/skills/ndx-release-notes/SKILL.md."
priority: "high"
---
