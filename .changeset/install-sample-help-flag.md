---
"@n-dx/core": patch
---

`ndx install-sample --help` and `ndx destroy-sample --help` print their help instead of treating `--help` as the target directory.

Before, `ndx install-sample --help` installed the sample into a new `./--help` folder. Both commands now refuse any unknown flag with a usage hint, and `ndx help install-sample` describes them.
