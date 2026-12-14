---
"@n-dx/sourcevision": patch
"@n-dx/core": patch
---

`ndx analyze`, `ndx init --no-llm` and `ndx plan --no-llm` read the PRD with the rex from your n-dx install, never another `rex` on `PATH`, so static runs stay off the network.

Sourcevision used to spawn `rex tree` and `rex tree-diff` by bare name, so another checkout's or a global install's `rex` could run, at another version and with its own update check. It now runs the rex script that belongs to its own install (beside it, by module resolution, or through the `ndx` that launched it) with the current Node. When it finds no rex of its own, the PRD is reported unreadable rather than taken from `PATH`.
