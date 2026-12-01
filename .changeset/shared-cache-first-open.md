---
"@n-dx/web": patch
---

Dashboard statistics no longer keep a stale answer when the data changed while the page's live-update connection was still opening.

The shared statistics cache now re-reads its sources on every connection open, the first included, not only on a reconnect. This costs one extra request per source on page load.
