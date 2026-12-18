---
id: "9e76515c-2291-463f-90af-1dbac654f8fb"
type: "task"
title: "Fix the inner .gitignore claim in #1115's changeset"
slug: "fix-the-inner-gitignore-claim-in-1115"
description: "The changeset says 'Existing projects gain that one file on their next analysis'. That is false: sv analyze calls cmdInit only when manifest.json is missing."
acceptanceCriteria:
  - "The changeset states when the inner .gitignore is written, or the code writes it on every analysis as promised"
priority: "low"
source: "ndx-adversarial-review"
---
