---
"@n-dx/rex": patch
---

`rex recommend` and `rex analyze` give tasks from untested-code and tier-mismatch findings acceptance criteria that name the file, its untested functions, or the unit test and the behavior to remove.

The untested finding is static and can miss coverage through a spawned CLI, so its first criterion is a check: `An existing test that already covers <file>, including through a spawned CLI, is named; if none does, a test reaches it`. Then `A named existing test or a new one exercises <fn>` for its first five exports, and a count of the rest. Accepting a recommendation again keeps criteria a person wrote on the pending task and adds only the generated lines it lacks; a list of only generated lines is replaced. A tier mismatch yields `<test> no longer <behavior> at the unit tier, or moves to tests/integration`. The criteria come from the finding's anchors and related files, with its text as fallback. The generic "Add unit tests for critical code paths" and "Consider TDD approach for new additions" criteria are gone. Info-level tests-map findings still never become tasks.
