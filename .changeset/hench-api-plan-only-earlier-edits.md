---
"@n-dx/hench": patch
---

`ndx work` with the Claude API provider now accepts a run that edited code and then ended with a text-only summary, instead of re-prompting it twice and failing it as "Plan-only completion".

A stop counts as plan-only only when no turn of the run made a code-modifying tool call. A run that never modified code is still re-prompted and then failed.
