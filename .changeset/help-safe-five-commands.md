---
"@n-dx/core": patch
---

`ndx install-sample`, `destroy-sample`, `claim`, `tree` and `tree-diff` now print their help for `--help` and do nothing else.

Before, `ndx install-sample --help` installed the sample app (into a directory named `--help`), `ndx destroy-sample --help` ran the sample removal, and `ndx claim`, `tree` and `tree-diff --help` failed with "not initialized" outside a project. `ndx help <command>` now shows the same help for these five instead of search results.
