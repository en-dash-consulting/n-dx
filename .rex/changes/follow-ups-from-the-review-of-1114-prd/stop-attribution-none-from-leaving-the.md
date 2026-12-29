---
id: "7ee26964-de23-4c1e-9030-e96b7c831c81"
type: "task"
title: "Stop attribution none from leaving the previous editor on an edited item"
slug: "stop-attribution-none-from-leaving-the"
description: "With attribution none, or name when git has no user.name, an edited node gets a new lastModified but keeps the previous editor's lastModifiedBy, so the stored pair names the wrong person. The web sidecarDecisionFields, for one, logs approvedBy as the wrong operator. Needs a design call: clear the field, or write a neutral value."
acceptanceCriteria:
  - "After an edit under none (or name with no git user.name), lastModifiedBy no longer names an earlier editor"
  - "sidecarDecisionFields records no wrong approver"
  - "Tests cover both cases"
priority: "medium"
source: "ndx-adversarial-review"
---
