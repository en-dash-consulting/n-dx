---
id: "8bf33b23-6143-4029-a9ae-f2465f2bc864"
type: "task"
title: "Trust covers only what was shown, and what runs can be stopped"
slug: "trust-covers-only-what-was-shown-and"
summary: "Allowing a project's settings counts only for the settings on the page. An app that runs keeps its Stop button and is not ended by a slow answer from git."
description: "Starts from pull request 1295 (`feat/desktop-ui-result`), with every task before it merged in.\n\n1. `POST /api/trust/accept` ignores the digest the page sends and trusts whatever is there now. The correction exists in part 9: take `expectDigest` and `RepoTrustMovedError` in `packages/llm-client/src/repo-trust.ts` and the 409 in `packages/web/src/server/routes-trust.ts`, with their tests, from `git show 73c7c1fc0:<path>`, unchanged, so that merging part 9 later has nothing to settle. Without a digest it goes on as before for the dashboard. The new pages never call it without one. A test with the real route and a trust store of its own changes the settings between looking and allowing: 409, and nothing recorded.\n2. `listWorktrees` in llm-client answers `[]` when git fails or takes over five seconds, and `WorkspaceRegistry.doRefresh()` takes that for the removal of every other worktree; since this part that also ends the apps and builds running there. A list without the anchor's own folder is a failed look: keep the last one, tear nothing down, try again at the next look. In a folder that is no repository there is only the anchor, as now. Test with a real command running in a linked worktree: a failed look, a good one, and then a real removal, which alone ends it.\n3. `pages-result.tsx` draws the only \"Stop it\" inside the result of a request that is there. While the answer offers `stop-trying`, there is a way to stop: on this page also when the request is gone or the plan can't be read, and wherever the pages say what runs on this computer. Starting stays with a real result.\n4. `run-slot.ts` says `running` before the keeper is started. When the start throws, the project can't start anything again until the server restarts, and Stop says it worked. Say `running` once it has started, or put the slot back with the reason.\n5. `findLocalUrl` cuts `http://localhost:3000/docs/Foo_(bar)` to `…Foo_(bar`. Strip a closing bracket only when nothing in the address opened it. `(http://localhost:3000/docs/Foo_(bar))` gives `…/Foo_(bar)`.\n\nFor every point: write the test that fails first, then the smallest change that makes it pass. Keep to the points; note anything else in the run's summary. A patch changeset for each published package that changes. In a test file that starts processes, also through a helper, every recursive removal is written `{ recursive: true, force: true, maxRetries: 10, retryDelay: 100 }`. Everything a person reads is plain American English with no internal names."
acceptanceCriteria:
  - "Settings that changed since they were shown are never trusted, tested on the real route"
  - "A failed or slow look at the worktrees ends nothing that runs; removing a worktree does"
  - "While an app runs there is a Stop button, also when its request is gone or the plan can't be read"
  - "After a start that threw, the reason is shown and the next start works"
  - "Addresses with balanced brackets stay whole, alone and inside a sentence"
priority: "high"
source: "ndx-capture"
blockedBy:
  - "247130f9-8d07-4e3b-83f1-bfac1eb6b1e9"
  - "3ffca351-7703-4978-9f4b-cfae781c827d"
  - "31488acb-743e-4252-88db-a5d01e4d951b"
---
