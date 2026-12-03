---
"@n-dx/web": patch
"@n-dx/core": patch
"@n-dx/sourcevision": patch
"@n-dx/llm-client": patch
"@n-dx/hench": patch
---

Stopping or killing the dashboard now stops the runs and jobs it started, including a vendor CLI or test runner they ran through a shell.

Graceful shutdown (Ctrl-C, SIGTERM on POSIX) now ends every child's whole process tree, and now covers the job-tray jobs (sv analyze, self-heal, refresh, CI) as well as task runs. A server killed outright, which on Windows is every external kill, runs no shutdown: the `ndx`, `sourcevision` and `hench` CLIs it spawned (`ndx work`, `sv analyze`, self-heal, the `ndx ci`, `ndx refresh` and `ndx init` jobs, a Sidecar `ndx` command, and the epic-by-epic engine's `hench run --loop`) now hold an IPC channel to it, backed by a watch on its pid (`NDX_PARENT_PID`), and stop their own tree as soon as it goes, even when Windows has already given its pid to another process. Before, on Windows, a vendor CLI behind an npm `.cmd` shim kept running and calling the vendor after the dashboard was gone.
