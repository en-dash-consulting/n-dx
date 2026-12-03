---
"@n-dx/rex": patch
---

`rex validate` and `rex report` warn about open items that share a shown name, naming each item, and MCP `health` lists them under `sharedNames`.

The write paths refuse a duplicate name, but one can still arrive with no check: two branches that each give a different item the same short title and then merge, `rex import-bundle`, or a hand edit of the Markdown. The new "unique open names" check is a warning, so it does not fail CI; the fix is a different short title on all but one of the items.
