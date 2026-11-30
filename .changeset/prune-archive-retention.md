---
"@n-dx/rex": patch
"@n-dx/web": patch
---

`rex prune` and the dashboard's prune action keep only the newest 100 archive batches in `archive.json`, the same limit the other archive writers use.
