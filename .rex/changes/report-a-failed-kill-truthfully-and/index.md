---
id: "54cac7c1-5347-4327-a766-b3109fa7f2a6"
type: "change"
title: "Report a failed kill truthfully, and give no waiver for leaked test work"
slug: "report-a-failed-kill-truthfully-and"
summary: "Review found two ways our tools could report the wrong thing: a command that ran could be called never started, and a badly behaved test could be quietly excused. This closes both."
intent: "Review of PR 1268 (2026-12-29), two comments, each confirmed against the code on 2026-12-30. Follow-up to fe478f68-aa48-40d2-9b20-ace716b8563c."
acceptanceCriteria:
  - "A command that started is never reported as never launched because stopping it failed"
  - "Work one test file leaves running never adds or widens a register row for any file"
touches:
  - "4d39b5b0-fd9d-45ad-a510-30551d185556"
priority: "high"
discoveredFrom: {"item":"fe478f68-aa48-40d2-9b20-ace716b8563c"}
tags:
  - "trust-in-ci"
source: "ndx-capture"
---
