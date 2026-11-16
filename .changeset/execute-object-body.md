---
"@n-dx/web": patch
---

The dashboard execute API and its preflight check return HTTP 400 for non-object JSON bodies instead of leaving requests unanswered.
