---
id: "a64835b2-4a69-4148-91ed-a585482749a2"
type: "task"
title: "The test-gate bootstrap is once per checkout, not once per project: its marker is in gitignored `.hench/runs/`"
slug: "the-test-gate-bootstrap-is-once-per"
summary: "The promise that a project skips its test check only once isn't kept: every fresh copy of the project, such as a new worktree or a throwaway CI machine, skips it again if no detectable test command exists yet."
description: "**Verdict: should-fix (severity medium).** Found by /ndx-adversarial-review of feat/test-gate-bootstrap.\n\n**Failure scenario.** A project that still has no detectable test command after its bootstrap (an agent that ignored the brief, or the undetectable-entry-point case in the sibling task). In a fresh clone, a new worktree, or an ephemeral CI runner, `.hench/runs/` is empty, so the first autonomous run bootstraps again and commits without a gate. On a runner that starts fresh every time, every run is ungated and the mandatory gate is silently off for good.\n\n**Evidence.** `packages/hench/src/agent/planning/test-gate-bootstrap.ts:57` ends bootstrapping only on a completed run record with `testGateBootstrap: true`, read via `listRuns(henchDir)`; `.gitignore:5` ignores `.hench/runs/`. The changeset and `docs/packages/hench.md` say \"once per project\". (Run retention would also delete the record after 180 days, but nothing in the repo invokes `enforceRetentionPolicy` today, so that path is not reachable now.)\n\n**Reachability.** `ndx work --auto` in any new checkout of a project without a detectable test command.\n\n**Solutions.**\n- (cheap, recommended now) Correct the changeset and docs to \"once per checkout\".\n- (durable, owner's call) Record the bootstrap in the bootstrap commit as a trailer (e.g. `N-DX-Test-Gate: bootstrap`) and have the planner check `git log` for it, so the record travels with the code. Moderate cost: trailer plumbing plus a git read in the planner."
acceptanceCriteria:
  - "The changeset and docs/packages/hench.md state the bootstrap's actual scope (per checkout), or the bootstrap record is committed with the code so that a fresh clone of a project whose bootstrap run completed does not bootstrap again."
  - "If the committed-record option is chosen: a test creates a repo with a bootstrap commit and an empty `.hench/runs/`, and asserts `planTestGateBootstrap` returns undefined; it fails on the current code."
priority: "medium"
tags:
  - "ndx-adversarial-review"
  - "severity:medium"
  - "hench"
  - "test-gate"
source: "ndx-adversarial-review"
---
