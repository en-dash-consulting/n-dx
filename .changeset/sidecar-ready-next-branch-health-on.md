---
"@n-dx/web": patch
---

The dashboard's Sidecar drawer, Live's Ready next and the Workspaces branch health strip are now on by default (`web.sidecar`, `hench.readyNext`, `git.branchHealth`).

Action needed: to keep one off, store `false` for it under `features` in `.n-dx.json` (for example `{ "features": { "web": { "sidecar": false } } }`) or switch it off in Settings › Project. A feature stored off stays hidden and its routes still answer 403.

Every Sidecar lens opens with nothing stored, since Guide and Diagnose branch wait on the other two. `web.sidecarGithubReads` stays off, so branch health asks `gh` only once you turn it on. A static export still shows none of the three. A toggle now reads off until the server has answered, so a feature stored off neither flashes nor sends a request its routes would refuse.
