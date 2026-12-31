---
id: "66d60e9f-3d1b-4317-8d6d-dfd2f012f2c0"
type: "task"
title: "A build commits and drops nothing of the person's unseen"
slug: "a-build-commits-and-drops-nothing-of"
summary: "Before n-dx saves anything it compares with the person's own files by what is in them, not only by name. Putting files back keeps newer staged versions, and a changed permission is set back."
description: "Starts from pull request 1289, after the task about the safety copy. In `packages/hench`.\n\n1. With only plan files unsaved, a pre-commit hook that runs `git add -f secret.env` put the ignored file into the commit \"commit planning changes\", and the run then said n-dx had not committed it. Always go through `commitPlanningBesideUnsaved` in `performPreRunCommitGateIfNeeded`. When the hook copies the content to another name, it stays in that commit and nothing is said: `settleOwnCommit` also compares the object ids of what was committed with the ignored files held and with the person's unsaved files. The person's hooks still run; amend right after, as now.\n2. An agent that copies an unsaved draft into a new file gets it committed on the current branch, with nothing said. On another branch it is caught. Let `refuseIgnored` (before staging) and `committed()` in `keep-unsaved-checks.ts` compare by content too. Decided: content of an ignored file is never committed, and the run says so. A copy of an unsaved draft is named in the output and in `unsavedTouched`, and the run stays completed. A file whose content was in git before the run is no copy, and neither is an empty file.\n3. `unsaved put-back` drops a newer staged version when a file has become a folder or the reverse, and a child that is only staged. In `putBack` (`unsaved-put-back.ts`), before the first write, every index entry above or below a path goes along to `writeCopies`. If that can't be done, refuse.\n4. A change of permissions alone passes the check at the end (0600 to 0644 by a hook). Put `mode` on the `unsavedBefore` record. When only the mode of a file differs, set it back, say so in the output and keep the run completed.\n5. Quick review starts a fix session although a file with unsaved edits is hidden by `assume-unchanged` or `skip-worktree`: `preRunWork` in `cli-loop.ts` is also true when `unsavedBefore` has entries.\n\nFor every point: write the test that fails first, then the smallest change that makes it pass. Keep to the points; note anything else in the run's summary. A patch changeset for each published package that changes. In a test file that starts processes, also through a helper, every recursive removal is written `{ recursive: true, force: true, maxRetries: 10, retryDelay: 100 }`. Everything a person reads is plain American English with no internal names."
acceptanceCriteria:
  - "No commit a run makes holds an ignored file's content, under any name, with a hook that adds or copies it"
  - "A draft the agent copied is named, and the build stays completed"
  - "Put-back keeps every staged version it displaces, in both directions, or refuses with nothing changed"
  - "A file whose permissions alone changed has its old ones after the run"
  - "Quick review defers its fixes while a recorded file is unsaved, hidden ones included"
priority: "high"
source: "ndx-capture"
blockedBy:
  - "8ee2c8a4-9446-46f4-8357-004e115891b4"
---
