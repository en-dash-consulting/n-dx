---
"@n-dx/web": patch
---

Internal: polling `GET /api/app/state` on an unchanged project costs a few file checks instead of a full read of its plan.

The server keeps each group of records in memory, one per workspace, until the files it was read from change. It forgets them when it stops serving the workspace.
