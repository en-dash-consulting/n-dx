---
id: "61a6b73b-1ae7-4c0c-971a-fcc990d91d38"
type: "task"
title: "Restricted test gate never silently runs the full suite"
slug: "restricted-test-gate-never-silently"
summary: "When a checkout is not trusted, its test gate should stay scoped or stop with a clear message instead of quietly running every test for up to 30 minutes."
description: "With `repositoryTestCommandsWithheld`, the test-command resolver skips `hench.testGate.command` and falls through to auto-detect, which picks the package.json `test` script: in this repository, every suite with no base and no re-run. 7 gates in Dec 14–17 ran the full suite this way. The auto-detected script is also repository code, so the fallback widens the run without adding safety. Restricted mode should keep affected-suite selection where the project supports it, or stop with a message naming the withheld command and `ndx trust accept`. Record on the run when the gate's selection fell back to all suites for any reason."
acceptanceCriteria:
  - "A restricted checkout's gate does not run a wider selection than the same checkout's trusted gate would"
  - "When the repository's gate command is withheld, the run output and run record name the withheld command and how to accept the checkout"
  - "A gate whose suite selection fell back to every suite (withheld command or unknown change set) records that fallback on the run record"
priority: "high"
source: "ndx-capture"
---
