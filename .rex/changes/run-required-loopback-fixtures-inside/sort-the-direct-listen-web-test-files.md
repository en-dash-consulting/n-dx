---
id: "cca6d705-3f06-431e-80ed-bf043e3bbdbd"
type: "task"
title: "Sort the direct-listen web test files into mockable and real-socket, and convert the first batch"
slug: "sort-the-direct-listen-web-test-files"
shortTitle: "Sort direct-listen web tests"
summary: "Decide, file by file, which remaining web server tests can drop their real port and which genuinely need one, then convert the easiest batch."
description: "Group 1c of the mock-network plan. 97 web test files call listen() directly; one also uses the route helper, leaving 96. 24 of them define a local startTestServer that copies the shared helper. Separately, 43 listening files in packages/web/tests/integration outside server/ are not in the bind-aware web excludes except two, so they fail with EPERM under sandbox.network \"none\" rather than being reported (static scan, unconfirmed). Decided: this task handles those files rather than a separate bug against #1207, and converted files stay in the integration tier. Measured on #1207 at 465fbc86e. Do not convert all files at once."
acceptanceCriteria:
  - "A committed inventory sorts each of the 96 files into in-memory or real-socket with a reason (WebSocket upgrade, raw socket, port conflict, bind family, proxying, MCP over HTTP, a child process that listens)."
  - "First batch: the 24 files with a local startTestServer copy move to the shared helper on the in-memory transport with unchanged assertions and stay where they are in the integration tier."
  - "Converted files pass in a confined Hench gate run with sandbox.network \"none\" on a scratch checkout, with the run log attached to the PR and no sandbox or trust setting changed; bind-aware excludes shrink and its tests are updated to match."
  - "The non-excluded listening files in tests/integration are confirmed in a confined run and each is either converted to the in-memory transport or listed as real-socket in the inventory for isolated execution; none is added to the bind-aware exclusions, and a test compares the exclusion sets before and after so no previously included file drops out."
  - "One converted file shows a deliberately broken handler still fails; further batches are proposed as their own tasks, not done here."
  - "No test is skipped, excluded or weakened and no timeout is raised."
priority: "medium"
tags:
  - "testing"
  - "loopback"
  - "network-mocks"
  - "web"
source: "ndx-capture"
blockedBy:
  - "22eb14ad-9eea-44e9-9786-856ce6afd117"
---
