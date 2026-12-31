---
id: "90584fe3-b33a-40dd-9d1a-8d7036e43ce5"
type: "change"
title: "Stop grammar downloads at nonstandard statuses and test the last failure"
slug: "stop-grammar-downloads-at-nonstandard"
shortTitle: "Stop grammar downloads at nonstandard statuses, test last failure"
summary: "When a download server answers with an invalid status code, the build now stops at once instead of waiting and trying again. A new check also makes sure the final error message names the most recent problem, so people debug the right one."
intent: "Two review comments on pull request 1293. Change only packages/lang-runtime/scripts/build-grammars.mjs and packages/lang-runtime/tests/unit/build-grammars.test.ts, plus the PRD record. The pending changeset .changeset/retry-grammar-downloads.md already says \"HTTP 408, 429 or 5xx\" and stays as it is; add no second one.\n\n1. isRetryableStatus uses `status >= 500`, so a nonstandard status such as 600 or 999, which Node's real fetch passes through, is retried up to 4 times. Make it `status === 408 || status === 429 || (status >= 500 && status < 600)`. Change nothing else in the script.\n\n2. In the \"build-grammars downloads\" describe, add tests using the existing helpers (download, status, failure, withCode):\n- 599 is retried: 599 then ok gives the bytes after 2 fetches. Add it as one more row of the existing \"retries after %s\" table.\n- 600 fails after one attempt with no wait: `new Response()` rejects 600, so use a response-shaped stub (ok false, status 600, empty statusText, null body). The message is `GET <url> failed: 600`, fetch was called once and no delay was recorded.\n- The last failure is the one reported: attempts of 503, 429, 502 and then a rejection with one specific TypeError(\"fetch failed\") whose cause is an ECONNRESET error. The message is `GET <url> failed after 4 attempts: read ECONNRESET` and expect(error.cause).toBe(that same TypeError).\n\nThe script already reports the last failure, so the third test passes without a script change; it is there so that reporting the first failure instead would fail. Do not weaken, skip or delete an existing test."
acceptanceCriteria:
  - "HTTP 599 is retried and HTTP 600 fails after one attempt with no wait"
  - "When the attempts fail in different ways, the final message names the last failure and the error's cause is that same last error"
  - "The new tests fail if the status range is unbounded or if the first failure is reported instead of the last"
touches:
  - "389bb1b2-37c5-47e0-b807-44363f3a48cc"
priority: "medium"
discoveredFrom: {"item":"bff86f61-f066-4a7e-a133-611ba9e362bb"}
tags:
  - "lang-runtime"
  - "ci"
source: "ndx-capture"
---
