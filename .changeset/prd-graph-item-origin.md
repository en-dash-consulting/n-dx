---
"@n-dx/web": patch
---

Clicking a PRD item in the PRD Graph shows the commit that introduced it, with its author and co-authors, on v2 and v1 PRDs.

The graph now sends each item's own file path, and `/api/prd-origin` takes that path. Before, the path was never sent, and the route only looked under `prd_tree/`, so the section was always empty. The route refuses a path that is not a Markdown file inside the rex directory.

An item that had no commit yet is looked up again the next time the PRD Graph loads, so once the commit that adds it lands (an `ndx work` run commits its PRD changes) the panel shows it without a server restart.
