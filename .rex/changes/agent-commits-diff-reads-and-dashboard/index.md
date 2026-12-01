---
id: "789b56f4-f1bc-4b4f-a93b-d2510cc19082"
type: "change"
title: "Agent commits, diff reads and dashboard git routes answer for their own checkout under an inherited GIT_DIR"
slug: "agent-commits-diff-reads-and-dashboard"
summary: "When n-dx is started from inside another repository's git hook, git variables the hook sets can make the agent stage, commit and read diffs in the wrong repository, and the dashboard's git pages show the wrong one. This work decides how those git commands find the right checkout without breaking n-dx when it is deliberately run from its own pre-commit hook."
intent: "Evidence: PR #1121 made llm-client's git helpers that take a cwd (worktree list, worktree root, common git dir, HEAD, branch, tracked-file checks) drop git's repository-location variables (GIT_DIR, GIT_WORK_TREE, GIT_INDEX_FILE, GIT_COMMON_DIR, GIT_OBJECT_DIRECTORY, GIT_ALTERNATE_OBJECT_DIRECTORIES, GIT_IMPLICIT_WORK_TREE, GIT_PREFIX) via cwdGitEnv in packages/llm-client/src/exec.ts. Other git commands still inherit them: hench's staging and commit (packages/hench/src/process/git-mutation.ts, agent/lifecycle/git-operation.ts), hench's changed-file and diff reads (agent/analysis/git-changed-files.ts, summary.ts, validation/changed-files.ts), and the dashboard's git routes (packages/web/src/server/routes-git.ts, which runs exec(\"git\", ..., { cwd: projectDir })). The changeset git-helpers-ignore-inherited-git-dir.md tells users to unset the variables before starting ndx from another repository's hook. Constraint 1: scrubbing the variables once at the CLI entry points is not an option, because n-dx run from a pre-commit hook relies on GIT_INDEX_FILE pointing at the index being committed; dropping it would make that hook read or write the wrong index. Constraint 2: config variables (GIT_CONFIG_PARAMETERS, GIT_CONFIG_COUNT/KEY/VALUE) must keep reaching git, so a host policy such as safe.bareRepository=explicit still applies. The fix has to decide per call site whether the command answers for its cwd (scrub) or for the invoking hook's repository (keep), or detect that the inherited GIT_DIR names a different repository than cwd."
acceptanceCriteria:
  - "hench's staging, commit and diff reads, and the dashboard's git routes, act on the project's own checkout when ndx is started with GIT_DIR and GIT_WORK_TREE naming another repository, proven by tests that set those variables"
  - "n-dx run from its own repository's pre-commit hook still sees the index being committed (GIT_INDEX_FILE honoured where it names this checkout's index), proven by a test"
  - "git config variables such as GIT_CONFIG_PARAMETERS still reach every git command, and the user-facing note in the changeset or docs states which commands follow an inherited GIT_DIR"
touches:
  - "08d050ce-f4ca-451e-9bb5-fd423f17c994"
source: "ndx-capture"
---
