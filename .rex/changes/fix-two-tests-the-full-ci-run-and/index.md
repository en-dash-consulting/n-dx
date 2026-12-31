---
id: "9950ccb7-7861-4212-86da-47ab084bcc84"
type: "change"
title: "Fix two tests the full CI run and security scan flagged"
slug: "fix-two-tests-the-full-ci-run-and"
shortTitle: "Fix two tests flagged by full CI and security scan"
summary: "One Windows test still expects the old cleanup behaviour, and one test counts script tags in a way the security scan rejects. Fixing both lets the full run pass and clears the security alert."
intent: "Two test problems on fix/flaky-tests (PR 1265).\n\n1. The first full CI run of the stack (run 52888594842) failed on Windows in packages/hench/tests/unit/helpers/cleanup-project-dir.test.ts. Commit 0204551e9 made cleanupProjectDir delegate to tests/temp-dir.mjs, which warns on Windows when a lock outlasts the retries; the test still expects a rejection.\n2. CodeQL fails on PR 1265 with alert 106 (js/bad-tag-filter, high) at tests/unit/web-hub-mode.test.js line 418: the pattern counting script tags does not match upper case. The line predates the stack and the alert is open on main too. The product code escapes every `<`, so there is no hole in the page."
acceptanceCriteria:
  - "cleanup-project-dir.test.ts describes what cleanupProjectDir does on Windows when a lock outlasts the retries"
  - "tests/unit/web-hub-mode.test.js counts script tags in any letter case without a regular expression that matches HTML tags"
touches:
  - "4d39b5b0-fd9d-45ad-a510-30551d185556"
priority: "high"
tags:
  - "trust-in-ci"
source: "ndx-capture"
---
