---
id: "22eb14ad-9eea-44e9-9786-856ce6afd117"
type: "task"
title: "Add an in-memory transport for web route test servers, proven against the real one"
slug: "add-an-in-memory-transport-for-web"
shortTitle: "In-memory route test transport"
summary: "Let the web route tests talk to their handlers without opening a port, so they run in the confined test gate, and prove the shortcut behaves exactly like a real server."
description: "Group 1a of the mock-network plan. Deferred until #1172, #1195 and #1207 merge; set back to pending then. Build on #1207's hermetic harness and unit-tier guard, not a second harness. Give startRouteTestServer (packages/web/tests/helpers/server-route-test-support.ts) an in-memory transport behind the same API and return shape (server, port, baseUrl, close), chosen by the helper rather than per file. A spike showed a real http.Server that never listens, fed through stream.duplexPair() via server.emit(\"connection\"), keeps Node's own HTTP parsing on both ends with zero listen() or socket connect calls; req.socket.remoteAddress is undefined there and must report the loopback peer. Callers using fetch(baseUrl + path) need no edits, so a fetch adapter or test dispatcher routes the helper's origin in memory and composes with the guard's fetch wrapper. #1207's unit-tier guard allows loopback connects, so it cannot prove the transport opens none; a scoped spy or strict mode does. This task only adds and proves the transport; moving callers is the next task (d7cc6f32). Network-specific assertions are not replaced by mocks (3da7b2db)."
acceptanceCriteria:
  - "With the in-memory transport, a route test that requests through fetch(baseUrl + path) makes no listen() and no socket connect, loopback included. A spy on net.Server.prototype.listen and net.Socket.prototype.connect scoped to the parity suite (or a strict guard mode that also counts loopback) proves it, and a negative control shows a real loopback connect attempt is detected even when the client catches its error."
  - "One shared parity suite runs unchanged against the real and in-memory transports and covers status codes, repeated headers (set-cookie), request bodies with content-length and chunked encoding, streamed responses read incrementally (SSE), a client abort observed by the handler, a handler that throws or rejects, the 404 fallback with its CORS header, and the Host and peer address the handler sees."
  - "A deliberately broken handler (wrong status, dropped header, truncated stream) fails the parity suite on both transports."
  - "close() releases every handle on both transports; no open handles remain at teardown."
  - "No test is skipped, excluded or weakened and no timeout is raised."
priority: "high"
tags:
  - "testing"
  - "loopback"
  - "network-mocks"
  - "web"
source: "ndx-capture"
---
