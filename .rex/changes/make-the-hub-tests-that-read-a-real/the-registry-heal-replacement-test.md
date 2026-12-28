---
id: "4409b5ef-5c0b-426c-871b-6aa37f573eae"
type: "task"
title: "The registry-heal replacement test times out inside the macOS sandbox"
slug: "the-registry-heal-replacement-test"
shortTitle: "Registry-heal test times out sandboxed"
summary: "The test that an old dashboard server gets replaced no longer waits ten seconds and fails when the sandbox hides process details."
description: "packages/web/tests/integration/hub-registry-heal.test.ts, 'replaces a live server an older record left running instead of adopting it'. It leaves identityStub unset, so the hub reads the stale server's real identity; in the sandbox that is null, the hub rightly refuses to signal it, and waitFor at line 239 throws 'condition not met in time' after 10 s. Passes outside the sandbox. The sibling cases under 'a live old server whose identity cannot be read at first' set identityStub and pass in both. Check whether this case needs the real read or can give the stale server a stubbed identity like its siblings."
acceptanceCriteria:
  - "The case passes inside the macOS sandbox, or reports that ps could not be run, without a longer timeout"
  - "It still fails if the hub adopts the old server instead of replacing it"
priority: "medium"
source: "ndx-capture"
---
