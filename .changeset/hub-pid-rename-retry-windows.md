---
"@n-dx/web": patch
---

On Windows, `ndx start` no longer leaves the hub port unserved when another program, such as a virus scanner, has `hub.pid` open while a new hub starts.

Before, replacing an older hub could stop the old one and then fail to start the new one, sometimes twice in a row ("the new one did not start after a second try"). The same problem could end a hub that was already running, when it saved `hub.json`.

The cause is that Windows refuses to replace a file another process has open. Virus scanners and the search indexer open freshly written files, and `ndx start` itself reads `hub.pid` while it waits for the new hub. The hub now retries a refused write of `hub.pid` or `hub.json` for about 5 seconds. Other platforms are unchanged.
