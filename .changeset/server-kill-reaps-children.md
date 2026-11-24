---
"@n-dx/web": patch
"@n-dx/core": patch
"@n-dx/sourcevision": patch
"@n-dx/llm-client": patch
---

Stopping or killing the dashboard now stops the `ndx work`, `sv analyze` and self-heal runs it started, including a vendor CLI or test runner they ran through a shell.

Graceful shutdown (Ctrl-C, SIGTERM on POSIX) now ends every child's whole process tree, and now covers the job-tray jobs (sv analyze, self-heal, refresh, CI) as well as task runs. A server killed outright, which on Windows is every external kill, runs no shutdown: the `ndx` and `sourcevision` CLIs it spawned now watch its pid (`NDX_PARENT_PID`) and stop their own tree within a second of it going. Before, on Windows, a vendor CLI behind an npm `.cmd` shim kept running and calling the vendor after the dashboard was gone.
