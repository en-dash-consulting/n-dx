---
id: "0cb8e81a-9eae-42e6-820d-f5c5aff225bc"
type: "task"
title: "Document that a queued task runs before the branch's work set"
slug: "document-that-a-queued-task-runs"
shortTitle: "Document the run queue exception to work sets"
summary: "The docs say unattended runs pick only from a branch's own tasks, but a task queued from the dashboard still runs first. Say so in the guide and the --any help, so people check the queue before leaving a run unattended."
description: "Review thread on docs/guide/commands.md:227. With only A assigned to the branch and B queued from the dashboard, `ndx work --loop` can still take B first: runOne (packages/hench/src/cli/commands/run.ts, near line 1683) takes the planned run queue before branch selection and passes the queued id as an explicit task. The PR defers narrowing the queue to the set. Document the exception in the \"Branch work sets\" paragraph of docs/guide/commands.md, and in the `--any` help in packages/core/help.js and packages/hench/src/cli/help.ts. State that items on the run queue are taken before the work set narrows selection, the way an explicit --task bypasses it, so check the queue (or use --queue-only deliberately) before unattended work. Mention that --mine, --tags and --epic already skip the queue only if the docs say so elsewhere; describe current behaviour exactly as the code does it. Documentation and help text only: no behaviour change. Keep the help tests and the docs tests (tests/e2e/docs-command-refs.test.js and any help snapshot) passing, and stay inside the AGENTS.md size budget if any instruction file changes."
acceptanceCriteria:
  - "commands.md 'Branch work sets' says queued tasks run before the work set applies, matching run.ts"
  - "Both --any help strings (packages/core/help.js and packages/hench/src/cli/help.ts) carry the same exception"
  - "No behaviour change; help and docs tests pass"
priority: "high"
---
