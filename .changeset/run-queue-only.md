---
"@n-dx/web": patch
"@n-dx/hench": patch
"@n-dx/core": patch
---

The run queue's **Run** button on the dashboard's `Work` page now runs only what is queued, and `ndx work` gains `--queue-only`.

The first task leaves the queue as it starts, so a finished task is no longer left at the head to be refused on the next Run. Later tasks come from the queue, and the run ends when nothing queued can run; it no longer falls back to the PRD's own next task. An item that cannot run yet (blocked, deferred, held by another worktree) keeps its place. When the first item is refused the button tries the next, and a refusal takes nothing off the queue. `POST /api/hench/execute` accepts `queueOnly: true`, which passes `--queue-only`; without it `ndx work` behaves as before.
