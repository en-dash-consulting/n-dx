---
"@n-dx/llm-client": patch
---

Internal: the exited-command timeout test now waits for its worker to start, so a slow build machine no longer fails it.

An attempt whose worker had not recorded its pid and first tick inside the 1 s timeout gets one more, with a 3 s timeout, in a fresh directory. A worker that never starts still fails the test.
