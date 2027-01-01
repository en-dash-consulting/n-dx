---
"@n-dx/rex": patch
---

`rex` and `ndx` commands load a v2 PRD faster: the files in each folder are read in parallel instead of one at a time.

At most 32 tree reads are in flight at once in a process, and each `index.md` is read once instead of twice. The loaded tree, its warnings and their order are unchanged.
