---
"@n-dx/llm-client": patch
"@n-dx/web": patch
---

Output tokens and cost shown for new Claude turns in the dashboard Sidecar are higher than before, because each turn's full output is now counted.

The Claude CLI puts only a placeholder output count on each message and the real one on its closing `result` line. The Sidecar ignored that line whenever a message had reported usage. The line now adds what the messages left out, which is mostly output tokens. A turn stopped before its `result` line still reports the usage of its messages.

Input and cache token counts are unchanged, and so are Codex sessions. The context ceiling is still measured from the last call of a turn. Turns already recorded keep their old, lower numbers, so totals that span the upgrade mix both.
