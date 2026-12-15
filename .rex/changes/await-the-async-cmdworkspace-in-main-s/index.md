---
id: "1fbf4c54-4bbd-4e83-b74e-a4437e6724c0"
type: "change"
title: "Await the async cmdWorkspace in main's workspace-aggregate tests"
slug: "await-the-async-cmdworkspace-in-main-s"
summary: "This change made the workspace command asynchronous, so six sourcevision tests that expect it to refuse now finish before it does and fail. Wait for the command in those tests."
intent: "After rebasing onto the #1114 fix, 6 tests in 'workspace members outside the project root' (packages/sourcevision/tests/unit/analyzers/workspace-aggregate.test.ts) fail with 'expected undefined to be an instance of Error' or 'expected [Function] to throw an error'. This change turned cmdWorkspace into async function cmdWorkspace(args: string[]): Promise<void>, but those tests (added on main) call it synchronously: they wrap it in expect(() => ...).toThrow(), or read a thrown error through a sync helper such as aggregateWith, or call it without awaiting. The CLIErrors are thrown as unhandled rejections instead. Make each call await cmdWorkspace (await expect(...).rejects.toThrow(...), async helpers, async test bodies), keeping every expected message and assertion. Do not change packages/sourcevision/src."
acceptanceCriteria:
  - "All tests in packages/sourcevision/tests/unit/analyzers/workspace-aggregate.test.ts pass with no unhandled rejection reported"
  - "Every expected error message and assertion in that file is unchanged; only how cmdWorkspace is called and awaited changes"
  - "No file under packages/sourcevision/src changes"
touches:
  - "b9d3a37a-9227-4a10-87ba-de286cec7fac"
priority: "high"
source: "ndx-adversarial-review"
---
