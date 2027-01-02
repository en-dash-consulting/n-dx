---
"@n-dx/hench": patch
---

`ndx work --keep-unsaved` also refuses a copy of a file git ignores that the build staged and then deleted or wrote over in the folder.

The build fails and names the copy and the file it was made from, as it does for a copy that is still in the folder.
