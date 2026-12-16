---
id: "756f766d-aa45-4177-918e-c23f62a7b089"
type: "task"
title: "Close the run-log file handle in hench's ENOSPC fallback test"
slug: "close-the-run-log-file-handle-in-hench"
summary: "Makes one hench test close the file it opens, so the hench suite passes on Node 26."
description: "On Node 26 the full hench suite fails with an unhandled error although every test passes: 'A FileHandle object was closed during garbage collection ... now considered an error' (ERR_INVALID_STATE), from packages/hench/tests/unit/agent/shared-lifecycle-log-fallback.test.ts. Node 22 only warned. The test's node:fs/promises mock replaces handle.createWriteStream for .run-logs/*.log with a Writable that fails every write with ENOSPC. Unlike a real FileHandle write stream, which src/store/append-stream.ts relies on ('Closing the stream closes the handle'), that Writable never closes the handle, so it leaks to the garbage collector. Make the mock's broken stream close the handle when it is destroyed, as a real stream does, without changing src/."
acceptanceCriteria:
  - "The hench suite runs on Node 26 with no unhandled errors, and the test still exercises the ENOSPC fallback"
  - "Only the test changes; src/ is untouched"
  - "The hench suite passes on Node 22 and on Node 26"
priority: "high"
source: "ndx-capture"
---
