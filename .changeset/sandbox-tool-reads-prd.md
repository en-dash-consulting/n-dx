---
"@n-dx/llm-client": patch
---

Sandboxed agent commands can now read the project's PRD and `.hench/config.json`, so tests that check the checkout's own PRD or guard pass in the test gate.

Both stay read-only: a confined command still cannot write the PRD (`.rex/`, or `.ndx/rex/` on the `.ndx` layout) or hench's config. Hench's run records, MCP state, locks and the rest of `.hench/` and `.ndx/` stay hidden. The vendor CLI and git hooks keep their existing rules.
