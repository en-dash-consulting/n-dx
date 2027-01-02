---
"@n-dx/web": patch
---

When `ndx start --here` loses its port outside 3117–3200 after choosing it, the dashboard starts on a free port just above it, not on a random one.

`ndx` already moved to a nearby port when another project's dashboard or the hub held the requested one. This covers a port that is taken after that check. The server tries the 83 ports above, never past 65535, and takes a random free port only when all of them are taken. It skips ports that browsers refuse to open, such as 6000, unless you ask for one.
