---
id: "d59da569-c404-4f83-828d-75efcb43876d"
type: "task"
title: "Ask: turn a typed request into a confirmed, placed request"
slug: "ask-turn-a-typed-request-into-a"
summary: "Lets a user type what they want in one box and see it restated in plain terms to confirm, before any work starts."
description: "Enable the ask box on Home (journey flag on). Submitting opens the Ask page from the prototype: \"You said\", then n-dx's restatement as a title, a plain summary and done-when criteria, with Edit, Save as idea and Build now.\n\nServer side, reuse rex's existing smart-add path for drafting a change from natural language, through the web package's rex gateway; one model call per request. The result is a v2 change with one task. Save as idea leaves it open in Ideas.\n\nPlacement must not be the user's job. Place the change automatically using the rules' shortlist (the logic behind rex `place_change`): take the top match when it is strong and not tied; otherwise leave the change in the Inbox and still allow the build, recording that placement is pending. Never show the placement form in this flow. Where the top match is one product area, show \"This touches <area>\" as one line.\n\nAll PRD writes go through the store transaction path; see the concurrency contract in `CLAUDE.md`. A request typed while another write is in progress waits or reports a plain retry message, never a raw 409."
acceptanceCriteria:
  - "Typing a request and pressing Enter shows a restatement with a title, a summary and at least one done-when line"
  - "Save as idea creates one open change with one task and returns to Home with it under Ideas"
  - "A request with a strong, untied placement match is placed without user action; any other is left for placement and can still be built"
  - "The placement form never appears in this flow"
  - "A concurrent PRD write produces a plain retry message"
  - "Tests cover the draft, the automatic placement decision and the tied or weak case"
priority: "high"
tags:
  - "journey-redesign"
  - "web"
  - "rex"
---
