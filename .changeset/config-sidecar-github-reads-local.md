---
"@n-dx/core": patch
---

`ndx config web.sidecarGithubReads` now writes `.n-dx.local.json`, where the dashboard's Settings › Project switch saves it, instead of the shared `.n-dx.json`.

A `true` in the shared file applies only once the repository is trusted, so the command did nothing in an untrusted checkout and committed the setting for every clone. A value already committed in `.n-dx.json` is the repository's own and stays; the local value overrides it.
