---
"@n-dx/web": patch
---

Retry on the dashboard's Shipped tile now works: it can be clicked and focused in the folded tile, and it loads the merge graph again.

Before, Retry sat under the tile preview's click shield and, when reached in the opened tile, only showed "Loading…" without requesting anything.
