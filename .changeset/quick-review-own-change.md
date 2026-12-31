---
"@n-dx/hench": patch
---

Quick reviewers no longer see what a symlink points to or work from before the run, and a finding hench cannot read no longer counts as a clean review.

- A new symlink is shown as its own text. Before, the contents of its target went to every reviewer, even an ignored file or one outside the repository. Pipes, sockets, devices and nested repositories are never read.
- With `--allow-dirty`, a tracked file that already held changes before the run is named to the reviewers without its contents, even if the task changed it too. The names are recorded in `quickReview.preRunFiles` and printed in the run summary. When only such files changed, the quick review does not run and says why.
- When a file with work from before the run is gone after it, the files the task added are named without their contents too, because one of them may be that file moved.
- A reply with an entry in `findings` that has neither a title nor a scenario is saved and counted as a failed reviewer.
- `hench show` now prints the quick review's result.
