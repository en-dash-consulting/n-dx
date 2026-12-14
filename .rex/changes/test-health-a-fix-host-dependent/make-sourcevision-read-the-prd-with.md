---
id: "3dab4a1a-7cf4-48b2-b078-5976653d3d69"
type: "task"
title: "Make sourcevision read the PRD with its own install's rex and keep static runs off the network"
slug: "make-sourcevision-read-the-prd-with"
summary: "Fixes the bug where a command promised to make no network request can still contact the npm registry, and where a dev build reads the plan with whichever copy of rex is installed globally."
description: "`packages/sourcevision/src/analyzers/branch-work-collector.ts` (`readPRDViaRex`) spawns `rex tree --format=json` by bare name, so PATH decides which rex runs. That child runs its own update check. Resolve the rex CLI belonging to the same install, and make sure the child of a static run (`init --no-llm`, `analyze --fast`, `plan --no-llm`) does no update check. Reproduce first: put another checkout's `rex` on PATH and run `tests/e2e/cli-init.test.js`."
acceptanceCriteria:
  - "The five `ndx init --no-llm` network cases in tests/e2e/cli-init.test.js pass with another install's `rex` and `ndx` on PATH"
  - "A test puts a decoy `rex` on PATH and asserts sourcevision does not execute it"
  - "`ndx analyze --fast .` records no fetch through the fetch recorder when a decoy `rex` is on PATH"
priority: "high"
source: "ndx-capture"
---
