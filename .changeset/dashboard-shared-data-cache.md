---
"@n-dx/web": patch
---

The dashboard's statistics (Rex dashboard, Work's Statistics, the Tune tiles' outcomes and spend) now share one cached read per data source, so switching pages no longer reloads unchanged numbers.

Readers mounted together make one request and one poll. A cached answer is kept after its page closes and reused on return while the live-update connection is open; it is dropped when a PRD or run change is announced over that connection, when the connection reconnects, or on an explicit refresh. With no live connection, each page reads afresh as before.
