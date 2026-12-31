---
id: "b0dffe06-7062-4535-be47-ade4e655c149"
type: "task"
title: "Show the review settings a run really uses when a saved value is invalid"
slug: "show-the-review-settings-a-run-really"
summary: "With an invalid value in the settings file, the dashboard could say quick review was off while the next run still used it. The dashboard now works out these settings the same way the run does."
description: "Review comment on PR 4. `sectionReader` in `packages/web/src/server/effective-agent-config.ts` drops an invalid value and keeps the valid ones beside it. Hench does not: `applyOverrideLayer` (`packages/hench/src/store/config.ts`) puts the whole top-level section back to the layer below when any value in it is invalid. With `{enabled: true, reviews: 5}` in `.hench/config.json` and `{enabled: false, reviews: 9}` in `.n-dx.json`, the dashboard shows quick review off and the run starts five reviewers.\n\n**Build**\n\n- Read each layer in hench's order: `.hench/config.json`, the `hench` section of `.n-dx.json`, then the one of `.n-dx.local.json`. A layer whose section holds an invalid value adds nothing from that section, and its valid values do not count. A layer whose section is fine is merged over the one below as hench merges it. Judge each override file on its own, not the two merged.\n- Follow what `ndx work` does with an invalid section in `.hench/config.json` itself, and with a section that is not an object. Check it in `loadConfig` and its callers.\n- The same function reads `hench.review`, which has the same fault. Fix both with the one change.\n- Each value's `source` stays right: it names the layer the value came from.\n- Correct the comment that says an invalid value counts as unset for its field.\n\n**Tests**\n\n- In `routes-llm-review.test.ts`: both directions, a valid base with an invalid override and an invalid shared override under a valid local one, for `quickReview` and for `review`.\n- Against the runtime: the repository has `tests/integration/effective-agent-config-contract.test.js`, which pins this module to hench. Add these cases there, or say in the test why another place is better.\n\nAdd one line to the changeset `.changeset/quick-review-dashboard.md`; no new changeset. No docs change unless a sentence is now wrong."
acceptanceCriteria:
  - "The dashboard and ndx work resolve the same quick review and review settings when an override file holds an invalid value"
  - "Each override file is judged on its own"
priority: "medium"
tags:
  - "quick-review"
  - "review-fixes"
  - "pr-4"
source: "ndx-capture"
---
