---
id: "ac17323f-4a90-4718-9cdd-2c1364dbad21"
type: "task"
title: "Enforce a spawned child's network opt-in below fetch: guard outbound sockets and loopback redirects"
slug: "enforce-a-spawned-child-s-network-opt"
shortTitle: "Guard spawned children's sockets, not just fetch"
summary: "Commands the tests start are meant to stay off the internet unless a test allows it, but that rule only covered one way of making requests. This makes it cover every outgoing connection, including a redirect from a local server to the outside."
description: "Codex review of #1207 (should-fix, tests/fixtures/no-network/fetch-recorder.mjs:23). Reproduced: a child started with `hermeticEnv()` calls `http.get` for example.invalid and reaches DNS lookup with nothing recorded (this gap predates the stack); and native fetch on the loopback fast path follows a 302 from 127.0.0.1 to example.invalid (new in the stack). In the preload, guard outbound connections at the socket layer (as the in-worker guard already does with net.Socket.prototype.connect), so node:http, https, net and undici are covered; allow loopback, refuse or record anything else unless the test passed `{ network: true }`; and stop a loopback fetch from following a redirect off loopback (redirect: 'manual' on the fast path, or a per-hop check). Tests: a direct http request to a non-loopback host from a hermetic child is refused or recorded; a loopback redirect to an external host is not followed; a `{ network: true }` child still connects. Use stub lookups or loopback servers only; no real network."
acceptanceCriteria:
  - "A hermetic child's node:http request to a non-loopback host is stopped or recorded before DNS, with a test"
  - "A loopback fetch that redirects to a non-loopback host does not follow it, with a test"
  - "A child given `{ network: true }` still makes the request; loopback traffic is unaffected"
  - "Tests use no real network; no existing test skipped, weakened or deleted, no timeout raised"
priority: "medium"
tags:
  - "test-health"
  - "review-followup"
  - "network"
---
