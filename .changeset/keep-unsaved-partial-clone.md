---
"@n-dx/hench": patch
---

`ndx work --keep-unsaved` is no longer slow, or refused, in a clone without its old files when the build brings back an old version of a file.

In a clone made with `git clone --filter=blob:none`, git fetched old files commit by commit to answer one question, and the build failed when that took too long or nobody answered at the origin. It now answers from what the clone has.
