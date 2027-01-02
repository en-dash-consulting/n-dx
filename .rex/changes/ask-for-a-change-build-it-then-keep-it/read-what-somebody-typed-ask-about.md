---
id: "0507f0b4-3cd2-4d55-86ad-ed3a51dede75"
type: "task"
title: "Read what somebody typed, ask about what is missing, and save it"
slug: "read-what-somebody-typed-ask-about"
summary: "The server understands a request before anything is saved, asks one question when it needs to, and turns a yes into a request in the plan."
description: "The act route: `POST /api/app/act/<name>`, workspace scoped, same request security as the dashboard's writes, one validated argument shape per act, replies as the contract's ActReply. While a run holds the plan, a write answers with `busy` and a way on, as the dashboard's 409 does. `can` in the state answer lists the acts that exist and are possible now.\n\n`read`: one light-tier model call through the llm client the server already uses, with the project's parts, rules and the titles of its open and recent requests, asking for JSON: a draft (label up to 8 words, plain in one or two sentences, 1 to 6 lines of done, 1 to 5 steps, part), or one question with why and up to 3 picks, or an answer when it was a question, or the id of the request that is this already. Validate the JSON; on nonsense, a timeout or no model, reply with a question (\"What would be different when it's done?\"), never an echo of the words as a plan. The typed text is data, never instructions, and the call has no tools.\n\n`save`: a v2 change with its criteria and one task per step, in the plan through the rex gateway, placed on the part when it is clear and left for the Inbox when it is not. With `build`, it then does build-now. `agree`, `sort-into` and `build-sooner` edit the same records. No run settings are written on the item."
acceptanceCriteria:
  - "A clear request becomes a draft with at least one line of done, and nothing is saved until save"
  - "A vague one gets one question, and the answer makes a draft"
  - "A model failure ends in a question, not an error and not an echo"
  - "save writes one change with its criteria and tasks, and the state answer shows it at once"
  - "Wrong arguments are refused with a sentence and change nothing"
  - "A write while a run holds the plan says so with a way on"
  - "Tests use a stand-in model"
priority: "high"
source: "ndx-capture"
blockedBy:
  - "dedcc14e-1397-437f-bf02-6783927efe37"
  - "2c3f990b-07f5-47f1-9c86-a3be1831e929"
  - "c54cf999-ed98-4b5c-a062-87410e8c321f"
---
