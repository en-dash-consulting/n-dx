---
"@n-dx/llm-client": patch
"@n-dx/hench": patch
"@n-dx/web": patch
---

Internal: when the Claude CLI says how much of the plan's week is used, the run record keeps it as `planUsage`, and `GET /api/app/state` sends the newest figure as Claude's share until that week ends.

Claude says it only now and then, in a line of the stream hench already reads. Nothing is started or asked for it. Limits for one model and for overage are not kept.
