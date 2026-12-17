---
"@n-dx/web": patch
---

Test-only: the dashboard teardown test no longer leaves a `sourcevision analyze` process running after each run, and now fails if the analysis process outlives a killed server.

Its orphan-tree preload held the analysis open by swallowing `process.exit`, including the exit that analyze's own stop handler makes after the parent watchdog's SIGTERM. Exit now goes through once a stop signal arrives.
