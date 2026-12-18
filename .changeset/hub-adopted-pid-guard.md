---
"@n-dx/web": patch
---

The `ndx start` hub no longer stops a process it cannot prove is the dashboard server it adopted, and stops nothing at all once it has shut down.

On restart the hub adopts the project servers an earlier hub left running, by the pid saved in its registry. Before, when an adopted server stopped answering, the hub sent SIGTERM and then SIGKILL to that pid with no further check, so a pid the system had since reused for an unrelated program was killed. A health check already under way when the hub shut down could also still stop and respawn a server after shutdown had finished. That is how a test's hub killed its own test runner in CI.

The hub now adopts a server only when it answers for that project's directory, and will stop it only when the server itself reports the saved pid as its own. It also records each adopted process's identity and checks it again before each signal: the start time on Linux, the start time from PowerShell on Windows, and on macOS the start time from `ps` together with the process group, command, working directory and executable that `lsof` reports. A pid whose identity has changed or cannot be read is forgotten without a signal, and the hub never signals its own pid. When the hub cannot stop an old server it was asked to replace, that server keeps running beside the new one, and the hub logs it. Shutting the hub down cancels any health check in flight and waits for it to finish. A shutdown that leaves project servers running for the next hub still stops a server that has not finished starting, so the next hub does not start a second one beside it.
