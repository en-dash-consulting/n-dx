---
"@n-dx/lang-kit": patch
---

Internal: the pack contract gains a `testBehaviors` fact kind (`TestBehaviorFact`, `TEST_BEHAVIOR_KINDS`) for test calls that spawn a process, bind a port, use the network, sleep or read the clock, ahead of the sourcevision tests map that reads it.

JavaScript and TypeScript patterns are a data table (`typescriptTestBehaviorPatterns`), applied with `matchTestBehavior`, the same matcher a pack uses.
