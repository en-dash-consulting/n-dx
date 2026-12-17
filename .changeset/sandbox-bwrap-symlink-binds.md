---
"@n-dx/llm-client": patch
---

On Linux, a sandboxed agent command can no longer read files outside the sandbox through a symlink it planted at a protected path such as `.ndx/rex`, `.git/hooks` or `.hench/config.json`.

bubblewrap follows a bind's source on the host, so a protected path a command had replaced with a link to the home directory was mounted, on its next run, with the home directory's contents, credentials included. A protected path inside the project is now bound only when its real location is one the sandbox already grants (the project, the scratch directory or a read-only toolchain root) and no credential mask covers it; otherwise it is left unbound and the link points at nothing inside the sandbox. macOS Seatbelt checks the resolved path and was not affected.
