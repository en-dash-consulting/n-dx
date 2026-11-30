---
"@n-dx/core": patch
---

`ndx start stop` and `ndx refresh` report permission failures and preserve PID and port files when a live server belongs to another user. A stale PID file whose process ID now belongs to another account's process (common on Windows after a crash or reboot) is still cleared, because that process is not the one listening on the recorded port. This holds when another `ndx start` has since taken the port, and when the file records no port at all.
