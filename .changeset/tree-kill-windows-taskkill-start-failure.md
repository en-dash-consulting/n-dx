---
"@n-dx/llm-client": patch
---

On Windows, stopping a command now reports an incomplete kill when `taskkill` could not start, instead of counting it as success.

Node reports a missing or refused `taskkill` (ENOENT, EACCES, …) as an `error` event followed by `close`. That `close` used to overwrite the failure, so only the command itself was stopped while the kill claimed the whole tree. The first of the two events now decides, and the warning names the `taskkill` command and the error code.
