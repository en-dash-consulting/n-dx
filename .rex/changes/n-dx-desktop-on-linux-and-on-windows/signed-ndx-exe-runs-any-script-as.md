---
id: "dfe223fa-8174-45b5-a44d-3c61788fc6d9"
type: "task"
title: "The signed ndx executable runs any script it is given as Node.js"
slug: "signed-ndx-exe-runs-any-script-as"
shortTitle: "ndx's Node mode stays open"
summary: "The signed ndx runs any .js file passed as its first argument, as node would."
description: "Found by the security review of PR #1202 (verdict: should-fix, to decide). launcher.cjs's Node mode runs any existing .js/.mjs/.cjs file given as the first argument, so a signed ndx.exe can run someone else's script under En Dash's signature. Proposed fix: run only scripts under the unpacked runtime."
acceptanceCriteria:
  - "Either Node mode accepts only n-dx's own scripts, or the reason it cannot is recorded"
priority: "low"
tags:
  - "desktop"
  - "release"
  - "ndx-adversarial-review"
  - "severity:low"
source: "ndx-adversarial-review"
---
