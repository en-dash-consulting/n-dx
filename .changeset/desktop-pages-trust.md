---
"@n-dx/web": patch
---

The early preview at `/app/` now has a page, `/app/trust`, that says what a project may do beyond the normal settings, and allows it when you press its button.

- Each wider setting is one plain sentence, the most serious first, with the project's own values behind "Details". One the page has no words for is still listed.
- Opening the page allows nothing. If the settings changed while you were reading, the new ones are shown.
- The same page can name the settings files that changed since the last build and accept those. Until your project's server can say which changed, the page says that isn't known.

No build can be started from the preview yet, so nothing leads to this page for now.
