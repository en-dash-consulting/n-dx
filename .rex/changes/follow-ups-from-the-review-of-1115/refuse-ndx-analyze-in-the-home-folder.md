---
id: "a876cfeb-2e86-4e90-969c-64ecbce10c1f"
type: "task"
title: "Refuse ndx analyze in the home folder or the n-dx home without an explicit directory"
slug: "refuse-ndx-analyze-in-the-home-folder"
description: "Run from ~ with no directory argument, ndx analyze no longer refuses: it writes into the n-dx home (~/.ndx/sourcevision), scans the whole home folder and spends model tokens in default mode. On a machine whose n-dx home is the legacy ~/.n-dx, it creates ~/.ndx and silently moves the n-dx home there."
acceptanceCriteria:
  - "ndx analyze refuses to analyse the home folder or the n-dx home unless told to explicitly, and says how"
  - "It never creates or moves the n-dx home"
  - "A test covers a run from a home folder holding a legacy ~/.n-dx"
priority: "high"
source: "ndx-adversarial-review"
---
