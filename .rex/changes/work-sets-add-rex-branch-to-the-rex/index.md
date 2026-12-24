---
id: "dbe27b81-9e5b-4326-98b8-4912b41d18b4"
type: "change"
title: "Work sets: add rex branch to the rex CLI command contract"
slug: "work-sets-add-rex-branch-to-the-rex"
summary: "CI on the branch work sets PR fails because the list of expected rex commands in a test does not include the new rex branch command."
intent: "Follow-up to cd3c07fd. CI on #1010 (run 49381332463, Linux and Windows root+llm-client) fails tests/e2e/cli-arg-contracts.test.js > rex CLI > does not expose unexpected commands: 'unexpected rex command: branch'. The PR added the rex branch command (add/remove/show) but REX_COMMANDS in tests/e2e/cli-arg-contracts.test.js was never updated. Add 'branch' to REX_COMMANDS, as 090a61513 did for 'ready'. Change nothing else."
acceptanceCriteria:
  - "REX_COMMANDS in tests/e2e/cli-arg-contracts.test.js includes \"branch\", and no other source or test file changes."
  - "tests/e2e/cli-arg-contracts.test.js passes."
touches:
  - "7de075e7-b519-4f53-a17d-d0eea465530b"
priority: "high"
source: "ci"
---
