---
"@n-dx/web": patch
"@n-dx/rex": patch
---

Plan › Product areas has a `Scan code for areas` button that suggests product-map areas from the code.

A project with nowhere to place Inbox items can use it to get started.

The scan uses the SourceVision analysis when there is one (its area grouping, else its zones) and reads the package or source folders that hold source files when there is none; the button's info hover says to run an analysis first for the best areas. It makes no model call. It never suggests an area the map already has, and on an empty map it always suggests at least one. An area that only looks like one on the map is listed unticked, naming the area it resembles, for you to decide. A scan suggests at most ten areas and says how many it left for the next scan. Each area is added with one starting capability, because a change is placed on a capability or constraint, never on an area alone.

The empty states on Plan › Product areas and in placement mode, the placement refusals that mean nowhere fits, and the placement step of `Take the tour` now name the button. A failed scan leaves the product map unchanged. A v1 PRD is refused with a message to migrate first.
