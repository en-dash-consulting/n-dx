---
"@n-dx/llm-client": patch
---

`ndx stop` and dashboard run termination clear shutdown timers promptly when a child exits, avoiding unnecessary process-exit delays.
