---
"@n-dx/web": patch
---

Run detail, Live's task page, the Sidecar's cards and search results name an item by its short title, with the full title as the tooltip; the Sidecar edit card sets and clears it.

Run detail takes the task's short title from the served PRD, as the run list already does, since a run record keeps only the title it started with. Live's task page is headed by it, the live bar shows the full title as its tooltip, and the ancestor line under a running card names each ancestor by its short title. Search finds an item by its short title and names its parents by theirs. The Sidecar's item-edit, status and link cards name the item by it, as does its "in progress" banner, the run-plan card's track rows carry the full title as their tooltip, and `propose_item_edit` takes `shortTitle` (an empty value removes it), refused like every other edit when an open item already shows that name.
