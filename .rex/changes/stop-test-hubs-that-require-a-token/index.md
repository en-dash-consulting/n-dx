---
id: "ced1ffb8-2988-481c-8c32-352892a4bac0"
type: "change"
title: "Stop test hubs that require a token"
slug: "stop-test-hubs-that-require-a-token"
shortTitle: "Test hubs with tokens get stopped"
summary: "Since our last cleanup fix, one test leaves its background server running every time it runs. This stops it again, without going back to stopping servers that belong to other tests."
intent: "Second review of PR 1265 (2026-12-31). Commit e5c506ee3 (change task 85e94840-7b68-4623-a0e8-f2a97982cb96) made the teardown ask for the hub's health without the token, to avoid sending the token to a stranger. A hub that requires the token answers 401, so the proof always fails and the hub is never stopped. Reproduced on fa8c26b4c: each run of tests/e2e/cli-start-auth-token.test.js left one hub and one project server running, and the suite passed. 13 such processes were found on the machine that ran the tests that day."
acceptanceCriteria:
  - "After cli-start-auth-token.test.js finishes, neither its hub nor any project server it started is running"
  - "No teardown stops, lists or signals a hub it has not proven to be its own"
touches:
  - "4d39b5b0-fd9d-45ad-a510-30551d185556"
priority: "high"
discoveredFrom: {"item":"85e94840-7b68-4623-a0e8-f2a97982cb96"}
tags:
  - "trust-in-ci"
source: "ndx-capture"
---
