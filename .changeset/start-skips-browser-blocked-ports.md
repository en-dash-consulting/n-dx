---
"@n-dx/core": patch
---

`ndx start --here` no longer moves the dashboard to a port that browsers refuse to open, such as 6000.

With port 5999 taken, it moved to 6000, and the link it printed failed in every browser. It now takes the next free port that browsers open, here 6001. A port you choose with `--port` or `web.port` is still used as given.
