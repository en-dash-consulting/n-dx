---
id: "cdf4a583-9393-4c17-891f-ba0237a1e553"
type: "task"
title: "Refuse a quick review setting that would not take effect"
slug: "refuse-a-quick-review-setting-that"
summary: "Turning quick review off on the settings page could report success while it stayed on. The page now refuses the change, says which file is in the way, and warns when a saved setting is being ignored."
description: "Should-fix review comment on PR 4, reproduced. `.hench/config.json` has `quickReview: {enabled: true, reviews: 5}` and `.n-dx.json` has `hench.quickReview: {enabled: true, reviews: 9}`. `PUT /api/llm/config` with `hench.quickReview.enabled: false` answers 200, and the next run still starts five reviewers: hench drops a file's whole section for one invalid field, so the saved `false` is dropped with the 9.\n\n**Save.** After applying a PUT's changes in memory and before writing anything, resolve the settings as the preview does. When a `hench.quickReview.*` value that the request sets is not the value that results, refuse the request (400, nothing written) and say why, in words for the page: which file, which key and value are in the way, and what hench accepts. There are two causes: another field of that file's section is invalid, or `.n-dx.local.json` sets the same key and wins. A request that corrects the invalid field in the same save works. Removing a key (null) is never refused for this. The preview lists the same sentence in `editProblems`, which the page shows as \"Not applied\". Put the rule in one function that both use, beside `validateQuickReviewChange` in `packages/web/src/server/llm-review.ts`.\n\n**First load.** When a file's `quickReview` section is ignored, `quickReview` in the GET and preview answers carries a sentence naming the file, the key, the value and what hench uses instead. The quick review group on the page (`robot-wrangler.ts`) shows it, with the switch still usable. `layeredSetting` in `effective-agent-config.ts` already knows which file it skipped.\n\nThe switch can only be saved together with a valid count when the saved count is what is wrong, so make sure a person can get out of this state from the page: when the section is ignored for its count, show the count choice even with the switch off, and send the chosen count with the switch.\n\n**Tests.** Route tests: the case above for PUT, GET and preview, with the files byte for byte unchanged after the refusal; the local override; a save that corrects the count too; a save that takes effect, unchanged. Component tests: the warning on first load, the refused save shown, and the way out from the page. Keep the contract test that compares the web twin with hench's own `loadConfig` passing, and add the ignored section to it if it is not there.\n\nExtend PR 4's changeset for the settings page. Update `docs/guide/configuration.md` only if a sentence becomes wrong."
acceptanceCriteria:
  - "A save that would not change what the next run does is refused, names the file and key in the way, and writes nothing"
  - "The page warns on first load when a file's quick review settings are ignored"
  - "The setting can be corrected from the page"
priority: "high"
tags:
  - "quick-review"
  - "review-fixes"
  - "pr-4"
source: "ndx-capture"
---
