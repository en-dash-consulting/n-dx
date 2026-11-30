---
"@n-dx/web": patch
---

A dashboard side panel's `Open ↗` now opens its view full-screen in a modal over the current page instead of leaving it; click outside or press Escape to close it.

Closing the modal leaves the page and the side panel exactly as they were and returns focus to `Open ↗`; focus stays inside the modal while it is open. The view's own page is still one click away through the modal's `Own page ↗`, and links straight to that page work as before.
