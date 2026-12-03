---
"@n-dx/web": patch
---

Dashboard stage pages no longer scroll sideways on a phone-width screen; the bottom bar controls and the `Live` tab stay on screen.

Below 560px the Commands button keeps its glyph and caret and drops its label (its name stays as its `aria-label`), the bottom bar's spacing tightens, `Live` stays pinned at the end of the tab strip while the stage tabs scroll beneath it, and the Plan page actions and the Tune merge-graph controls wrap instead of running past the edge.
