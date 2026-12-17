---
id: "78ff4263-1b3d-4108-a805-c3f6daf2e6d9"
type: "task"
title: "Freeze kill discovers descendants that first appear during verification"
slug: "freeze-kill-discovers-descendants-that"
shortTitle: "Freeze verification finds late descendants"
summary: "The opt-in freeze kill checks that every process it found has stopped, but it ignored processes started during that check, so one could survive; it should keep looking until nothing new appears, or say it could not confirm."
description: "In `freezeAndKillPosixTree` (`packages/llm-client/src/process-tree.ts`, behind `NDX_POSIX_FREEZE_KILL=1`), the VERIFY loop re-reads the process table but never re-runs `descendantsFrom`. A descendant outside the root's group that was SIGSTOPped individually may not yet be stopped when discovery ends; if it forks before it stops, its child appears only in a verification snapshot, is never added to `frozen`, never SIGSTOPped or SIGKILLed, and the result still says complete. The final group SIGKILL misses it because it is outside the root group.\n\nFix: merge discovery into verification. On every snapshot, run `descendantsFrom(table, rootPid)`, SIGSTOP and add anything new to `frozen`; finish only when a single snapshot shows no new descendants AND every known member is stopped or gone. If the deadline passes first, keep the bounded best-effort kill but report the result as unconfirmed (complete: false, with wording from `describeIncompleteTreeKill` that says the freeze could not be confirmed; add a field if none fits). Keep the leaves-before-parents kill order. Update the function's doc (\"WHY IT TERMINATES\") and correct the changeset that says out-of-group children are now stopped so it matches (patch, `@n-dx/llm-client`).\n\nTest: a deterministic unit case in `packages/llm-client/tests/unit/process-tree.test.ts` using the injected ps/killGroup seams: snapshot 1 and 2 show the root stopped and an out-of-group child running; snapshot 3 shows that child stopped and a new running child beneath it (then stopped on later reads). Expect the new pid to be SIGSTOPped and SIGKILLed and the result complete only once verified. Add a case where the deadline passes with a member still running and expect an unconfirmed (incomplete) result. The new tests must fail without the fix. Do not raise any timeout or weaken an existing test."
acceptanceCriteria:
  - "Every verification snapshot runs descendant discovery and stops anything new"
  - "The kill completes only when one snapshot shows no new descendants and every known member is stopped or gone"
  - "Running out of time before that reports the kill as unconfirmed rather than complete"
  - "A deterministic unit test with three injected snapshots shows the late descendant stopped and killed, and fails without the fix"
  - "Doc comment and changeset wording match the behaviour"
priority: "medium"
source: "Codex review of #1217 (review 6383547445), comment 4955957337"
---
