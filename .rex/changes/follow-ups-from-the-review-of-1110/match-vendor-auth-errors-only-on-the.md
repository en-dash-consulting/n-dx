---
id: "52141ef7-e241-4b66-b660-10a34846ddcf"
type: "task"
title: "Match vendor auth errors only on the vendor's own failure, not on any run error"
slug: "match-vendor-auth-errors-only-on-the"
description: "isAuthError now runs on the first line of every run.error, ahead of the test-gate, review and budget rules (run-verdict.ts:148; loop.ts:2353 matches the whole err.message). Its patterns are broad (\\b401\\b, \\b403\\b, /login\\b, re-authenticate, credentials…invalid), so 'Test gate failed: packages/login…' or 'Commit failed: … 403 …' classifies as vendor auth and the task is left pending as auth_error."
acceptanceCriteria:
  - "A test-gate, review, budget or commit failure whose text mentions login, 401 or 403 keeps its own verdict"
  - "A vendor CLI sign-in failure is still classified as auth"
priority: "low"
source: "ndx-adversarial-review"
---
