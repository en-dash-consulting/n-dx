---
"@n-dx/rex": patch
---

`@n-dx/rex` exports `rexDirHoldsPrd`, which says whether a rex folder holds a PRD in either layout.

It checks for `product/`, `prd_tree/`, `prd.md` or `prd.json`. The dashboard uses it to tell a project with no PRD apart from one still on v1.
