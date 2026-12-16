---
"@n-dx/core": patch
"@n-dx/web": patch
---

`ndx hub stop --for-update` now refuses (exit 1) a hub it finds running but cannot identify, instead of reporting that no hub runs.

It exits 0 with nothing stopped only when no hub is there: no live recorded hub pid and the port free. A live recorded hub, or a port in use, that cannot be identified as this user's hub (for example with `lsof` missing) is refused, so the desktop app never installs under a running hub.

If a hub hands over for an update and its hold is then released or lapses without it stopping, it withdraws that hand-over before anything queued starts, so a later start on the same port does not run the same tasks again.

`GET /api/hub/live-work` reads `forwarding` both before and after asking the project servers, and is not quiet when either is above zero. A hub that fails to start because its port is taken no longer removes the running hub's `update-hold.json`.
