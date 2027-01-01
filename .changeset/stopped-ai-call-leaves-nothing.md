---
"@n-dx/llm-client": patch
---

A Claude or Codex call that is stopped or reaches its time limit no longer leaves the AI running when the script that started it ends first.

That is the usual case on Windows, where npm starts both through `cmd.exe`. The AI's whole process tree is now stopped at once, and by force after two seconds. Ctrl-C in a terminal still reaches it. A Claude call that was stopped just before its time limit now says it was stopped, not that it ran out of time.
