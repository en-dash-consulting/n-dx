---
"@n-dx/web": patch
---

Escape on the dashboard closes only the topmost layer: a Reorganize or Restore slide-out, a delete confirmation or a zone slide-out opened in a side panel or full-screen tile closes alone, and so do the detail panel opened beside a full-screen tile and a Ready to run row menu.

The next Escape closes the panel or tile under it. A node selected on the merge graph is a layer too, so with the Guide, Settings or the Commands sheet open over it, Escape closes that overlay first and clears the selection on the next press. Before, one Escape closed every open layer at once, so a Reorganize selection that had not been applied was lost with its side panel.
