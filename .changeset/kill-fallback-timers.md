---
"@n-dx/llm-client": patch
---

`killWithFallback` clears its grace and escalation timers as soon as the child exits, so a caller's process is no longer held open for the rest of the grace period.
