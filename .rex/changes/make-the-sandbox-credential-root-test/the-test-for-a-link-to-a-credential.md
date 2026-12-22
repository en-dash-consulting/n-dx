---
id: "9e719da7-c646-4d87-b03b-2a3c8479a3ed"
type: "task"
title: "The test for a link to a credential-holding toolchain root mixes drive-less and drive-letter paths on Windows"
slug: "the-test-for-a-link-to-a-credential"
shortTitle: "Resolve the test's cargo path"
summary: "One sandbox test builds its folder path the same way the sandbox does, so it passes on Windows too."
description: "packages/llm-client/tests/unit/sandbox.test.ts, \"does not bind a PRD directory linked to a granted toolchain root that holds a credential\" (added in 45dc56402), fails on Windows only.\n\nCause: the test builds cargo with join(home, \".cargo\"), which on Windows has no drive letter. homeSecretPaths() in src/sandbox.ts uses resolve(homeDir, ...), which adds the current drive. The credential path therefore does not sit under the invented root, and the link is bound. Product code is right: real home directories are absolute, and bubblewrap runs on Linux only.\n\nFix: build cargo with resolve(home, \".cargo\"), as the neighbouring credential test does, with a short comment saying why. Change nothing else: not src/sandbox.ts, not any assertion. Test-only, so no changeset. Do not skip or weaken a test or raise a timeout."
acceptanceCriteria:
  - "The test builds its cargo root with resolve(), and its assertions are unchanged"
  - "No file under packages/llm-client/src changes"
  - "packages/llm-client/tests/unit/sandbox.test.ts passes"
priority: "high"
tags:
  - "ci"
source: "ci-failure"
---
