---
"@n-dx/web": patch
---

The Sidecar's Explain lens (experimental, off by default; enable with `web.sidecar`) on a constraint lists the changes that touch it and their trailer-commit evidence.

Trailer commits name tasks, not product nodes, so Explain on a constraint used to report no evidence for one that changes had worked on. It now reads evidence for each linked change and its tasks, as Explain on a capability does.
