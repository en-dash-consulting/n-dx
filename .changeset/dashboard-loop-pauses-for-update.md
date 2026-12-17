---
"@n-dx/hench": patch
"@n-dx/web": patch
---

A dashboard `--loop`, `--iterations` or epic-by-epic run now finishes its current task and pauses while the hub holds new work for an update, then resumes where it stopped.

Between tasks, a run the hub's project server started reads the hub's hold file (`update-hold.json` in the per-user n-dx directory). While a hold is in force it stops before choosing the next task, says it stopped for an update and how many tasks are left, and exits cleanly. The dashboard records the run as paused, not failed or completed. Live lists it under "Paused for an update" and the job tray shows it paused. Once the hold is released, the hub puts it back at the head of its queue with the same options and mode, and the run resumes without repeating a finished task. Stop on a paused run removes it.

A run started from a terminal never reads the hold and is unaffected. A missing, expired or unreadable hold file means no hold.
