---
"@n-dx/llm-client": patch
"@n-dx/hench": patch
---

When `ps` is refused, as inside a macOS sandbox, stopping a command now still finds and stops child processes that started a process group of their own.

On Linux the process table is read from `/proc` first, with no subprocess, then `ps`. On macOS `ps` is tried first, then `/usr/sbin/lsof`, then `pgrep -P`. Under hench's own Seatbelt profile setuid `ps` cannot run and `pgrep` is refused too, because it needs the `com.apple.sysmond` service the profile does not grant. `lsof` works there. Windows is unchanged. A lookup that fails, prints nothing, or lists neither n-dx's own process nor the one being stopped counts as unread, never as "no children". `lsof` and `pgrep` report no process state, so a kill that used them is never reported as fully confirmed.
