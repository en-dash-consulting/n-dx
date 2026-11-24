---
"@n-dx/core": patch
---

`ndx config --help` now lists every dashboard feature toggle with its default, and `web.sidecarGithubReads`.

Before, it listed only `features.rex.showTokenBudget`. A test holds the list to the dashboard's registry, so a new toggle cannot ship without its help line.
