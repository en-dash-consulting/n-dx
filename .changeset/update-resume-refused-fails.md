---
"@n-dx/web": patch
---

A run paused for an update that cannot resume afterwards now shows as failed on Live, with the reason, instead of staying paused for ever.

This covers a resume the project server refuses (new executions paused, setup missing, no PRD) and one whose process cannot start.
