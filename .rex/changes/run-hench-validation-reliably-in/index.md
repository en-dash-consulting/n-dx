---
id: "561313c3-deb2-4990-9dad-b68057a6fd95"
type: "change"
title: "Run Hench validation reliably in sandboxed Git worktrees"
slug: "run-hench-validation-reliably-in"
shortTitle: "Reliable validation in sandboxed worktrees"
summary: "Teams working in separate checkouts need to tell a broken change from a check that could not run. Give them a reliable result without opening access to other projects or the network."
intent: "During the Codex worktree review in #1107, the mandatory Hench gate queued for about 45 minutes, then spent 30 minutes running the root suite before timing out. A tracked-file lookup succeeded on the host and exited 128 in the validation sandbox. Tests waiting for a local listener repeatedly hit 120-second deadlines. The checkout was untrusted, so Hench selected the detected npm test command. These observations concern Hench's shared validation process across vendors. They do not establish that every failure has the same cause. Deliver one implementation PR per task in dependency order through ndx work. Keep agent commit ownership, MCP approvals, vendor login and automatic trust changes outside this stack."
acceptanceCriteria:
  - "Run a repository's mandatory gate in an ordinary checkout and a linked worktree with equivalent fixtures. A passing suite can finish, a failing assertion blocks completion and unavailable required checks are never reported as passing."
  - "Confined validation can read the assigned checkout's tracked state while Git control files, unrelated checkouts, credentials and external network access stay protected. No blanket trust, sandbox or test exclusions are needed."
  - "Operators can distinguish time waiting for the validation slot from execution, see the command's source and identify a blocked prerequisite without reading a full test log. Preserve the existing explicit opt-out and never-launched command semantics."
  - "Record reproducible before and after evidence for each linked implementation PR and verify the final chain through Hench's actual gate. Separate host-only results and unverified platforms from sandbox results."
touches:
  - "dde6d1c4-a1bd-4dfe-9af8-0ec057addf16"
  - "1bb0333a-d834-4e68-81d6-d728c2f8fcef"
priority: "high"
tags:
  - "hench"
  - "validation"
  - "worktrees"
source: "ndx-capture"
---
