---
id: "65c8779f-7447-4ca5-a44a-6948aaa4a665"
type: "change"
title: "Update main's workspace-aggregate tests to sv workspace's args-only cmdWorkspace"
slug: "update-main-s-workspace-aggregate"
summary: "After the rebase, eight sourcevision tests that main added still call the workspace command the old way and fail. Pass the project folder the new way so they test what they meant to."
intent: "Main added a 'workspace members outside the project root' block (8 tests) to packages/sourcevision/tests/unit/analyzers/workspace-aggregate.test.ts that calls cmdWorkspace(proj, args). This change (task 'Stop sv workspace from taking a flag's value as its root') made it cmdWorkspace(args: string[]), with the root as the one remaining positional or --root=<dir>, so the string proj is spread as args and each test fails with 'More than one root directory given: \"/\" and \"v\" ...'. Update every cmdWorkspace call in that file to pass the root inside args (for example cmdWorkspace([...args, proj]) or with --root=<proj>), keeping every assertion as written. Do not change packages/sourcevision/src."
acceptanceCriteria:
  - "All tests in packages/sourcevision/tests/unit/analyzers/workspace-aggregate.test.ts pass, including the 8 in 'workspace members outside the project root'"
  - "Every assertion in that block is unchanged; only the cmdWorkspace call sites change"
  - "No file under packages/sourcevision/src changes"
touches:
  - "92864e0c-5476-4771-b05a-e75b9859fd2e"
priority: "high"
source: "ndx-adversarial-review"
---
