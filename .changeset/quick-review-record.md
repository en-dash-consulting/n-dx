---
"@n-dx/hench": patch
---

`hench review pending <run>` now lists a run's deferred quick review findings under `q` ids, and the run summary prints what the quick review cost.

The quick reviewers' full findings are written to `.hench/reviews/<run-id>-quick.json`, beside the review pass's reports. `run.quickReview` also records how many reviewers reported each file and title, how long the step took, its tokens and its cost at the review model. Each reviewer call is charged to the run per turn and in total, so `ndx usage` prices it at the review model, and `hench.maxCostUsdPerRun` counts it before the next call. `--format=json` gives the quick findings under `quick`, beside the review pass's `deferred`.
