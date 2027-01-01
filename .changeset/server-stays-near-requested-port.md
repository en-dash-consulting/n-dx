---
"@n-dx/web": patch
---

`ndx start --here` with a taken port outside 3117–3200 starts the dashboard on a free port just above it, not on a random one.

The server tries the 83 ports above the requested one, never past 65535, and takes a random free port only when all of them are taken.
