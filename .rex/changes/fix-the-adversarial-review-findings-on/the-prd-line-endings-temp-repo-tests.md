---
id: "704e4024-0206-4863-b52a-179683b6f5cb"
type: "task"
title: "The prd-line-endings temp-repo tests fail for a developer with a global core.safecrlf=true"
slug: "the-prd-line-endings-temp-repo-tests"
shortTitle: "prd-line-endings tests ignore global safecrlf"
description: "Verdict: should-fix (cheap). Severity low. Introduced by #1229.\n\nTrigger: global core.autocrlf=true with core.safecrlf=true (a common Windows pairing). The beforeEach in tests/e2e/prd-line-endings.test.js stages an LF file in a temp repo; `git add` fails with `fatal: LF would be replaced by CRLF`, exit 128. Reproduced on Windows with real git.\n\nFix: set core.safecrlf=false in the temp repo's config in beforeEach, and point core.hooksPath at an empty directory so the developer's global hooks do not run on the temp commit."
acceptanceCriteria:
  - "The temp repository in tests/e2e/prd-line-endings.test.js sets core.safecrlf=false and an empty hooks path"
  - "The file passes with GIT_CONFIG_GLOBAL pointing at a config that sets core.autocrlf=true and core.safecrlf=true"
priority: "low"
tags:
  - "ndx-adversarial-review"
  - "severity:low"
source: "ndx-adversarial-review"
---
