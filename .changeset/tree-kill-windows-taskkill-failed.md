---
"@n-dx/llm-client": patch
---

On Windows, stopping a command no longer reports success when `taskkill` could not run (missing, refused, or never reporting back). Only the command itself was stopped in that case, so processes it started may still be running; the kill is now reported as incomplete and the warning names the `taskkill` command and why it failed. A `taskkill` that ran but exited non-zero still counts as success. `TreeKillResult` carries a new `treeWalkFailed` flag.
