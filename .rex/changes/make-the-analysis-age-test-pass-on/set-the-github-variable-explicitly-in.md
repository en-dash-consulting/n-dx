---
id: "3b7f669f-7b1e-4caf-85d0-ac1b9835b11c"
type: "task"
title: "Set the GitHub variable explicitly in the missing-manifest test"
slug: "set-the-github-variable-explicitly-in"
summary: "The test now says for itself whether it is checking the GitHub wording or the everyday wording, so it gives the same answer everywhere."
description: "In tests/integration/check-analysis-age.test.js, the test \"exits 0 with a warning when the manifest is missing\" starts scripts/check-analysis-age.mjs with the inherited environment. On GitHub, GITHUB_ACTIONS=true is inherited and the script prints `::warning title=...`, so the match on `/^warning: No committed analysis/` fails.\n\nMake the test control the variable itself: run the script with GITHUB_ACTIONS removed from (or emptied in) the child's env and keep the plain-wording assertion. Also assert the missing-manifest case in GitHub wording (`::warning ` prefix plus \"No committed analysis\") with GITHUB_ACTIONS \"true\", since that is what CI prints. Check every other spawn of the script in this file sets the variable too.\n\nTest-only change: do not change scripts/check-analysis-age.mjs. No changeset. Prove it by running the file twice, once with GITHUB_ACTIONS=true and once with it unset (env -u GITHUB_ACTIONS)."
acceptanceCriteria:
  - "GITHUB_ACTIONS=true npx vitest run tests/integration/check-analysis-age.test.js passes"
  - "env -u GITHUB_ACTIONS npx vitest run tests/integration/check-analysis-age.test.js passes"
  - "The missing-manifest case is asserted in both the plain and the GitHub wording"
  - "scripts/check-analysis-age.mjs is unchanged"
priority: "high"
tags:
  - "trust-in-ci"
source: "ndx-capture"
---
