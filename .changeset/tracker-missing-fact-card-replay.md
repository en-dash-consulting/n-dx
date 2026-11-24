---
"@n-dx/web": patch
---

Tracker sync (experimental, `web.sidecar`) now makes a move that waited on a missing fact once you supply it in `trackerSync` settings, on the next sync tick.

Before, a move card naming a missing reviewer or delivery note settled its event, so adding a `trackerSync.reviewers` entry afterwards never moved the work item. The card now carries its event and each tick plans it again while the card waits; the move is made once and its result closes the card. Approving the card with the fact typed into its form still works the same way. A card that sync has since moved past (for example, the PR merged and the item moved on while a review card waited) is not replayed, so supplying its fact late never moves the item back; it waits for you to approve or dismiss it.
