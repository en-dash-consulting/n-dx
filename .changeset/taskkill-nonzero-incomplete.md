---
"@n-dx/llm-client": patch
"@n-dx/core": patch
---

On Windows, `ndx` now warns that the process tree may still be running when `taskkill` fails to stop a command.

A `taskkill /T /F` that exits non-zero while the command is still running means the tree walk failed, and the fallback targets only the direct child. `@n-dx/llm-client`'s `terminateProcessTree` now reports that kill as incomplete, naming taskkill and its exit code, and `ndx`'s own shutdown prints the same warning. A non-zero exit after the command had already exited is taskkill's usual "process not found" race and still counts as a complete kill.
