---
id: "0573db87-d5c4-4332-87d5-c240ef99e443"
type: "change"
title: "Sidecar deadline tests move the clock instead of racing a 2-second start limit"
slug: "sidecar-deadline-tests-move-the-clock"
shortTitle: "Sidecar deadline tests: no real-time race"
summary: "Three new tests could fail on a slow machine because they need programs to start within two real seconds. They will move a pretend clock forward instead, so they are reliable and faster."
intent: "Test-only, in packages/web/tests/integration/hub-sidecars.test.ts. Follows change 109e2e98, same PR (en-dash-consulting/n-dx#1271).\n\nThe two \"answers a stop during %s's last health poll, past the deadline, as a stop with no crash\" cases and \"spawns no retry once the start time has run out, answering one timeout and recording one crash\" set startTimeoutMs to 2,000 and wait it out in real time. Every process they start must also come up inside those 2 s. Reproduced on 1b9fe34c1: with each sidecar process delayed by 1.2 s before it runs, as on a loaded Windows runner, the \"a retry on another port\" case fails with stop() false, because the deadline passed before the second process answered.\n\nFix: use the suite's default start timeout and, at the exact point where each test needs the deadline to have passed, move Date.now forward past it (the deadline in packages/web/src/hub/sidecars.ts is computed from Date.now). For the stop cases that point is after the fixture logs \"health asked\" and before stop(); for the other it is during the second plan call. Restore Date.now after each test even when it fails. Do not wait out the start timeout in real time. Keep every existing assertion except the timeout's number of seconds in the expected message, which follows the configured limit.\n\nChange no product code. Never skip, weaken or delete a test, and never raise a product timeout. The change is test-only inside a PR that already has its @n-dx/web changeset, so add no other."
acceptanceCriteria:
  - "The three tests pass when every sidecar process is delayed by 3 s before it runs"
  - "None of the three waits out the start timeout in real time, and Date.now is restored after each test, including a failed one"
  - "The stop tests still fail when the start loop checks the deadline before it checks for a stop, and the start-time test still fails without the deadline check before a retry's spawn"
  - "Only packages/web/tests/integration/hub-sidecars.test.ts changes, apart from the PRD records"
touches:
  - "3a95f9ce-cc60-4ca1-a2f9-89cdbfc7f14d"
priority: "high"
discoveredFrom: {"item":"109e2e98-8dfb-4482-8b79-654beb78b592"}
tags:
  - "hub"
  - "sidecar"
  - "flaky-test"
  - "review-fix"
source: "ndx-capture"
---
