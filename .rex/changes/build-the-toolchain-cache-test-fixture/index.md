---
id: "ce8ba088-be3a-4af7-9b8b-6203631f9c92"
type: "change"
title: "Build the toolchain-cache test fixture without a PATH tar"
slug: "build-the-toolchain-cache-test-fixture"
summary: "One lang-runtime unit test builds its sample archive by calling whatever `tar` comes first on the system path, so it fails on Windows machines where Git's tar comes first. Building the archive inside the test makes it pass the same way on every platform."
intent: "`packages/lang-runtime/tests/unit/toolchain-cache.test.ts` builds its `.tar.gz` fixture with `spawnSync(\"tar\", [\"-czf\", ...])`. On Windows, when Git for Windows' `usr\\bin` precedes `System32` on PATH, `tar` resolves to Git's GNU tar and the fixture step fails (`gzip: stdin: not in gzip format`). Found by an adversarial review on Windows 11 / Node 26; pre-existing on main and out of scope for the test-health stack. The code under test (`installToolchain`) still extracts with `tar` itself; this change is about the test's own fixture only."
acceptanceCriteria:
  - "The toolchain-cache test no longer looks up `tar` on PATH to build its fixture"
  - "The test passes on macOS, Linux and Windows"
  - "No assertion in the file is removed or weakened, no test skipped, no timeout raised"
  - "A patch changeset for `@n-dx/lang-runtime` describes the fix"
touches:
  - "3181cbc2-b8b7-45cf-98cc-abccadfe7352"
priority: "medium"
tags:
  - "lang-runtime"
  - "tests"
  - "windows"
---
