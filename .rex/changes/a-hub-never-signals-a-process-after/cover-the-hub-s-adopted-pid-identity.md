---
id: "bd6daec6-e789-430b-b2e3-50ea91def1d6"
type: "task"
title: "Cover the hub's adopted-pid identity comparison with a same-pid test"
slug: "cover-the-hub-s-adopted-pid-identity"
shortTitle: "Test the adopted-pid identity comparison"
summary: "Adds the test that proves the hub leaves a process alone when its pid has been reused by another program, so that safety check cannot be removed by accident."
description: "Add a case to packages/web/tests/integration/hub-adopted-pid-guard.test.ts where the pid stays the same and its identity changes between attach and the failed health check; the decoy must get no signal and the record must drop the pid. Add its counterpart: the same pid with an unchanged identity IS stopped, so a guard that refuses everything fails too. The identity change must be deterministic on Linux, macOS and Windows: a chdir in the decoy changes only the macOS identity (Linux and Windows read a start time), so control what `readProcessIdentity` returns in the test (for example a partial vi.mock of src/hub/process-identity.js that passes through by default) rather than relying on the platform. Keep the existing cases and their assertions. Add or extend the row in tests/wall-clock-assertion-inventory.md only if the new case waits on a clock. Change nothing under packages/web/src. Prove the new case fails with the comparison replaced by `true`, then restore the file. The existing changeset covers this; add no other.\n\nKnown failure, not yours and not to be touched: hub-admission.test.ts \"states its admission state on a proxied GET /api/live\" fails on machines with 32 GiB of RAM or more.\nContext: task 09d5abfc made the fix (commit 2cb885aca); the parent change has the diagnosis. Verification outside the sandbox found that nothing covers the identity comparison at the end of stillAdopted() in packages/web/src/hub/children.ts: replacing `(await readProcessIdentity(adopted.pid)) === adopted.identity` with `true` leaves every guard test green, because the existing reused-pid case points the record at a different pid, which takes the never-adopted branch."
acceptanceCriteria:
  - "A case in hub-adopted-pid-guard.test.ts keeps the adopted pid and changes its identity between attach and a failed health check; the decoy gets no signal and the supervisor drops the pid."
  - "A counterpart case with the same pid and an unchanged identity shows the supervisor does stop the adopted process."
  - "The identity case fails when the comparison in stillAdopted() is replaced by true, and both cases are deterministic on Linux, macOS and Windows."
  - "Nothing under packages/web/src changes, and the existing cases and their assertions are unchanged."
priority: "high"
---
