---
"@n-dx/rex": patch
---

`rex recommend` and `rex analyze` give tasks from untested-code and tier-mismatch findings acceptance criteria that name the file, its untested functions, or the unit test and the behavior to remove.

The untested finding is static and can miss coverage through a spawned CLI, so its first criterion is a check: `An existing test that already covers <file>, including through a spawned CLI, is named; if none does, a test reaches it`. Then `A named existing test or a new one exercises <fn>` for its first five exports, and a count of the rest. A tier mismatch yields `<test> no longer <behavior> at the unit tier, or moves to tests/integration` for each behavior sourcevision names (spawns a process, binds a port, calls the network, awaits a real sleep); parentheses inside a call such as `express().use(x).listen` no longer produce a criterion of their own. A tests-map finding gets only these criteria: a file name containing a word such as `cycle`, `god` or `unused` no longer adds unrelated advice.

Acknowledging an untested or tier-mismatch finding hides only findings of the same kind about the same file. It stays hidden when its counts, function names or call sites change, and findings about other files in the zone, including names that differ only in a digit, stay visible. Every other finding is matched as before. The criteria come from the finding's anchors and related files, with its text as fallback. The generic "Add unit tests for critical code paths" and "Consider TDD approach for new additions" criteria are gone. Info-level tests-map findings still never become tasks.
