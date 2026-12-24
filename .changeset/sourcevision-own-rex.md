---
"@n-dx/sourcevision": patch
"@n-dx/core": patch
---

`ndx analyze`, `ndx init --no-llm`, `ndx plan --no-llm`, `ndx sv pr-markdown` and the `sv` and `sourcevision` commands of `@n-dx/core` read the PRD with your n-dx install's rex, never another `rex` on `PATH`.

Action needed: run sourcevision from `@n-dx/core` (`ndx sv pr-markdown .`, or core's `sv` command) when you want PRD work in its output. `@n-dx/sourcevision` installed without core, such as a project that adds `@n-dx/sourcevision` and `@n-dx/rex` itself under pnpm, no longer reads the PRD, and its PR markdown says "No rex CLI in this install".

Sourcevision used to spawn `rex tree` and `rex tree-diff` by bare name, so another checkout's or a global install's `rex` could run, at another version and with its own update check. It now runs the rex script that belongs to its own install with the current Node: the rex beside it, or the one of the `ndx` that launched it: the first of `NDX_CLI_PATH` and `N_DX_CLI_PATH` whose `ndx` would load this same sourcevision. An inherited launcher from a different install is skipped, so it no longer hides a valid one in the other variable, and on Windows a launcher path that differs only in drive-letter case still counts as this install's. When no rex of its own is found, the PR markdown's errors say so instead of reporting the PRD unreadable.

`ndx pair-programming` (`ndx bicker`) now reads the PRD status it hands the agent with core's own rex too, not `rex` from `PATH`.
