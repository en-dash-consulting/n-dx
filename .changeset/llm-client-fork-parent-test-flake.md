---
"@n-dx/llm-client": patch
---

Test-only: the Codex fork test for a reused parent id keeps its fake CLI running until the session kills it, so the kill cannot spill into the next test file.
