---
id: "6e68d095-e88c-4ede-967b-c4b7b351b835"
type: "subtask"
title: "Move the stand-in liveness probe test to the integration tier and make the registration check order-free"
slug: "move-the-stand-in-liveness-probe-test"
shortTitle: "Move liveness probe test to integration tier"
summary: "The new test for the cleanup check starts programs and opens a network port, which the unit test tier is about to forbid. This moves it to the integration tier and removes one spot where the test could fail just because two programs started in a different order."
description: "Follow-up to commit 7b4acdecb (run e6187e9c).\n\n1. packages/web/tests/unit/helpers/stand-in-liveness.test.ts spawns node processes and listens on a TCP port. PR #1207 (Test health A) adds a unit-tier guard that fails any tests/unit/ file doing that unless it is on tests/unit-tier-register.md, and that register only shrinks. Move the file, unchanged in what it asserts, to packages/web/tests/integration/helpers/stand-in-liveness.test.ts (fix the import path to ../../helpers/stand-in-liveness.js). The helper packages/web/tests/helpers/stand-in-liveness.ts stays where it is.\n2. packages/web/tests/integration/manual-dashboard-cleanup.test.ts asserts `expect(probe.alive()).toEqual([...STAND_INS])`, and the probe lists names in the order they registered. The agent usually registers before the vendor it spawns, but nothing guarantees it on a loaded Windows runner. Compare without order (e.g. sort both sides), and keep the assertion as strict about which names are present.\n\nTest only. Keep the existing changeset as it is; do not add another. Never skip, weaken or delete a test, and never raise a timeout."
acceptanceCriteria:
  - "No file under packages/web/tests/unit/ added by 7b4acdecb spawns a process or listens on a port; the liveness probe test lives under packages/web/tests/integration/ with the same three cases and assertions"
  - "The initial registration check in manual-dashboard-cleanup.test.ts passes whichever stand-in registers first, and still fails if either is missing or an extra name appears"
  - "Both moved and changed files pass; no timeout is raised and no assertion is loosened beyond ignoring order"
tags:
  - "web"
  - "flaky-test"
  - "unit-tier"
---
