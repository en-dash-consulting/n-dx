---
id: "01b0cdbf-739a-449c-9458-d8c63068dc5f"
type: "change"
title: "Fix the five usage and cost problems found in review of the Claude token count change"
slug: "fix-the-five-usage-and-cost-problems"
shortTitle: "Fix usage costs found in review"
summary: "A review found one place where costs disagree when the reviewer uses a different model, and four rare cases where a count or cost could come out wrong. This fixes them, so every screen shows the same cost for the same run."
intent: "Review of en-dash-consulting/n-dx#1301 reported five problems. All five were reproduced on commit 65f0b3884. The child tasks hold one each for the mixed-model pricing and for the four smaller bounds and fallbacks."
touches:
  - "5f775d38-468c-42a8-9c81-2a1ce800a983"
priority: "high"
discoveredFrom: {"item":"97d1c494-fc06-4d6f-ac39-a5ceb26bb290"}
tags:
  - "usage"
  - "cost"
source: "review: en-dash-consulting/n-dx#1301"
---
