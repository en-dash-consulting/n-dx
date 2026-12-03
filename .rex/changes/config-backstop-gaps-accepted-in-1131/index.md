---
id: "9f6f3875-8165-4dd0-ae29-074fe65298f7"
type: "change"
title: "Config backstop gaps accepted in #1131: init and credential import outside the write lock, and the 2-minute stale hold"
slug: "config-backstop-gaps-accepted-in-1131"
summary: "Two known gaps in the protection that stops n-dx's own config writes from racing an active run: a couple of writers wait for a run but don't take the lock, and a run frozen for over two minutes looks finished. Accepted for now and recorded here for later."
intent: "Accepted, not fixed, in the review of #1131 (config backstop follow-ups). (1) ndx init's multi-step config write and ndx config credentials --import wait for an active run's hold but do not take the per-project write lock (<ndx home>/config-runs/<key>/write.lock): init writes several files in sequence and --import can stop to ask mid-write, so holding the lock across them was left out; a run that starts mid-init or mid-import is not blocked. (2) A run touches its hold every 15 s and a hold untouched for 2 minutes is treated as stale (to survive pid reuse and EPERM); a run whose process is stuck for more than 2 minutes therefore looks gone, and a dashboard save in that window lands and is then reverted at the run's next restore point, as before the PR."
acceptanceCriteria:
  - "ndx init and ndx config credentials --import take the per-project write lock (or an equivalent guard) so a run cannot start between their writes"
  - "A run stuck past the stale window is told apart from a dead one (or the window and its trade-off are revisited and documented)"
touches:
  - "1bb0333a-d834-4e68-81d6-d728c2f8fcef"
source: "ndx-capture"
---
