---
"@n-dx/web": patch
---

The duplicate-capture fix on the Workspaces branch-health strip no longer stages unrelated edits in the rex directory, such as `.rex/config.json`, into your merge.

Its staging step now names only the PRD roots the repair writes: `product/` and `changes/` on a v2 tree, `prd_tree/` on v1. A root the merged tree does not hold (a v2 tree with no `changes/` yet) is left out, since `git add` refuses the whole step when one path matches nothing.
