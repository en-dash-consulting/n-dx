---
"@n-dx/core": patch
---

`ndx config --help` now lists the Codex preflight error codes, `NDX_CODEX_PREFLIGHT_AUTH_FAILED` and `NDX_CODEX_PREFLIGHT_NO_KEY`, with what each means.

It also lists `NDX_GOOGLE_PREFLIGHT_FAILED`, the Google fallback code, and a test now fails when a preflight code `config.js` emits is missing from the help.
