---
"@n-dx/web": patch
"@n-dx/hench": patch
"@n-dx/llm-client": patch
---

A dashboard run is shown paused for an update only when it actually stopped for one, never because the agent's output contained the outcome text.

A run that stops between tasks for the hub's update hold now records that in a file of its own, which only dashboard and epic-by-epic runs are given, instead of a line on stdout. Agent text and tool output go to stdout, so a line there could make a finished single run come back as a `--loop` after the update. A single run is never paused, and a run of a fixed count resumes with no more tasks than it asked for.
