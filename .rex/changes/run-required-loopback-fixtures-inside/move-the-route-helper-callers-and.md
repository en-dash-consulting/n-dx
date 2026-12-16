---
id: "d7cc6f32-6242-4119-823b-a2304c45fcd1"
type: "task"
title: "Move the route-helper callers and loopback-only web unit tests to the in-memory transport"
slug: "move-the-route-helper-callers-and"
shortTitle: "Move route tests off real ports"
summary: "Switch the web route tests that only need to call a handler onto the in-memory transport, so the confined test gate runs them instead of skipping them."
description: "Group 1b of the mock-network plan. Covers the 68 startRouteTestServer callers (48 in packages/web/tests/integration/server, 20 elsewhere in tests/integration) and the three web unit files the register marks listens: tests/unit/hub/new-project-route, hub/oauth-callback and request-security. 31 of the 68 mention sockets, event streams or node:http (most for types only); 6 make requests without fetch (http.request, net, WebSocket, raw socket). Measured on #1207 at 465fbc86e. Decided: converted route tests stay where they are in the integration tier (many also start child processes, which are outside this work); the three unit files stay unit tests and lose their listens rows. Network-specific assertions keep a real socket (3da7b2db)."
acceptanceCriteria:
  - "Each of the 68 callers is recorded as moved or kept with a reason; each of the 31 socket, event-stream or node:http files is reviewed one by one, and the 6 non-fetch callers keep a real socket unless their request moves to fetch without weakening what it checks."
  - "Moved files pass with listen() trapped and no socket connect, loopback included, shown by the same scoped spy as the transport task, and in a confined Hench gate run with sandbox.network \"none\" on a scratch checkout; the run log is attached to the PR and no sandbox or trust setting is changed."
  - "scripts/run-vitest-bind-aware.mjs stops excluding the moved files (its scan detects the real transport, not the helper's name), and tests/unit/run-vitest-bind-aware.test.js and tests/integration/bind-aware-exclude-env.test.js are updated to match."
  - "The listens rows for the three web unit files are removed from tests/unit-tier-register.md; a file that still needs a real socket keeps its row with a reason, and the register only shrinks."
  - "For one moved file, a deliberately broken route handler still fails its test on the in-memory transport."
  - "No test is skipped, excluded or weakened and no timeout is raised."
priority: "high"
tags:
  - "testing"
  - "loopback"
  - "network-mocks"
  - "web"
source: "ndx-capture"
blockedBy:
  - "22eb14ad-9eea-44e9-9786-856ce6afd117"
---
