---
"@n-dx/core": patch
---

`ndx start --here --background` says which port and PID the dashboard runs on when it cannot write its PID file.

The command still fails with the write error. Before, that error was all it printed, although the server was already running and `ndx start stop` could not find it.
