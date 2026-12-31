---
"@n-dx/llm-client": patch
---

Internal: a session turn whose fork reports its parent's id, and a command stopped for passing `maxBuffer`, now return only after their process-tree kill has finished.

Before, both started the kill and returned when the CLI closed, so the kill could keep reading the process table after the caller moved on. The results are unchanged, except that a `maxBuffer` stop now carries `treeKill` like a timeout or abort stop. A timeout or abort that lands during that kill waits on it instead of starting a second one, and the call still reports the first reason it was stopped for, so a `maxBuffer` stop followed by an abort says its output was cut short.

If stopping a command fails (`kill` errors with `EPERM`, for example), the call still waits for the kill to end and reports the command as launched. Before, it returned at once and said the command had never started, and a second kill error was thrown as an uncaught exception.
