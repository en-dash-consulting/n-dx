---
id: "8b6819b2-09ac-420c-82ca-19fd20a29b08"
type: "change"
title: "The adopted-server fetch tests catch the old macOS identity reader on every Mac, whatever NODE_USE_SYSTEM_CA is set to"
slug: "the-adopted-server-fetch-tests-catch"
shortTitle: "Make the mapped-file tests fail reliably"
summary: "Two new tests only notice the old bug on Macs with a certain certificate setting, so the bug could come back unseen. This makes them catch it on every Mac; the product itself does not change."
intent: "Review comment on PR #1304. In packages/web/tests/integration/hub-adopted-pid-guard.test.ts, the two cases under \"a process that loads more files while it runs\" rely on the server's real loopback fetch to change lsof's `txt` list. Measured on macOS 26.6 with Node 22 and 26: a first fetch to 127.0.0.1 maps new files only when NODE_USE_SYSTEM_CA=1 (Node then loads the system certificates). Without it nothing changes, and both cases pass with the old reader (3 of 3 runs). A first fetch to a host name such as localhost changes the list either way, so the bug itself does not depend on that setting.\n\nTests: keep the real fetch and the child exit check. Use the existing exec-gateway mock: once a server's fetchOnce() has succeeded, append one synthetic mapped file (an `ftxt` line and an `n/...` line) to successful lsof output, only for that server's pid and only when the reader's `-d` argument asks for `txt`. The current `-d cwd` read must keep getting lsof's real output untouched. Hold the pid in a hoisted stub that afterEach resets, like startTimeStub, and correct the doc comment that says lsof stays real.\n\nWording: the test comment, the module comment in packages/web/src/hub/process-identity.ts and .changeset/web-macos-process-identity.md (unreleased, added by this same PR) say Node maps more files on its first outgoing request. Say that it can. Change no code in process-identity.ts, only that comment. Add no new changeset.\n\nProve it by temporarily putting back the reader from commit ee1610aac: with NODE_USE_SYSTEM_CA unset and with it set to 1, the first case fails at its identity assertion and the second at exitsWithin. Restore the file afterwards. Never skip, weaken or delete a test, and never raise a timeout."
acceptanceCriteria:
  - "With the reader from ee1610aac put back, on macOS both cases fail with NODE_USE_SYSTEM_CA unset and with it set to 1: the first at its identity assertion, the second at exitsWithin"
  - "With the current reader both cases pass either way, and its lsof output is not altered"
  - "The synthetic mapped file reaches only the fetching server's pid, only after its fetch succeeded and only when txt is requested, and afterEach resets the stub"
  - "The real fetch, the child exit check and every other test and assertion stay as they are"
  - "The test comment, module comment and existing changeset say that a first request can map more files, and no runtime code changes"
touches:
  - "f95ede7e-3b79-4370-9c8b-0174c83ead4c"
priority: "high"
discoveredFrom: {"item":"e29b4486-bc43-43ea-9048-27269e6b8991"}
tags:
  - "hub"
  - "macos"
  - "tests"
source: "ndx-capture"
---
