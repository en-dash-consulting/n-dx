---
"@n-dx/web": patch
---

Tracker sync (experimental, `web.sidecar`) now makes a move that waited on a missing fact once you supply it in `trackerSync` settings, on the next sync tick.

Before, a move card naming a missing reviewer or delivery note settled its event, so adding a `trackerSync.reviewers` entry afterwards never moved the work item. The card now carries its event and each tick plans it again while the card waits; the move is made once and its result closes the card. Approving the card with the fact typed into its form still works the same way. A stale card is not replayed, so supplying its fact late never moves the item back; it waits for you to approve or dismiss it. A card is stale once sync has moved past it (any later status event for the item in the activity log, whether sync made the call, logged it in dry-run or raised another card for it), once the work item's state as sync last read it differs from its state when the card was raised (so a person moving the item counts, even under a rule that is off), or once the card is more than 30 days old.
