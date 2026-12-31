---
id: "bff86f61-f066-4a7e-a133-611ba9e362bb"
type: "change"
title: "Retry grammar build downloads through a brief network failure"
slug: "retry-grammar-build-downloads-through"
summary: "Building the language parsers downloads a few files, and one short network hiccup fails the whole build with a message that does not say what was being fetched. The build now tries again a few times, and if it still fails it says which file and why, so releases are not lost to a blip."
intent: "Change only packages/lang-runtime/scripts/build-grammars.mjs, packages/lang-runtime/tests/unit/build-grammars.test.ts and one new changeset, plus the PRD record. No workflow, cache key, pin, version or dependency change.\n\nWhy: on 2026-12-31 the darwin-arm64 job of the Standalone executables workflow stopped in build-grammars.mjs with only \"fetch failed\". The job runs on an Intel Mac and had restored the shared macOS cache, which an Apple silicon runner saved. The script names the tree-sitter CLI, wasi-sdk and binaryen archives per architecture, so the job still had to download the Intel ones. fetchVerified calls fetch(url) once, and Node's own message for a network failure is \"fetch failed\", with the reason only in error.cause.\n\nWhat to do in fetchVerified:\n- Make up to 4 attempts in all, waiting 2, 4 and 8 seconds between them. Retry when fetch rejects, when reading the body rejects, and on HTTP 408, 429 and any 5xx. Name the attempt count and the delays as constants.\n- Fail at once, after one attempt, on any other response that is not ok (404 for example) and on a checksum mismatch. The checksum check and the cache write must sit outside whatever is caught and retried, so a mismatch or a disk error can never be retried or accepted.\n- When the attempts run out, throw one Error that names the URL, the number of attempts and the underlying cause, and set its cause to the last error. The top-level handler prints only error.message, so the cause text has to be in the message. For a rejected fetch, read error.cause: use its code and its message, and cope with an AggregateError whose message is empty (Node gives one when every address fails to connect) and with an error that has no cause. For an HTTP status, the cause is the status and status text. A refusal that is not retried keeps its present wording.\n- Before each wait, print one line to stderr naming the URL, the cause and the wait, so a slow build explains itself.\n- Release the body of a response that is being retried (response.body?.cancel()), ignoring an error from doing so.\n- Keep the cached-copy check, the SHA-256 check and the write under a per-process name followed by a rename exactly as they are.\n- Export fetchVerified for the tests and let a caller pass the fetch function and the wait function through one optional last argument that defaults to the real ones. No new command-line flag or environment variable.\n\nTests, in the existing file, with a fake fetch, a fake wait that only records its delays, and a temporary cache directory: a download that fails once and then succeeds returns the bytes and is cached; a body read that fails once is retried; 408, 429 and 503 are each retried; when every attempt fails the error names the URL, the attempt count and the cause (one case with a cause code, one with an empty-message AggregateError) and the recorded delays grow; a 404 makes one attempt; a checksum mismatch makes one attempt, throws the mismatch error and leaves nothing in the cache directory. No real waiting and no network.\n\nChangeset: one new file in .changeset for \"@n-dx/lang-runtime\": patch, whose body starts with \"Internal:\", because the script is not published but any changed package file needs a changeset. Do not weaken, skip or delete an existing test."
acceptanceCriteria:
  - "A grammar build download that fails with a network error, a failed body read, or HTTP 408, 429 or 5xx is tried again, up to 4 attempts in all with growing waits"
  - "Any other unsuccessful HTTP status fails after one attempt"
  - "A checksum mismatch fails after one attempt, is never accepted, and leaves nothing in the cache"
  - "When every attempt fails, the printed message names the URL, the number of attempts and the underlying cause"
  - "The SHA-256 check and the write-then-rename into the cache are unchanged"
  - "Unit tests cover each of these with a fake fetch and no real waiting"
touches:
  - "389bb1b2-37c5-47e0-b807-44363f3a48cc"
priority: "high"
tags:
  - "lang-runtime"
  - "ci"
  - "standalone-exe"
source: "ndx-capture"
---
