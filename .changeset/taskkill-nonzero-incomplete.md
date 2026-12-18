---
"@n-dx/llm-client": patch
"@n-dx/core": patch
---

On Windows, `ndx` now warns that processes may still be running when `taskkill` fails and only the stopped command itself could be killed.

A `taskkill /T /F` that exits non-zero while the command is still running means the tree walk failed, and only the direct child was stopped. `@n-dx/llm-client`'s `terminateProcessTree` now reports that kill as incomplete, naming taskkill and its exit code, and `ndx`'s own shutdown prints the same warning. A non-zero exit after the command had already exited is taskkill's usual "process not found" race and still counts as a complete kill.
