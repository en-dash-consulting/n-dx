---
"@n-dx/sourcevision": patch
---

`sv analyze --deep` records only the root's own run in the root manifest's `lastAnalysis`, `tokenUsage` and the run history, instead of the last sub-package's phases and tokens.

Each nested sub-package analysis reset the shared run ledger, so the root's record started at the last sub-package's start time and carried its phase durations and LLM tokens on top of the root's. Those tokens were then counted twice when usage was summed across packages: once in the sub-package's manifest and again in the root's. The root now resets the ledger after the sub-package analyses.
