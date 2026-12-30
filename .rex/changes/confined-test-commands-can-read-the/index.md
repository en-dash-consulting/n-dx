---
id: "79302d55-338c-4144-9bda-c7bd63876328"
type: "change"
title: "Confined test commands can read the project's own PRD and hench config"
slug: "confined-test-commands-can-read-the"
shortTitle: "Read-only PRD and hench config in sandbox"
summary: "Lets tests running inside hench's sandbox read the project's own plan and hench settings, which some self-checks need, while run records and anything hench writes stay hidden and nothing there can be changed."
intent: "Found by the loopback lane (5d2f01d8). Inside the tool sandbox, maskedProjectPathsFor(\"tool\") in packages/llm-client/src/sandbox.ts returns [.hench, .rex, .ndx], and the Seatbelt profile's final block denies file-read* and file-write* on all three (bwrap covers each with an empty tmpfs). Measured at ea4fc523c with the real tool profile for this worktree: `ls .rex` and `cat .hench/config.json` both fail with \"Operation not permitted\"; stat still works. Two tests that read the checkout's own tracked state fail in the confined gate: tests/e2e/prd-line-endings.test.js (.rex/**/*.md and .hench/config.json from process.cwd()) and packages/llm-client/tests/unit/repo-trust.test.ts \"requires review of this repository's own run posture and assistant grants\" (evaluateRepoTrust on the repository root).\n\nSafe narrowing, decided: tool children get read-only access to the PRD directory (.rex/, or .ndx/rex/ on the .ndx layout) and to the hench config file alone (.hench/config.json, or its .ndx equivalent). Everything that is tracked there is already readable to a confined child through .git, so this reveals nothing new. Stays hidden: .hench/runs/ (run records and full transcripts, which the gate's completion decisions read), .hench/mcp/, .hench/locks/, usage-cursors, session-cache.json, the rest of .ndx/ and the operator's local config. Writes stay denied everywhere under all three: a child that could write the PRD could forge task status or break hench's PRD lock."
acceptanceCriteria:
  - "A confined tool child can read the PRD directory and the hench config file in both layouts, and cannot write to either."
  - "Run records, per-run MCP config, locks, usage cursors, the session cache, the rest of .ndx/ and the local config stay unreadable to tool children."
  - "tests/e2e/prd-line-endings.test.js and the llm-client repo-trust own-repository test pass inside the confined gate."
touches:
  - "dde6d1c4-a1bd-4dfe-9af8-0ec057addf16"
priority: "high"
discoveredFrom: {"item":"5d2f01d8-b803-4af3-8538-075a12c09468"}
tags:
  - "hench"
  - "llm-client"
  - "sandbox"
source: "ndx-capture"
---
