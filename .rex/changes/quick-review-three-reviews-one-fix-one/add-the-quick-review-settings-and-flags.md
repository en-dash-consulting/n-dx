---
id: "efa337db-724e-4022-9399-2a27327dabc0"
type: "task"
title: "Add the quick review settings and flags"
slug: "add-the-quick-review-settings-and-flags"
summary: "People can turn quick review on for a project or for one run, and choose how many reviewers read the change."
description: "Two project settings and two flags.\n\n- `hench.quickReview.enabled`: true or false, default false.\n- `hench.quickReview.reviews`: 1 to 5, default 3.\n- `ndx work --quick-review` and `--no-quick-review` for one run.\n\nFollow the path `hench.review.mode` and `.rounds` take today: `ReviewConfig` in packages/hench/src/schema/v1.ts, `HenchConfigSchema` in validate.ts, the field list in cli/commands/config.ts, the resolver in cli/commands/run-settings.ts, the checks in packages/core/config.js, and help text in both packages. The reviewers use the review model (`llm.<vendor>.reviewModel`, then `llm.reviewModel`, then the vendor default); there is no new model setting.\n\nDescribe the step as experimental in the help text and in docs/guide/configuration.md until the pilot ends."
acceptanceCriteria:
  - "ndx config accepts true or false for hench.quickReview.enabled and 1 to 5 for hench.quickReview.reviews, and refuses anything else with a message that names the allowed values"
  - "--quick-review and --no-quick-review override the project setting for one run, and passing both is refused"
  - "ndx work --task=<id> --resolve prints both settings with the key that supplied each one"
  - "On the API provider, --quick-review is refused with a message, and a project setting is skipped with a warning"
  - "With neither setting present, --resolve and the run record are the same as before apart from the two new default rows"
  - "Patch changesets are added for @n-dx/hench and @n-dx/core"
priority: "high"
tags:
  - "quick-review"
  - "pr-2"
source: "ndx-capture"
---
