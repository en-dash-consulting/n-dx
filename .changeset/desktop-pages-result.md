---
"@n-dx/web": patch
---

The early preview at `/app/` now has a page for each result: what you agreed, what the build changed, and where the change is.

- A line is ticked by itself only when a passing test checks it. Every other line is marked as yours to check.
- Problems the reviews left are listed with why they were left.
- A change that is ready to try, or that was kept, opens its result from Find as it does from Home.
- A request that was set aside, or that left the list while its page was open, still shows what was there.

You can't keep, undo or tweak a result there yet. Those buttons appear once your project's server can do it.
