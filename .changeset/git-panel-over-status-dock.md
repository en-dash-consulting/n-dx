---
"@n-dx/web": patch
---

The dashboard's open uncommitted-files panel now paints over status-dock notices, so its commit message and Commit/Discard buttons stay clickable at phone width.

The panel lives in the bottom bar, whose stacking sat below the dock's, so a refresh, audit or polling notice covered the panel's lower part. While the panel is open the dock now drops just under the bar. The bar keeps its own place, so a zone slideout, the detail panel and their backdrops still cover the bar and the open panel.
