---
"@n-dx/core": patch
"@n-dx/hench": patch
---

`ndx work --task=<id> --resolve` warns when a run would stop at its full test step because no test command can be found.

The new warning code is `no-test-command`. It follows the run's own rules, without asking and without writing anything: nothing is said when the test step is skipped, and a command held back because the repository is not trusted counts as none. It is a warning, not a refusal.
