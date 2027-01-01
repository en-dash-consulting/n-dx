---
"@n-dx/hench": patch
"@n-dx/llm-client": patch
"@n-dx/core": patch
"@n-dx/web": patch
---

With `hench.quickReview.enabled` or `--quick-review`, `ndx work` now has fresh reviewers read each validated task's diff before any review pass; their findings are reported, not fixed yet.

Each reviewer is one model call on the review model, started at the same time as the others (`hench.quickReview.reviews`, default 3). It gets the task brief and the diff and nothing else: no tools, no project settings, no MCP servers, no slash commands (Claude), or the read-only sandbox (Codex), in an empty temporary folder, with the run's trust-checked environment. New files the run has not committed are shown with their contents; changed test files are named only. A diff too long for the reviewers is cut between files, and the files left out are named to the reviewers and on the run.

Must-fix and should-fix findings are recorded on the run as deferred, the rest as dropped, and the run summary prints a `Quick review:` line. A reviewer that fails or replies with no usable report is skipped; when none reports, the task still completes and the summary says the quick review did not run. The run's interrupt and session time limit stop the reviewers, and a reached cost limit keeps them from starting.

The CLI providers' `complete()` now takes a per-call `cwd`, `env` and (Codex) `policy`, and stops on `signal`; the Claude CLI also honours `timeoutMs`.
