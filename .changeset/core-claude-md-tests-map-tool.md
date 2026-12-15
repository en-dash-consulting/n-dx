---
"@n-dx/core": patch
---

`ndx init` now lists the sourcevision MCP tool `get_tests_map` in the generated CLAUDE.md and AGENTS.md, and allows it without asking, like the other read tools.

The generated workflow's step 4 now says to find and extend the tests that already cover the code being changed, add a new test file only when none fits, test a behaviour at one tier, and write the failing test first. It replaces "Implement using TDD where possible".
