---
id: "b0bc36aa-c2b4-4784-9ee6-387b93ffb719"
type: "task"
title: "Stop the extension-fixture test from leaving its project servers running"
slug: "stop-the-extension-fixture-test-from"
summary: "One of our tests can leave small web servers running on the machine after it ends. This makes the test stop every server it started, so repeated runs do not pile up background processes."
description: "tests/e2e/extension-fixture.test.js leaves a project server (`packages/web/dist/cli/index.js serve --port=0 <repo>`, reparented to pid 1) behind when it runs inside hench's sandbox; 17 were found after a day of runs, none from runs outside the sandbox. The hidden afterAll of the hub suite reads project-server pids only from GET /api/hub/projects, and its own catch comment says the last test has already stopped the hub, so those pids are never swept.\n\nRecord every project-server pid while the hub is up, including the server of the hub that the abrupt-hub-death test restarts, and sweep the recorded pids in afterAll. Sweep only pids this test recorded: never match processes by name. Change only this test file.\n\nWhy the server outlives `ndx hub stop` only inside the sandbox is unconfirmed. If the cause turns out to be a product bug in hub stop, do not widen this task: say so in the run summary."
acceptanceCriteria:
  - "The test records the pid of every project server while the hub is up, including the server running after the abrupt-hub-death test restarts the hub, and before the last test stops the hub."
  - "afterAll stops every recorded project-server pid that is still alive, even when the hub has already stopped, and waits for it to exit."
  - "Only pids the test recorded are signalled; no process is matched by name or command line."
  - "Every existing assertion stays, no test is skipped and no timeout is raised."
  - "tests/e2e/extension-fixture.test.js passes, and a run of it inside hench's sandbox leaves no process whose command line names an ndx-e2e-extension-fixture directory."
priority: "medium"
tags:
  - "tests"
  - "test-health"
---
