---
"@n-dx/core": patch
---

`ndx start --here --background` names the port the new dashboard really uses when it moves past another project's dashboard.

Before, it could name a port that another process took before the server started, while the URL below it named the right one. The line is now printed once the server is listening. If the server fails to start, the output still says why it moved. The warning about a taken port no longer calls a port `ndx` picked itself the requested one.
