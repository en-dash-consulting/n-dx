---
"@n-dx/llm-client": patch
---

With `NDX_POSIX_FREEZE_KILL=1`, a timed-out command's child processes that started a process group of their own are now stopped too, including any such child starts while the kill waits for the others to stop. Before, freezing and killing the command's group reported full success while such a child kept running. The process table is read again until one read finds nothing new and shows every process stopped. A kill that could not read the table, read it without process state, or ran out of time before that read is reported as unconfirmed, so callers warn.
