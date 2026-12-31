---
"@n-dx/core": patch
"@n-dx/hench": patch
"@n-dx/llm-client": patch
---

`ndx work --keep-unsaved` says so and does not start when the disk has no room for the copy of your unsaved files.

`--resolve` compares the free space with the size of what would be copied and answers `unsaved-no-room`. A run that finds the disk full while it copies stops with the same code, and every file is as it was. `--resolve` also lists the unsaved files with `dirty-tree`.
