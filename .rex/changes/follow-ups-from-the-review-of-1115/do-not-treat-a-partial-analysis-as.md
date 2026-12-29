---
id: "9d640416-0167-4864-9748-5a4a48137c16"
type: "task"
title: "Do not treat a partial analysis as current"
slug: "do-not-treat-a-partial-analysis-as"
description: "isAnalysisCurrent accepts a killed or failed analysis as current, so a repository that timed out once is reported 'analysis current' on the next run and its partial output is aggregated."
acceptanceCriteria:
  - "Only an analysis that finished is current; a killed, timed-out or failed one is redone"
  - "A test covers a timed-out repository on the next discover"
priority: "medium"
source: "ndx-adversarial-review"
---
