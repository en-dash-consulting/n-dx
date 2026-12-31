---
id: "f6196e10-edd2-45bc-844f-1d34a11d967c"
type: "change"
title: "Finish the flaky-test fixes: last old-ID kills and the changeset"
slug: "finish-the-flaky-test-fixes-last-old"
summary: "Three more tests can stop the wrong program while tidying up, and the release note for this work is in a form the release check rejects. Fixing both lets the work pass its checks."
intent: "Trust in CI, PR 3 of 5. Follow-up to 7505896e-8236-421e-8d49-8b7a79b89855, which closed when its last task did. Lands in the same PR."
acceptanceCriteria:
  - "No test teardown in the files named by the task signals a recorded PID without establishing whose it is"
  - "pnpm changeset status exits 0"
touches:
  - "4d39b5b0-fd9d-45ad-a510-30551d185556"
priority: "high"
discoveredFrom: {"item":"7505896e-8236-421e-8d49-8b7a79b89855"}
tags:
  - "trust-in-ci"
source: "ndx-capture"
---
