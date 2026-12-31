---
id: "bb9d4e92-14f2-4c0d-915d-36bb8f477cff"
type: "task"
title: "Count a problem several reviewers report once"
slug: "count-a-problem-several-reviewers"
summary: "When several reviewers find the same problem, screens show it once and say how many reviewers reported it."
description: "Reviewers work apart, so the same problem is often reported more than once. The first real task had two bugs and six findings, all \"fixed\", and every count said six. The fix session already works out which findings repeat; it only says so in prose.\n\n- **Fix session** (packages/hench/src/agent/analysis/quick-review.ts): its answer may carry `\"sameAs\": <number of the earlier finding this one repeats>`. Add that to the answer format in QUICK_FIX_PROMPT and to its line about two findings with the same problem, and change nothing else in the prompt. It is no longer the trials' prompt word for word, so correct its comment. readQuickFixAnswer reads it; a value that is not an earlier finding's number is ignored.\n- **Record**: an optional `sameAs: \"q1\"` on RunQuickReviewFinding. It always names a finding that has no `sameAs` itself, so chains are followed to the first one. Set only from the fix session's answer. Absent when no session ran or it did not say. Outcome and reason stay on every finding. Keep what the first answer said when a repair answers again.\n- **Terminal summary**: count problems, and say how many findings they came from when the two differ, as in \"2 problem(s) in 6 finding(s) from 3 of 3 reviewer(s): 2 fixed, ...\". Unchanged when nothing repeats. `hench review pending` lists a repeated problem once.\n- **Dashboard live run page** (packages/web/src/viewer/views/live-quick-review.ts and its model): counts and lists problems, with repeats under the finding they repeat and \"reported by N reviewers\", N being distinct reviewers. Do not present that as certainty. A `sameAs` naming no finding in the record reads as absent. When repeats of one problem have different outcomes, show each one's own.\n- **Start Working** (defaultsRunBlockOf in packages/web/src/viewer/components/prepare-task-model.ts): records `quickReview` only when it is on. A saved `false` outranks the project setting, so recording an \"off\" nobody chose would keep the step off for that task after the project turns it on. Saving from the Prepare task window still records an explicit off.\n\nThree small faults found while trying the live run page in a browser:\n\n- packages/web/tests/e2e-ui/live-quick-review.spec.ts writes its runs to `.hench/runs`, but the fixture project uses the current directory layout, so its runs are in `.ndx/hench/runs` and the page shows none. The spec fails in a real browser for that reason alone. Correct the path; the spec cannot run in this sandbox and will be run after the task.\n- The reason after a result sentence starts in lower case, as in \"No fix session ran. the tree held changes outside the PRD before the run\". Show its first letter as a capital, in the Review tab, the Summary tab and the \"After the run\" line. Leave the recorded text alone.\n- packages/hench/src/agent/lifecycle/cli-loop.ts: the progress line \"Quick review fix: claude fixing6 finding(s)\" lost a space before the number."
acceptanceCriteria:
  - "Six findings the fix session says are two problems are counted as two in the terminal summary and on the live run page, and all six stay in the record"
  - "A record without sameAs reads and counts as before"
  - "A sameAs that is not an earlier finding is ignored, and a chain ends at the first finding"
  - "Starting a task from the dashboard with quick review off leaves its saved settings without quickReview"
  - "The live quick review browser spec writes its runs where the fixture project keeps them"
  - "A reason shown after a result sentence starts with a capital letter, and the fix session's progress line has its space back"
  - "Patch changesets cover @n-dx/hench and @n-dx/web"
priority: "high"
tags:
  - "quick-review"
  - "pr-4"
blockedBy:
  - "3f7e2de9-f1fb-43a7-9c69-80542d6c666f"
---
