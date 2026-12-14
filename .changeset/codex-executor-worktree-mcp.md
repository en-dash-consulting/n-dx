---
"@n-dx/hench": patch
"@n-dx/llm-client": patch
---

`n-dx work` binds Codex executor and reviewer MCP tools to the assigned worktree and refuses unverified registrations before execution or continuation.

Use Codex CLI `0.167.0-alpha.3.2` or `0.178.0-alpha.5` through `llm.codex.cli_path`. Keep unsupported provider or managed policy configurations blocked. Leave organizational restrictions in place.

Fresh, resumed, forked and retried executors revalidate the per-run binding, native layers and separate requirements response. Execution ignores mutable user/project registrations, including names added after validation, and receives only the admitted configuration and assigned MCP servers. Original login storage and supported model/provider and confinement settings remain in place. Shared auth and configuration files stay unchanged. The isolated session omits recognized Desktop UI preferences and the standard Computer Use turn notification. It preserves an explicit Boolean `js_repl` flag.

Nonempty or unknown managed policy, native profiles, hooks and unsupported provider credentials or settings refuse before execution rather than being silently dropped. Fresh self and pair reviewers use the same assigned worktree. If a binding disappears before a required review or its continuation, the run cannot complete. Claude pinning is unchanged.

A fresh Codex review must report a session identity distinct from the executor before its report is accepted or continued. Accepted reviews retain that identity in the run record. Missing or reused identities keep mandatory review blocked.
