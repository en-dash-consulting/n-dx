---
"@n-dx/llm-client": patch
---

With `NDX_POSIX_FREEZE_KILL=1`, a timed-out command's child processes that started a process group of their own are now stopped too. Before, freezing and killing the command's group reported full success while such a child kept running. The process table is now read while the group is stopped, and a kill that could not read it, or read it without process state, is reported as unconfirmed so callers warn.
