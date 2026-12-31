---
id: "c6599d5d-b294-4c04-842d-fff58792e3dd"
type: "task"
title: "Make the cycle, coupling and cohesion checks able to fail"
slug: "make-the-cycle-coupling-and-cohesion"
summary: "One architecture check compares names that never match, and another skips two of our largest code groups for an outdated reason. This fixes both and tests that each check catches a planted problem."
description: "All in the zone gates of tests/e2e/architecture-policy.test.js, from review of PR 1263. Each was confirmed on the committed baseline.\n\n1. COUPLING. COUPLING_FREE_FAMILIES and FOUNDATION_FAMILIES hold \"packages-hench\" style names; packageFamily() returns the folder name (\"hench\"), so no violation can ever be recorded. Use the real names: hench, rex, sourcevision; llm-client, lang-kit. The baseline must still pass.\n2. CYCLES. CYCLE_EXCEPTIONS exempts web-server and web-viewer (621 files) because \"the multi-package web zone\" starts with a rex file. In this baseline web is four files, all in packages/web. A planted rex-cli -> web-server -> rex-cli cycle passes. No entry is needed on this baseline: empty the map, keep it, and add a staleness test like the one COHESION_EXCEPTIONS has (an entry is stale when its zone is gone, or when the gate passes without it).\n3. COHESION. The gate walks the folders in .sourcevision/zones. Use the current top-level zones in zones.json as the list, and fail when one has no summary.json; a missing one is skipped silently today. The staleness test uses the same list.\n4. PINS. Four pins in .n-dx.json (assistant-assets.js, assistant-integration.js, claude-integration.js, codex-integration.js in packages/core) target a zone `core` that does not exist. The scan skips them, and the gates remap those files to `core`, which is no production zone, so their imports leave the cycle and coupling checks. The scan put all four in orchestration-core without the pins: delete the pins. Add a check that every pin names a zone in zones.json, so a pin cannot hide a file from the gates.\n\nMove the gate logic the tests need into plain functions in a helper under tests/helpers (zone-type.js is the neighbour), taking the zones data, types and pins as arguments. Then test each with small planted data: an inter-family crossing, a cycle through web-server, a zone below the cohesion floor, a zone without a summary, a pin to a missing zone, a stale exception. Keep the gates' failure messages. Behaviour for the stale-import filter and the intra-package skip stays as it is.\n\nUpdate TESTING.md \"Which architecture gates run where\" for the new checks, in a line or two. Do not run any analysis and change nothing under .sourcevision. No changeset: only tests, docs and repo config change."
acceptanceCriteria:
  - "A planted hench to sourcevision crossing fails the coupling gate"
  - "A planted cycle through web-server fails the cycle gate, and CYCLE_EXCEPTIONS is empty with a staleness test"
  - "The cohesion gate reads the current zones and fails when one has no summary"
  - "No pin in .n-dx.json names a missing zone, and a check keeps it so"
  - "Every zone gate passes on the committed baseline with none skipped"
priority: "high"
tags:
  - "trust-in-ci"
source: "ndx-capture"
---
