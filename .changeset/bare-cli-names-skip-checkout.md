---
"@n-dx/llm-client": patch
"@n-dx/hench": patch
"@n-dx/web": patch
"@n-dx/core": patch
---

On Windows, `ndx work`, the dashboard's CLI check and `ndx ci` no longer run a `claude`, `codex` or `pnpm` committed in the project in place of the one on PATH.

Windows looks in the working directory before PATH when it runs a bare command name. Vendor CLI spawns and the dashboard's `--version` probe now resolve the name from absolute PATH entries outside the project first; when none matches, the CLI is reported as not found rather than run from the project. This is now the default for every CLI n-dx launches through its Windows spawn helper, so Sidecar sessions, the `ndx pair` reviewer, `ndx init`'s and `ndx config`'s vendor checks, the Codex version, resume and fork checks, the Codex model list, the Codex scratch-environment check and the dashboard's run commands are covered too. Only reads of n-dx's own `rex`, which may be the project's dev dependency, still accept a PATH entry inside the project. The `cmd.exe` that launches a vendor CLI is run from the Windows system directory, not looked up in the project, and runs with `NoDefaultCurrentDirectoryInExePath` set, so the `node` an npm-installed `claude` or `codex` starts also comes from PATH. `ndx ci` runs `pnpm docs:build` with `NoDefaultCurrentDirectoryInExePath` set so cmd.exe skips the checkout.
