---
id: "983f1932-9542-4796-bbb7-b27b1dbfb7da"
type: "change"
title: "Close the two bubblewrap link holes left after the sandbox review"
slug: "close-the-two-bubblewrap-link-holes"
shortTitle: "Remaining bubblewrap link holes"
summary: "On Linux, a command an agent runs could still read hidden project settings and some credentials through a link it planted. This closes both routes and makes the sandbox's own tests run on machines with no Go folder."
intent: "Follow-up to the sandbox review change e986823b, whose fix 9f7a89623 for task 5ba92270 left two cases open. Write-up: https://github.com/en-dash-consulting/n-dx/pull/1232#issuecomment-7817215884"
acceptanceCriteria:
  - "Every task under this change is completed"
  - "The llm-client suite passes with no test skipped or weakened"
touches:
  - "dde6d1c4-a1bd-4dfe-9af8-0ec057addf16"
priority: "critical"
discoveredFrom: {"item":"e986823b-972a-423b-8886-11bc7b7b98e7"}
tags:
  - "ndx-adversarial-review"
source: "ndx-adversarial-review"
---
