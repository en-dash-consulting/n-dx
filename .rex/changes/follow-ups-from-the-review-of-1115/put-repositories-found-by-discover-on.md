---
id: "a52497c1-a1cb-4e0b-8974-debe0d05d341"
type: "task"
title: "Put repositories found by --discover on the same layout ndx analyze uses"
slug: "put-repositories-found-by-discover-on"
description: "ndx analyze puts a fresh repository on .ndx/sourcevision, but --discover (through sv analyze) puts fresh clones on the legacy .sourcevision/, and a later ndx init keeps them on the legacy layout."
acceptanceCriteria:
  - "A fresh repository analysed by --discover uses the same layout as ndx analyze"
  - "A test checks the layout"
priority: "low"
source: "ndx-adversarial-review"
---
