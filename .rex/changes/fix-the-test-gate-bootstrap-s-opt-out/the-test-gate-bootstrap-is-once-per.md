---
id: "a64835b2-4a69-4148-91ed-a585482749a2"
type: "task"
title: "The test-gate bootstrap is once per checkout, not once per project: its marker is in gitignored `.hench/runs/`"
slug: "the-test-gate-bootstrap-is-once-per"
shortTitle: "Test-gate bootstrap is per checkout: marker in gitignored .hench/runs"
summary: "The promise that a project skips its test check only once isn't kept: every fresh copy of the project, such as a new worktree or a throwaway CI machine, skips it again if no detectable test command exists yet."
description: "**Verdict: should-fix (severity medium).** Found by /ndx-adversarial-review of feat/test-gate-bootstrap.\n\n**Failure scenario.** A project that still has no detectable test command after its bootstrap (an agent that ignored the brief, or the undetectable-entry-point case in the sibling task). In a fresh clone, a new worktree, or an ephemeral CI runner, `.hench/runs/` is empty, so the first autonomous run bootstraps again and commits without a gate. On a runner that starts fresh every time, every run is ungated and the mandatory gate is silently off for good.\n\n**Evidence.** `packages/hench/src/agent/planning/test-gate-bootstrap.ts:57` ends bootstrapping only on a completed run record with `testGateBootstrap: true`, read via `listRuns(henchDir)`; `.gitignore:5` ignores `.hench/runs/`. The changeset and `docs/packages/hench.md` say \"once per project\". (Run retention would also delete the record after 180 days, but nothing in the repo invokes `enforceRetentionPolicy` today, so that path is not reachable now.)\n\n**Reachability.** `ndx work --auto` in any new checkout of a project without a detectable test command.\n\n**Solutions considered.**\n- (cheap) Correct the changeset and docs to \"once per checkout\".\n- (durable) Record the bootstrap in the bootstrap commit as a trailer (e.g. `N-DX-Test-Gate: bootstrap`) and have the planner check `git log` for it, so the record travels with the code.\n\n**Decision (owner, 2026-12-15): commit trailer.** A completed bootstrap run's commit carries a trailer (e.g. `N-DX-Test-Gate: bootstrap`), and `planTestGateBootstrap` treats a reachable commit with that trailer as \"bootstrap done\", in addition to the run-history check. Keep the trailer inside the existing n-dx trailer block so git parses it. Things to settle in the fix: a project that is not a git repository (fall back to run history), a git read that fails (do not bootstrap on an unknown answer, or say why), and a squash merge that drops trailers (check whether n-dx's merge path keeps `N-DX-*` trailers; the public contract requires final `N-DX-Item` trailers, so the same path should carry this one). Update the changeset and `docs/packages/hench.md` to describe where the record lives."
acceptanceCriteria:
  - "A completed bootstrap run's commit carries an `N-DX-Test-Gate: bootstrap` trailer (or the name the fix settles on) in its n-dx trailer block."
  - "A test creates a git repo with a commit carrying that trailer and an empty `.hench/runs/`, and asserts `planTestGateBootstrap` returns undefined; it fails on the current code."
  - "Without git (not a repository) the planner falls back to run history alone; a git read that fails does not silently bootstrap. Both are covered by tests."
  - "The changeset and docs/packages/hench.md state that the bootstrap record is the commit trailer, so a fresh clone or new worktree of a project whose bootstrap completed does not bootstrap again."
priority: "medium"
tags:
  - "ndx-adversarial-review"
  - "severity:medium"
  - "hench"
  - "test-gate"
source: "ndx-adversarial-review"
---
