---
"@n-dx/llm-client": patch
---

The worktree list, HEAD and branch reads behind `ndx work` and the dashboard now ignore a `GIT_DIR` or `GIT_WORK_TREE` inherited from a git hook.

The git helpers that take a working directory (worktree list, worktree root, common git dir, HEAD, branch and tracked-file checks) drop git's repository-location variables (`GIT_DIR`, `GIT_WORK_TREE`, `GIT_INDEX_FILE`, `GIT_COMMON_DIR`, `GIT_OBJECT_DIRECTORY`, `GIT_ALTERNATE_OBJECT_DIRECTORIES`, `GIT_IMPLICIT_WORK_TREE`, `GIT_PREFIX`) from the child's environment. Config variables such as `GIT_CONFIG_PARAMETERS` still reach git, so a host's `safe.bareRepository=explicit` policy keeps applying.

Other git commands n-dx runs still follow those variables, among them the agent's staging and commit, its changed-file and diff reads, and the dashboard's git routes. Unset them before starting `ndx` from another repository's hook.
