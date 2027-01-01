---
"@n-dx/web": patch
"@n-dx/llm-client": patch
---

Allowing a project's settings on `/app/trust`, in the early preview, now counts only for the settings the page showed. If they changed in the meantime, nothing is allowed and the page shows the new ones.

`POST /api/trust/accept` takes the `digest` that `GET /api/trust` gave and answers 409 when it is no longer the current one. Without a digest it works as before. In `@n-dx/llm-client`, `recordRepoTrust` takes `expectDigest` and throws `RepoTrustMovedError`.
