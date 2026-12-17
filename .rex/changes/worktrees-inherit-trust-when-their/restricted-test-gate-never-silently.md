---
id: "61a6b73b-1ae7-4c0c-971a-fcc990d91d38"
type: "task"
title: "Restricted test gate never silently runs the full suite"
slug: "restricted-test-gate-never-silently"
summary: "When a checkout is not trusted, its test gate stays scoped, or stops and holds the work, instead of quietly running every test for up to 30 minutes. This is the first task to deliver."
description: "With `repositoryTestCommandsWithheld`, the test-command resolver skips `hench.testGate.command` and falls through to auto-detect, which picks the package.json `test` script: in this repository, every suite with no base and no re-run. 7 gates in Dec 14–17 ran the full suite this way.\n\nRestricted mode runs the repository's scoped gate command under the restricted environment (repository `guard.env.allow` entries dropped). That exposure is no greater than today's fallback: the auto-detected `npm run test` is also repository code and already runs under that environment. When no scoped command exists, the gate ends in a distinct blocked outcome. Today's inconclusive path (`ran: false` with no skip reason) deliberately lets the run continue and commit, so returning `ran: false` alone is not enough: the blocked outcome must prevent completion and commit, also under `--auto` and `--loop`.\n\nRecord on the run when the gate's selection fell back to all suites for any reason (withheld command, or an unknown change set in the runner).\n\nDelivery order: first. Needs no other task."
acceptanceCriteria:
  - "A restricted checkout's gate does not run a wider selection than the same checkout's trusted gate would"
  - "A restricted gate runs the scoped command under the restricted environment; a test with a synthetic credential in the repository's guard.env.allow shows the child does not receive it"
  - "When no scoped command exists, the gate ends in a blocked outcome: the task is not completed and nothing is committed, under --auto and --loop as well as interactively"
  - "The run output and run record name the withheld command, with terminal control characters escaped, and say how to accept the checkout"
  - "A gate whose suite selection fell back to every suite records that fallback on the run record"
priority: "high"
source: "ndx-capture"
---
