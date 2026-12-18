---
id: "7b1c9ac9-bbe9-4e72-96fb-eca3d00b0b35"
type: "task"
title: "Try both launcher variables, compare launcher paths case-safely, and test the missing-rex message"
slug: "surface-a-missing-rex-cli-in-the-epic"
shortTitle: "Rex-CLI review fixes: launcher order, path case"
summary: "Fixes two gaps a review found in how the code scanner finds its own copy of the plan tool, so the right copy is not rejected by mistake, and adds a test that a missing copy is reported clearly."
description: "Review findings on task 3dab4a1a's commits (88e605374, b17852eda, bf566cf33), decided by the hub.\n\nDropped after the run: the review's first finding, that the epic resolver in packages/sourcevision/src/cli/commands/prd-epic-resolver.ts hides a missing rex. `resolveWorkedEpicTitlesForRange` has no caller (none at bf566cf33, none on main), so no user could reach it, and `sv pr-markdown` already prints the missing-rex message through `collectBranchWork`. The agent's change to the resolver and its tests was reverted before the commit. The unused function stays as it was; removing it is a follow-up.\n\nWhat ships:\n\n1. A unit test that `sv pr-markdown` prints `REX_CLI_MISSING_MESSAGE` when this install has no rex.\n2. rex-cli.ts `resolveRexCli` tries NDX_CLI_PATH, then N_DX_CLI_PATH, and uses the first that exists and passes `isOwnLauncher`, so a foreign NDX_CLI_PATH no longer hides a valid N_DX_CLI_PATH.\n3. A comment at rex-cli.ts's sibling candidate records why it needs no identity check: it is the @n-dx/rex that this install's own dependency tree placed next to sourcevision.\n4. rex-cli.ts compares launcher roots without case on win32, where `realpathSync` keeps the input's drive-letter case, and exactly elsewhere.\n\nThe changeset .changeset/sourcevision-own-rex.md is amended for 2 and 4."
acceptanceCriteria:
  - "A unit test shows sv pr-markdown prints REX_CLI_MISSING_MESSAGE when this install has no rex, not no_branch_scoped_completed_rex_items"
  - "resolveRexCli tries NDX_CLI_PATH then N_DX_CLI_PATH and uses the first that passes isOwnLauncher; a test shows a foreign NDX_CLI_PATH with a valid N_DX_CLI_PATH resolves the valid one"
  - "A comment at rex-cli.ts's sibling candidate records why it needs no identity check"
  - "Launcher paths that differ only in drive-letter case match on win32, with a unit test"
  - "domain-isolation.test.js and architecture-policy.test.js pass"
priority: "high"
source: "review of 88e605374, b17852eda, bf566cf33"
---
