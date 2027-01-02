---
"@n-dx/web": patch
---

`ndx start --here` starts the dashboard on another port when its port is taken just before the server listens, instead of failing with "became unavailable during startup".

Several dashboards started together were likely to collide this way. The server now chooses again, up to 10 times, and fails only when every port it tried was taken. The "is in use" line, the port file and `/api/status` name the port it really got.
