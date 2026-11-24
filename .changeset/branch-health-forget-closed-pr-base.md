---
"@n-dx/web": patch
---

A Workspaces branch-health strip no longer goes back to a PR's base after GitHub said the branch's PR is gone.

When an expanded strip's `gh pr view` answers that a branch, or a layer of its stack, has no pull request (merged or closed), the server now forgets the PR base it had cached for it. The board's next local-only read compares against the upstream or origin's default branch instead of reporting the old base as `pr-cached`. A gh failure (offline, an expired token) still keeps the cached base.
