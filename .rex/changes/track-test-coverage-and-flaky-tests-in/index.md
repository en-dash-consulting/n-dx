---
id: "489a9f2c-ca86-44d4-b97b-f2d47246cda8"
type: "change"
title: "Track test coverage and flaky tests in CI"
slug: "track-test-coverage-and-flaky-tests-in"
summary: "Today nobody finds out when test coverage drops or a new unreliable test appears unless they go looking. This checks coverage every night and keeps a record of tests that only pass on a second try."
intent: "Trust in CI, PR 5 of 5 (audit of #1258, 2026-12-28).\n\nCoverage floors exist (tests/vitest-coverage.mjs, scripts/run-all-tests.mjs --coverage) but no workflow runs them. A local run on 2026-12-28 had rex, hench, web, sourcevision and llm-client all above their floors; the root suite's floor was not measured then.\n\nCI on main keeps running after merges. With strict up-to-date branches it often retests a tree identical to the PR head, which makes a failure there a good sign of a flaky test."
acceptanceCriteria:
  - "A coverage drop below a floor, or a test that passed only on rerun, is reported without anyone opening the CI logs"
touches:
  - "4d39b5b0-fd9d-45ad-a510-30551d185556"
priority: "medium"
tags:
  - "trust-in-ci"
source: "ndx-capture"
---
