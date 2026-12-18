---
"@n-dx/web": patch
---

Dashboard and hub pages no longer log a Content Security Policy "invalid source" console error in current Chromium-based browsers.

The page policy's `connect-src` listed `ws://[::1]:*`. CSP has no syntax for a bracketed IPv6 host, so Chromium 160 rejects the entry on every page; it never matched anything, because the dashboard, the hub and their sidecars listen on 127.0.0.1 only. The entry is removed; live-feed WebSockets are unaffected.
