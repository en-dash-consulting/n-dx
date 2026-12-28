---
id: "704e4024-0206-4863-b52a-179683b6f5cb"
type: "task"
title: "The prd-line-endings temp-repo tests fail for a developer with a global core.safecrlf=true"
slug: "the-prd-line-endings-temp-repo-tests"
shortTitle: "prd-line-endings tests ignore global safecrlf"
description: "Resolution: refuted while fixing; no code change. tests/setup-session-env.js, the setup every vitest worker runs, replaces GIT_CONFIG_GLOBAL with its own file (core.autocrlf=false, core.eol=lf, an empty core.hooksPath), so a developer's global core.safecrlf never reaches this test. Checked on Windows (git 2.55): with GIT_CONFIG_GLOBAL set to autocrlf=true and safecrlf=true, the unchanged file passes 36/36, while a bare `git add` of an LF file under that config fails with exit 128. The reviewer reproduced the failure with bare git, outside the harness.\n\nOriginal finding: the beforeEach in tests/e2e/prd-line-endings.test.js stages an LF file in a temp repo with core.autocrlf=true, which a global core.safecrlf=true would refuse."
acceptanceCriteria:
  - "tests/e2e/prd-line-endings.test.js passes when the developer's global git config sets core.autocrlf=true and core.safecrlf=true"
priority: "low"
tags:
  - "ndx-adversarial-review"
  - "severity:low"
source: "ndx-adversarial-review"
---
