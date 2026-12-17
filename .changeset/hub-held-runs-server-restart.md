---
"@n-dx/web": patch
---

A loop paused for an update whose project server restarts now shows in the hub queue's dropped list, saying the restart lost it, instead of vanishing as if stopped.

Paused runs live only in the project server's memory, so a restart still loses them; it is now reported. `POST /api/hench/execute/held/take` and a refused resume name the server process (`instance`), and the hub tells a restart from a Stop by it. Hub-scope Sidecar turns also count as live work now, so the hub does not read quiet and stop for an update while a turn is in flight.
