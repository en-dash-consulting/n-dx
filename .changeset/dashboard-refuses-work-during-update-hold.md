---
"@n-dx/web": patch
---

While the hub holds new work for an update, the dashboard refuses to start epic-by-epic runs, background commands and rex analysis, and says new work is paused for an update.

These starts do not pass through the hub's run queue, so the project server checks the hold itself and answers 503 with the message. It covers an epic-by-epic start or resume, `init`, `sv-analyze`, `recommend`, `self-heal`, `refresh`, `ci`, `reshape`, a Sidecar command start and `POST /api/rex/analyze`. They work again as soon as the hold is released or expires.
