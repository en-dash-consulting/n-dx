---
"@n-dx/core": patch
---

`ndx config` now repairs a true/false hench setting that was saved as text, and refuses anything but `true` or `false` for one.

Before, `ndx config hench.skipFullTestGate yes` saved the text `"yes"`, which hench refuses, and running `ndx config hench.skipFullTestGate false` afterwards saved the text `"false"`, so the project stayed broken while the command reported success. Every true/false hench setting, `hench.autonomous` and `hench.autoCommit` included, is now always saved as a real `true` or `false`.

Action needed: if a hench command reports "expected boolean, received string", run `ndx config <setting> true` (or `false`) once to fix the file.
