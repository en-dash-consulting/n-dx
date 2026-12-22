---
id: "80a140d1-fa95-4918-a5fe-bd7ae8bff9ec"
type: "task"
title: "readProcessIdentity's own test fails inside the macOS sandbox"
slug: "readprocessidentity-s-own-test-fails"
shortTitle: "readProcessIdentity test fails sandboxed"
summary: "The test of how the hub tells two processes apart reports a clear result when the sandbox stops it from looking, instead of a bare failure."
description: "packages/web/tests/integration/hub-adopted-pid-guard.test.ts, 'readProcessIdentity > reads the same identity twice for one process and different ones for two'. In the sandbox the first read is null, so it fails at expect(first).not.toBeNull() ('expected null not to be null'). Passes outside the sandbox. Cause: /bin/ps cannot be exec'd there. Decide what the test should do when ps cannot run: the real read is the whole point of this case, so stubbing it proves nothing. Whatever is chosen must still fail when a read that should work returns null."
acceptanceCriteria:
  - "Inside the macOS sandbox the case no longer fails with a bare null assertion: it passes, or reports that ps could not be run"
  - "Outside the sandbox it still fails if a live process's identity reads null or two processes read the same"
priority: "medium"
source: "ndx-capture"
---
