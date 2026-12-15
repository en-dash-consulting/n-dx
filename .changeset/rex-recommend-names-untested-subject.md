---
"@n-dx/rex": patch
---

`rex recommend` and `rex analyze` give tasks from untested-code and tier-mismatch findings acceptance criteria that name the file, its untested functions, or the unit test and the behavior to remove.

An untested finding yields `Tests reach <file>` and `Tests exercise <fn>` for its first five exports, then a count of the rest. A tier mismatch yields `<test> no longer <behavior> at the unit tier, or moves to tests/integration`. The criteria come from the finding's anchors and related files, with its text as fallback. The generic "Add unit tests for critical code paths" and "Consider TDD approach for new additions" criteria are gone. Info-level tests-map findings still never become tasks.
