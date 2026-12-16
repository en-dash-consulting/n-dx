---
"@n-dx/web": patch
---

Self-heal and Sidecar commands no longer stop after one task while the desktop app waits to update; only dashboard runs and epic-by-epic runs pause, and resume afterwards.

The project server takes the hub's hold file out of its own environment at startup and hands it only to the runs that resume where they stopped. Everything else it starts never sees the hold.
