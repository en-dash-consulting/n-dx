---
"@n-dx/hench": patch
---

`hench unsaved put-back` keeps every staged version it takes the place of when a file has become a folder or the reverse, or leaves the file alone and says why.

The staged versions go under `replaced/` in the same copy, and `hench unsaved list` counts them.
