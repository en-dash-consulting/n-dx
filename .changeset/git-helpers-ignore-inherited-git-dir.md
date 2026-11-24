---
"@n-dx/llm-client": patch
---

`ndx work` and the dashboard now read the repository they were pointed at even when started from a git hook that sets `GIT_DIR` or `GIT_WORK_TREE`.

The git helpers that take a working directory (worktree list, worktree root, common git dir, HEAD, branch and tracked-file checks) drop git's repository-location variables (`GIT_DIR`, `GIT_WORK_TREE`, `GIT_INDEX_FILE`, `GIT_COMMON_DIR`, `GIT_OBJECT_DIRECTORY`, `GIT_ALTERNATE_OBJECT_DIRECTORIES`, `GIT_IMPLICIT_WORK_TREE`, `GIT_PREFIX`) from the child's environment. Config variables such as `GIT_CONFIG_PARAMETERS` still reach git, so a host's `safe.bareRepository=explicit` policy keeps applying.
