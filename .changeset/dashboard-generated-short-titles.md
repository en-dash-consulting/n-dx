---
"@n-dx/web": patch
---

Items you add or retitle from the dashboard now get a generated short title when the title runs past ten words; Settings › Workflow › PRD has a **Short titles** switch (`rex.generateShortTitles`).

Action needed: to stop the dashboard from calling a model for short titles, set **Short titles** to Off, or run `ndx config rex.generateShortTitles false .`.

Quick Add, the add forms in the tree and the detail panel, accepted proposals on a v2 project and a title edit in the detail panel all answer as before; rex writes the short title afterwards with one light-tier call and open pages refresh when it lands. Quick Add's preview drafts it in the call that drafts the summary, so its accept makes no second call. A title edit removes the stored short title unless the same save sets one. With no vendor configured or a failed call the item simply shows its title. `GET` and `PUT /api/rex/settings` carry `generateShortTitles`; the switch saves to `.n-dx.json`.
