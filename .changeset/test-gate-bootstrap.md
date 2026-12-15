---
"@n-dx/hench": patch
"@n-dx/web": patch
---

`ndx work --auto` / `--loop` on a project with no test command now skips the test gate on its first run and has the agent set up a test suite, instead of failing.

Action needed: to keep the gate mandatory on such a project, pass `--no-skip-test-gate`, set `hench.skipFullTestGate: false`, or save `skipTestGate: false` on the task.

The bootstrap happens once per project: every commit a bootstrap run makes carries an `N-DX-Test-Gate: bootstrap` trailer, and once one is in the branch history (or this checkout recorded a completed bootstrap run), later runs are gated as usual, in a fresh clone or a new worktree too. A failed bootstrap run is rolled back, so the next run bootstraps again. If git history cannot be read, no run bootstraps and a warning says why. The run record carries `testGateBootstrap: true` and a `testGate.skipReason` starting with `bootstrap:`. Interactive runs still prompt for a command, and a checkout whose test commands repository trust withholds is never bootstrapped.

A later autonomous run that still finds no test command fails as before, and its run diagnosis is now `no-test-command`. That diagnosis ranks an `add-prd-item` action first, suggesting `ndx add` for a test-suite item. The dashboard labels the class "No test command", and the Sidecar diagnose lens routes the action to a PRD change card.
