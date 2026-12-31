---
"@n-dx/sourcevision": patch
---

`ndx analyze` now removes `.sourcevision/zones/` folders, nested sub-zone folders included, for zones the scan no longer finds, so a retired zone no longer reads as current.

Before, a top-level folder survived whenever any sub-zone anywhere shared its name, and folders below the top level were never checked. Pruning now runs level by level: a folder stays only when a zone at that level writes to it, and a zone with no sub-zones keeps no `zones/` folder. A linked folder (symlink or junction) under `.sourcevision/zones/` is never read, removed or written through: analyze leaves it in place and warns with its path.
