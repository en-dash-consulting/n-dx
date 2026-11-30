---
"@n-dx/llm-client": patch
"@n-dx/hench": patch
"@n-dx/web": patch
"@n-dx/core": patch
---

On Windows, `ndx work`, the dashboard's CLI check and `ndx ci` no longer run a `claude`, `codex` or `pnpm` committed in the project in place of the one on PATH.

Windows looks in the working directory before PATH when it runs a bare command name. Vendor CLI spawns and the dashboard's `--version` probe now resolve the name from absolute PATH entries outside the project first; when none matches, the CLI is reported as not found rather than run from the project. The Codex model list and the Codex scratch-environment check start `codex app-server` the same way. The `cmd.exe` that launches a vendor CLI is run from the Windows system directory, not looked up in the project, and runs with `NoDefaultCurrentDirectoryInExePath` set, so the `node` an npm-installed `claude` or `codex` starts also comes from PATH. `ndx ci` runs `pnpm docs:build` with `NoDefaultCurrentDirectoryInExePath` set so cmd.exe skips the checkout.
