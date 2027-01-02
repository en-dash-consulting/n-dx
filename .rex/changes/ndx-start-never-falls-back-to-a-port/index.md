---
id: "9307f88f-4ac2-4c7a-9976-d52991643e8b"
type: "change"
title: "ndx start never falls back to a port browsers block, and says where the server runs when its PID file cannot be written"
slug: "ndx-start-never-falls-back-to-a-port"
shortTitle: "Skip browser-blocked fallback ports"
summary: "When a dashboard has to move to another port, it can land on one that browsers refuse to open, so its link does not work. This skips those ports, explains a start that fails halfway, and makes the new port tests dependable."
intent: "Five review comments on PR #1311 at 4a28837bb, each reproduced or confirmed.\n\n1. BLOCKED PORTS. With 5999 taken and 6000 free, both findRelocationPort (packages/core/web.js, also on main) and findAvailablePort (packages/web/src/server/port.ts) pick 6000. Browsers and Node's fetch refuse it (\"bad port\", https://fetch.spec.whatwg.org/#port-blocking), so the dashboard link cannot be opened. 5059 to 5060, 3658 to 3659 and 10079 to 10080 do the same. Skip blocked ports wherever ndx picks a port itself: both scans, and an ephemeral answer if the OS ever gives one. A port the user asked for is still used as today. Core spawns packages and must not import them, so each side keeps its own list, as with PORT_RANGE_START; add a root test that the two lists are equal and that Node's fetch refuses each listed port. Take the list from the spec, not from memory; the fetch test shows a wrong entry. Nothing in 3117-3200 is blocked.\n\n2. LOST MESSAGE. In runWeb (packages/core/web.js), if writePidFile throws after the background server has bound (reproduced with .n-dx-web.pid as a directory: EISDIR, exit 1, empty stdout), nothing says the server is running. On that failure print the move line if it moved, and say the server is running, with its port and PID, then let the error fail the command as now. A successful start, and the restart after a rebuild, still print the move line exactly once.\n\n3. PORT-THIEF FIXTURE. tests/fixtures/port-thief/preload.mjs exits with EADDRINUSE, recording nothing, when something else takes the port first. Wait, with a fixed limit inside the CLI's 30 s, until the preload owns the port, then record it and let the server go on. If the limit passes, fail with a message that says so. The test still requires a recorded takeover.\n\n4. THREE-SERVER TEST. In port-lost-at-listen.test.ts the drivers need not choose the same port: another process can take the first one's candidate, and a requested 65535 gives each its own ephemeral port. Have the test own one port, send every driver's first listen to it through the existing hook so that all of them lose, release them together, and let the real allocator handle the retries from one taken requested port. Choose that requested port below the ephemeral range, as occupyPairBelowEphemeral in port.test.ts does (share the helper rather than copy it). Assert that each lost its first listen and that the three final ports differ.\n\n5. TEST GATE. scripts/run-vitest-bind-aware.mjs scans only tests/integration/server/ for listeners (TESTING.md). Move port-lost-at-listen.test.ts there and fix its relative paths and WEB_PKG. occupyPort must reject on the server's error event instead of waiting for the 90 s timeout. With loopback refused, the gate must list the file as excluded.\n\nUse free ports found at run time where a fixed port such as 5999 or 6000 may be in use on the machine: inject the availability probe, or try several blocked ports. Only tests added by this PR may change; every other test, assertion and timeout stays as it is. No skips, no retries of assertions, no raised timeouts.\n\nCHANGESETS, following .claude/skills/ndx-release-notes/SKILL.md: one new patch changeset for @n-dx/core for the blocked ports; say in .changeset/server-stays-near-requested-port.md (unreleased, from this PR) that the server skips them too; put the PID-file message in .changeset/start-here-names-bound-port.md (also from this PR) or a new one, whichever reads better."
acceptanceCriteria:
  - "With 5999 taken and 6000 free, findRelocationPort and findAvailablePort both pick 6001; tests cover this on both sides and fail without the fix"
  - "A root test fails when the two blocked-port lists differ, or when Node's fetch accepts a listed port"
  - "A port the user asked for is still used, blocked or not"
  - "When the PID file cannot be written, the output names the occupant it moved past, the bound port and the PID, and the command still fails; a test covers this and fails without the fix"
  - "Successful starts print the move line exactly once, as before"
  - "The port-thief preload survives a port that is briefly held by another process, and the e2e still requires a recorded takeover"
  - "In the three-server test every driver loses its first listen to a port the test holds, whatever else uses ports on the machine, and the three final ports differ"
  - "port-lost-at-listen.test.ts is in tests/integration/server/, the bind-aware runner excludes it when loopback is refused, and its port helper rejects on a listen error"
  - "Tests, assertions and timeouts that are on main are unchanged"
  - "The changesets describe the visible effect and pass the changeset policy test"
touches:
  - "5ec16345-5c46-4197-9fa3-bcb50d58ce19"
priority: "high"
discoveredFrom: {"item":"85d5cc6b-5e7c-453f-a89e-6b6b53d34661"}
tags:
  - "core"
  - "web"
  - "tests"
source: "ndx-capture"
---
