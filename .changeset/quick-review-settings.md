---
"@n-dx/hench": patch
"@n-dx/core": patch
"@n-dx/web": patch
---

`ndx config` takes `hench.quickReview.enabled` and `hench.quickReview.reviews`, and `ndx work` takes `--quick-review` / `--no-quick-review` (experimental, off by default).

These are the settings of the quick review step: several fresh reviewers read a validated diff. For now their findings are only reported, not fixed; a later release adds the fix and its check. `hench.quickReview.enabled` takes true or false (default false); `hench.quickReview.reviews` takes a whole number from 1 to 5 (default 3). Anything else is refused with a message naming the allowed values. The reviewers use the review model: `llm.<vendor>.reviewModel`, then `llm.reviewModel`, then the vendor default.

The flags override the project setting for one run; passing both is refused. Quick review needs the CLI provider: on the API provider `--quick-review` is refused, and the project setting is skipped with a warning. `ndx work --task=<id> --resolve .` reports both settings under `quickReview`, with the key that supplied each. The dashboard's hench settings list the two keys.
