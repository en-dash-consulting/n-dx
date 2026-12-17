---
"@n-dx/core": patch
---

`ndx claim --help`, `ndx tree --help` and `ndx tree-diff --help` now print their help outside an initialised project.

Before, all three failed with "not initialized" when no `.rex` folder was present, and `ndx help claim`, `ndx help tree` and `ndx help tree-diff` showed search results instead of that command's help.
