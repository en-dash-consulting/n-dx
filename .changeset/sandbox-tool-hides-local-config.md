---
"@n-dx/llm-client": patch
---

Commands an agent runs inside the OS sandbox can no longer read or change `.n-dx.local.json` on the legacy layout, matching `.ndx/config.local.json`, which was already hidden.

Action needed: if a test suite reads `.n-dx.local.json` from the project root, point it at a fixture instead; turning confinement off (`NDX_SANDBOX=off`, local or user config only) also lifts the restriction.

The file holds your machine-local settings, the sandbox setting among them, so a confined command must not be able to change it for later runs. On macOS the command cannot create the file either. On Linux the mask covers the file only when it exists, so a command can create a missing one; hench's config check removes it after the run and fails the run before the test gate.
