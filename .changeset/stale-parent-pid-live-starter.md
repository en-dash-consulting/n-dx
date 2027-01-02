---
"@n-dx/core": patch
"@n-dx/llm-client": patch
"@n-dx/web": patch
---

`ndx` commands and the dashboard server no longer stop at startup when they inherit an `NDX_PARENT_PID` naming a finished process while the program that started them is still running.

This happened only to a process started with a Node IPC channel, such as through `fork()`. An open channel now proves the real starter may be alive, so the stale pid is ignored and only the channel closing stops the process. A process with such a channel whose starter died while it was still loading still stops itself and its children if the starter's pid no longer answers. If the pid still answers, it stops only when the starter also marked the channel as its own in `NDX_PARENT_CHANNEL`.
