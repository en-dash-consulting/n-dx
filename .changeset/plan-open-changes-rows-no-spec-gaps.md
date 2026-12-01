---
"@n-dx/web": patch
---

Rows in the Plan page's Open changes side panel show a one-line description and an action for their stage, and the **Specs to tighten** side panel is removed.

The description is the change's summary, else the first line of its intent; the action is **Review**, **Start work**, **Watch** or **Review & apply**. `GET /api/rex/changes/summary` no longer carries the `requirements` coverage Specs to tighten read; its open changes now carry `tags` and a short `description`.
