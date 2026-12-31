---
"@n-dx/hench": patch
"@n-dx/llm-client": patch
---

On the Codex CLI, a call interrupted while it is still being set up no longer starts `codex` and runs on to its limit; it ends as aborted.

When the quick reviewers found nothing, `hench review pending` now says so and names the run record instead of a report file that was never written, and `--format=json` leaves out `quick.reportPath`.
