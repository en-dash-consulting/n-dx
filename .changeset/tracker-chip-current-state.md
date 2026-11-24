---
"@n-dx/web": patch
---

Tracker chips on Plan's Open changes rows (experimental, `web.sidecar`) now show the work item's current state with its age, read from the tracker on each sync tick.

Before, a chip showed only the state ndx last set, so it went stale when someone moved the item in the tracker, and a change linked by hand read "state unknown" for good. Each tick now reads the state of the open changes' linked work items with the profile's read tool, at most `trackerSync.stateReadsPerTick` (default 10, 0 to 100) per tick, oldest read first, and keeps each with the time it was read. Loading the rows reads only that cache and never calls the tracker; a state ndx set after the last read is shown as "set by ndx" until the next read.
