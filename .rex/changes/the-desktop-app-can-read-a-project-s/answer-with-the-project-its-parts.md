---
id: "dedcc14e-1397-437f-bf02-6783927efe37"
type: "task"
title: "Answer with the project, its parts, rules and requests from the plan"
slug: "answer-with-the-project-its-parts"
summary: "The first half of what the new pages read: what the project is, what it does part by part, and everything asked for."
description: "Write the contract, `packages/web/src/shared/app-contract.ts`: the answer's kinds and fields, its edges, its `gaps`, and the acts with what each takes and answers. Add `packages/web/src/server/app/` with one route module for `GET /api/app/state` (registered beside the other project routes, workspace scoped, behind the same request security) and pure composer functions, one file per group of kinds.\n\nFrom the v2 plan, through the web package's rex gateway and the parsed PRD the server already caches: `project`, `part` (areas, only ones that are live), `ability` (capabilities, works / building / planned), `rule` (constraints), `request` (changes) and `step` (tasks), with the edges the prototype's `src/domain/schema.ts` declares (about, after, adds, ability-of, rule-of, step-of). A request's stage: an open change with no agreed finish line is `idea`; one with a finish line is `ready`; the next task takes building, trying and kept from runs, so until then a closed change is `kept`. `question` only when the record holds one. `holder` is the assignee when that is not the current git user. `done` is the acceptance criteria. Titles use the short title when there is one, `plain` the summary. Order pending requests as the queue would run them.\n\nThis repository has about 2,000 changes: send every open one, the 200 most recently closed, and the number left out in `more`. The ETag is a hash of the answer without `now`; honour If-None-Match. `can` is empty until acts exist. A v1 plan answers with a gap in plain words, not an error."
acceptanceCriteria:
  - "The answer for a fixture v2 project holds its areas, capabilities, constraints, changes and tasks as the contract's kinds with their edges"
  - "Every closed change beyond the newest 200 is counted in more and left out"
  - "A second request with the ETag is answered 304 while nothing changed, and 200 after a task's status changes"
  - "A project with no plan, a v1 plan or an empty plan answers 200 with a gap that says so in one plain sentence"
  - "The composers are pure functions with unit tests, and the route has an integration test"
  - "A patch changeset for @n-dx/web"
priority: "high"
source: "ndx-capture"
---
