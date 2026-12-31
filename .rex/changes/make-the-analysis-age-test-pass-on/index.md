---
id: "2040c124-da7f-4347-b34c-de0a565f52cd"
type: "change"
title: "Make the analysis-age test pass on GitHub"
slug: "make-the-analysis-age-test-pass-on"
summary: "One test passes on a developer's machine but fails on GitHub, because the script it checks words its warning differently there. Fixing it lets the full test run pass."
intent: "The first full CI run of the Trust in CI stack (run 52888594842, commit 791d5e397) failed on Linux, Linux Node 26 and Windows in tests/integration/check-analysis-age.test.js, \"exits 0 with a warning when the manifest is missing\". scripts/check-analysis-age.mjs prints a `::warning` annotation when GITHUB_ACTIONS is \"true\" and a plain `warning:` line otherwise. The test starts the script with the environment it inherited, so its expectation holds only outside GitHub."
acceptanceCriteria:
  - "tests/integration/check-analysis-age.test.js passes both with GITHUB_ACTIONS=true and with the variable unset"
touches:
  - "4d39b5b0-fd9d-45ad-a510-30551d185556"
priority: "high"
tags:
  - "trust-in-ci"
source: "ndx-capture"
---
