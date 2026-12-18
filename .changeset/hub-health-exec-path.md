---
"@n-dx/web": patch
---

`GET /api/hub/health` now also answers `execPath`, the executable the hub runs under, to a caller with the per-user token.

n-dx Desktop for macOS uses it to tell a hub running from inside the app from one started by your own `ndx`: only the first is paused and restarted when the app updates itself at a quiet moment. A browser session's health answer is unchanged.
