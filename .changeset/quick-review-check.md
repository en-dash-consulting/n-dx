---
"@n-dx/hench": patch
---

With quick review on (experimental, off by default; `--quick-review`), `ndx work` now has one fresh reviewer check each fix before the task is committed.

The check runs after the fix passes the task's validation. It is one more call to the review model with no tools, shown the task brief, the findings and only what the fix changed. A must-fix finding goes back to the fix session once, then validation and the check run again; if the problem remains, the fix is undone and the task's own work is kept. A failed validation and the check share that one repair. A should-fix finding of the check is deferred and listed by `hench review pending`.

If the check cannot run, for example because a cost limit was reached, the fix is kept and the run summary says it was not checked. A fix whose session did not finish, for example because it crashed half way, is kept only when its check ran and passed; otherwise it is undone and the reason names both failures. The check's tokens count in the quick review's cost and the cost limits.

The saved run record names what the step is doing in `quickReview.stage`: `reviewing`, `fixing`, `testing` or `checking`.
