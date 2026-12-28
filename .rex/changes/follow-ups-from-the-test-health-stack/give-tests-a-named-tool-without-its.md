---
id: "d3f79fd0-423c-4ecd-ba5b-24a56f1e5bb0"
type: "task"
title: "Give tests a named tool without its whole folder"
slug: "give-tests-a-named-tool-without-its"
description: "Thread: https://github.com/en-dash-consulting/n-dx/pull/1207#discussion_r5024435238. hermeticEnv(process.env, { tools: [\"npm\"] }) in tests/hermetic-harness.mjs appends the directory the tool was found in. npm lives beside node, so a global ndx, rex, claude or codex there becomes visible to the CLI under test. tests/e2e/extension-fixture.test.js uses it. Entries come after the allow-list, so node and git cannot be shadowed.\n\nLink the named tool into the harness bin directory, as node and git are. npm needs its sibling node_modules/npm, so use a small wrapper or run npm-cli.js with node."
acceptanceCriteria:
  - "With tools: [\"npm\"], a decoy ndx, rex, claude and codex beside npm are not found on the child's PATH, and npm runs"
  - "extension-fixture.test.js passes on Linux, macOS and Windows"
priority: "low"
source: "review of #1207"
---
