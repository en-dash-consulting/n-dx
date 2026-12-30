---
id: "ec8bf951-a244-4d27-beb8-81e172366fb1"
type: "task"
title: "Give tool children read-only access to the PRD directory and the hench config file"
slug: "give-tool-children-read-only-access-to"
shortTitle: "Read-only PRD for tool children"
summary: "Changes the sandbox so tests can read the project's plan and hench settings but still cannot change them or see hench's run history."
description: "See the parent change for cause and evidence. In packages/llm-client/src/sandbox.ts, tool children currently get .hench, .rex and .ndx masked whole (maskedProjectPathsFor(\"tool\")). Replace that for kind \"tool\" with: masked (no read, no write) .hench and .ndx except the paths below; read-only the PRD directory (legacy .rex/, ndx-layout .ndx/rex/, from resolveLayout rather than spelled) and the hench config file (legacy .hench/config.json and its .ndx equivalent). Seatbelt: keep the masked deny block last for what stays hidden, then a later (allow file-read*) for the read-only paths and a (deny file-write*) after it, mirroring how the validation slot is re-opened after the ndx-home deny; a later rule wins in SBPL. bubblewrap: --ro-bind the PRD directory instead of covering it with tmpfs, and for .hench keep the tmpfs and --ro-bind the config file into it when it exists. Run records (.hench/runs/), .hench/mcp/, .hench/locks/, usage-cursors, session-cache.json, the rest of .ndx/ and the local config stay unreadable. The vendor-cli and git-hook kinds keep their current rules. Update the sandbox.ts module comment and the README OS sandbox section where they say .rex/ is masked for tool children."
acceptanceCriteria:
  - "Profile tests in llm-client: for kind tool in both layouts, the Seatbelt profile lets a child read the PRD directory and the hench config file and denies writing them, and still denies reading .hench/runs, .hench/mcp, .hench/locks and the local config; the bwrap plan read-only binds the PRD directory and the config file and keeps a tmpfs over .hench."
  - "A live test (skipped only where no sandbox backend exists, like the existing live tests) shows a confined child reads .rex and .hench/config.json, fails to write them, and fails to read a file under .hench/runs."
  - "tests/e2e/prd-line-endings.test.js and packages/llm-client/tests/unit/repo-trust.test.ts pass when run inside the tool sandbox."
  - "The sandbox.ts module comment and the README OS sandbox section describe the new read-only access; vendor-cli and git-hook rules are unchanged."
  - "A patch changeset for @n-dx/llm-client, written per .claude/skills/ndx-release-notes/SKILL.md."
  - "No test is skipped, excluded or weakened and no timeout is raised."
priority: "high"
tags:
  - "llm-client"
  - "sandbox"
source: "ndx-capture"
blockedBy:
  - "1751b03c-ad84-4ff0-9b2e-33532b2ab94f"
  - "d7cf1f8e-caa9-4e07-929c-6d7e74d58f8a"
---
