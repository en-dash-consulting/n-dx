---
"@n-dx/web": patch
---

On macOS, stopping a project in the hub now really stops a server the hub took over from an earlier hub, instead of reporting it stopped while it keeps running.

The hub checks that a process is still the server it adopted before it signals it. On macOS that check compared every file mapped into the process, and Node can map more files on its first outgoing request, such as a local model check, the LLM connection test or a tracker sign-in. The hub then took its own server for another process, forgot it, and could later start a second server beside it.

The check now uses only the start time, process group, command name and working directory. A process whose working directory cannot be read counts as unidentified, so the hub keeps its record and does not signal it.
