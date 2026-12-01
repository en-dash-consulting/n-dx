---
"@n-dx/llm-client": patch
"@n-dx/hench": patch
"@n-dx/web": patch
"@n-dx/core": patch
---

On Windows, `ndx work`, the dashboard's CLI check and `ndx ci` no longer run a `claude`, `codex` or `pnpm` committed in the project in place of the one on PATH.

Windows looks in the working directory before PATH when it runs a bare command name. Vendor CLI spawns and the dashboard's `--version` probe now resolve the name from absolute PATH entries outside the project first; when none matches, the CLI is reported as not found rather than run from the project. This is now the default for every CLI n-dx launches through its Windows spawn helper, so Sidecar sessions, the `ndx pair` reviewer, `ndx init`'s and `ndx config`'s vendor checks, the Codex version, resume and fork checks, the Codex model list, the Codex scratch-environment check and the dashboard's run commands are covered too. Only reads of n-dx's own `rex`, which may be the project's dev dependency, still accept a PATH entry inside the project. The `cmd.exe` that launches a vendor CLI is run from the Windows system directory, not looked up in the project, and runs with `NoDefaultCurrentDirectoryInExePath` set, so the `node` an npm-installed `claude` or `codex` starts also comes from PATH. `ndx ci` runs `pnpm docs:build` with `NoDefaultCurrentDirectoryInExePath` set so cmd.exe skips the checkout.

On Windows the dashboard's CLI check now also finds a `claude` or `codex` installed through npm, which exists only as `claude.cmd` or `codex.cmd`, and reports its version where it used to say the CLI was not found. It tries the `.com`, `.exe`, `.bat` and `.cmd` extensions in `PATHEXT` order and runs the result through the same `cmd.exe` as `ndx work`; a shim committed in the project is still never used.
