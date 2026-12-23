---
id: "36314ca7-1df7-4910-9a53-f07808b054ca"
type: "change"
title: "Say in the PRD that macOS CI runs one job with the Mac-relevant tests"
slug: "say-in-the-prd-that-macos-ci-runs-one"
shortTitle: "PRD wording for the one Mac CI job"
summary: "The product requirements still promised that every test runs on a Mac in CI. They now say what CI does: every test on Linux and Windows, and the Mac-relevant ones on a Mac."
intent: "CI now runs one macOS job with the Mac-relevant tests (983b42e5-ed53-4bb8-92fd-9c01910b3aaa), which two capabilities contradicted. The user approved this wording on 2026-12-23. PRD text only; it ships in the same PR as the code change."
acceptanceCriteria:
  - "The two capabilities carry the wording the user approved, and no other criterion changes"
amends: [{"target":"3181cbc2-b8b7-45cf-98cc-abccadfe7352","delta":"modified","summary":"Run every suite on Ubuntu and Windows, and the Mac-relevant tests in one macOS job","criteria":{"replace":[{"id":"c1","text":"CI shall run the per-package suites and the root e2e/integration suite on Windows, and the listed Mac-relevant tests in one macOS job. A workflow started by hand shall run every suite on macOS."}]},"proposed":"CI runs the unit, integration and root e2e test suites on Ubuntu and Windows, and the tests that can behave differently on a Mac in one macOS job. The full suites can be run on macOS by hand before a release."},{"target":"4d39b5b0-fd9d-45ad-a510-30551d185556","delta":"modified","summary":"One job per suite group on Linux and Windows, and one macOS job","criteria":{"replace":[{"id":"c1","text":"When CI runs, the workflow shall run one test job per suite group in parallel on Linux and on Windows, and one macOS job for the Mac-relevant tests."},{"id":"c2","text":"The CI workflow shall keep the check names Tests (macOS) and CLI Smoke (Windows) on the jobs that collect smoke output, and smoke-parity shall consume both smoke artifacts."},{"id":"c5","text":"The Linux and Windows CI test jobs shall run every test without skipping or removing any, so the test count per file does not drop."}]}}]
priority: "high"
discoveredFrom: {"item":"983b42e5-ed53-4bb8-92fd-9c01910b3aaa"}
tags:
  - "ci"
  - "macos"
source: "conversation"
---
