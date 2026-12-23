---
"@n-dx/llm-client": patch
"@n-dx/hench": patch
---

Internal: the process-timeout tests no longer fail on a slow host when their helper program had not started before the timeout fired.

An attempt whose helper never started is inconclusive and runs once more with a wider window; a helper that started and survived the kill still fails at once. The vendor-session identity test is split in three so each stays well inside its time limit.
