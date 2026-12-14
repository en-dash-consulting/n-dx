---
id: "d09598e1-97cc-4799-aafd-62d416ff0b63"
type: "task"
title: "Include readCodexEffectiveConfig in the 263-export Hench gateway budget"
slug: "raise-the-hench-llm-gateway-export"
summary: "Puts back the gateway limit and docs that this PR's export needs, now that main has raised the same limit."
description: "At main 3901c045b the Hench gateway already has 262 exports including HOME_SECRET_DIRS. Preserve the existing rationale and add the shared Codex config reader as export 263. The prior gate failure remains part of the history."
acceptanceCriteria:
  - "The Hench llm-gateway test has maxExports 263 with the reader rationale before the existing main explanation."
  - "The gateway table documents 263 with the reader paragraph after disableCwdCommandSearch."
  - "The architecture policy, CLI-dev and scheduler startup suites pass. Only the policy test, gateway documentation and this Rex task change."
priority: "high"
source: "ndx-capture"
---
