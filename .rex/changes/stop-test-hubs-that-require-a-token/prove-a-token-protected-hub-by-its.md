---
id: "8def8d2d-09ad-42cd-aedc-a4dc199418d9"
type: "task"
title: "Prove a token-protected hub by its listener, then ask it with the token"
slug: "prove-a-token-protected-hub-by-its"
shortTitle: "Prove token-protected hub via listener, then query with token"
summary: "Before stopping a test's server, we will first check which process owns its port, then ask that server to identify itself with its password. Servers that need a password get stopped again."
description: "tests/e2e/hub-teardown.js. proveSuiteHub and hubProcess().confirm ask `/api/hub/health` with no token, and getLoopbackJson turns any answer but 200 into null. A hub started with a token answers 401, so `answering` is false, nothing is stopped or listed, nothing is said, and the survivor check refuses to signal. cli-start-auth-token.test.js leaves its hub and the delta-app project server running on every run; extension-fixture.test.js (recordProjectPids, line 327) records no project server for the same reason.\n\nDo:\n- Ask health without the token first, as now. On 200, judge the answer as now.\n- On 401, prove the listener without the token: `identifyOwnHub(port, home)` in packages/core/web.js already does this for the product. It requires the pid in `<home>/hub.pid` to be alive, this user's, and the only process listening on the port. Import it (packages/core/web.js is imported by other root tests); do not copy it. Only when it says `ok` for the recorded pid, ask health again with the token from `<home>/auth.token`, then apply the whole existing match: pid, port, startedAt and a registryPath inside the home.\n- Never send the token when that check refuses, or when the record names another port.\n- An answer of any other kind (401 with no proof, an error status, no JSON) is an answer: report it with the reason, never treat it as a silent port. Only a refused or timed-out connection is silent.\n- Use this one proof everywhere: before listing, right before `ndx hub stop`, and in the survivor's confirm.\n- Keep every refusal the current unit tests cover. Correct the header comment and proveSuiteHub's doc.\n\nTests:\n- tests/unit/hub-teardown.test.js: the fake must honour headers, so a token-protected hub answers 401 without the token. Cases: a proven token hub is stopped once, its remaining project server is listed and waited for, and the survivor check can confirm and signal it; a 401 from a listener the identity check refuses gets no token, no stop, no list, no signal, and is reported with the reason; a hub that accepts the token but reports another pid, start time or home is refused; the identity changes between the listing and the stop.\n- tests/e2e/cli-start-auth-token.test.js: a last test that stops the suite's hub through stopSuiteHub while delta-app is still registered, expects an empty report, and checks that the hub's pid and every project server's pid have exited. Read those pids from the hub before the stop. It must fail on the code before this change.\n- extension-fixture.test.js: recordProjectPids must record at least one server; assert it.\n\nNo changeset: only tests change."
acceptanceCriteria:
  - "cli-start-auth-token.test.js proves its hub and the remaining project server have exited, and that test fails on the old teardown"
  - "The token is sent only to a listener the product's own identity check accepts for the recorded pid"
  - "A listener that answers but cannot be proven is reported with the reason and gets no token, list, stop or signal"
  - "extension-fixture.test.js records at least one project server"
  - "Every refusal covered before still holds"
priority: "high"
tags:
  - "trust-in-ci"
source: "ndx-capture"
---
