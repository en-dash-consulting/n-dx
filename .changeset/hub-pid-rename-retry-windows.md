---
"@n-dx/web": patch
---

On Windows, `ndx start` replacing an older hub no longer leaves the hub port unserved when another process reads `hub.pid` as the new hub writes it.

Windows refuses a rename over a file another process has open, with EPERM. The hub writes `hub.pid` and `hub.json` through a temp file and a rename, and the `ndx start` that spawns a hub reads `hub.pid` every 200ms until the hub answers; virus scanners and the search indexer open freshly written files as well. A refused rename ended the new hub as it started, after the older hub had been stopped, and the retry could fail the same way ("the new one did not start after a second try"). The same refusal during a later save of `hub.json` could end a running hub. Both writes now retry a rename refused with EPERM, EACCES or EBUSY, for about 5 seconds, on Windows only.
