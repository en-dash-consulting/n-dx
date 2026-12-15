---
"@n-dx/hench": patch
---

`ndx work --plan-queue --format=json` on a branch whose work set is blocked now prints a `blocked` field listing each open unit with its reasons, the same shape `rex next --format=json` uses, and exits 1, as the text output already did. A finished set still exits 0 and carries a `message` saying it is finished.
