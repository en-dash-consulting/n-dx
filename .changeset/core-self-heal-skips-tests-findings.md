---
"@n-dx/core": patch
---

`ndx self-heal` does not act on the new untested-source findings: every recommend step passes `--exclude-tests`, also with `--include-structural`, and the regression guard does not count them.

The new untested findings appear in `ndx analyze` output and in `rex recommend`, but a static "untested" can be wrong: code covered only through spawned end-to-end runs reads as untested, so self-heal would write tests for covered code. Self-heal behaves as it did before these findings existed.
