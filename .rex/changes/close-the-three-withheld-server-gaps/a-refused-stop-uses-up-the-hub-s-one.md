---
id: "d21077fa-0911-4507-8458-650a2e15892f"
type: "task"
title: "A refused stop uses up the hub's one automatic restart"
slug: "a-refused-stop-uses-up-the-hub-s-one"
shortTitle: "Refused stop spends respawn budget"
summary: "After one failed attempt to stop an unresponsive server, the hub keeps trying instead of giving up for good."
description: "Review comment 4984589289 on children.ts healthCheck(). respawns was incremented before stopNow() and the stopped:false outcome ignored: the live pid prevented the spawn and MAX_RESPAWNS then blocked every later tick, with no further identity read. Fix: stop first, and count the respawn only when the stop went through."
acceptanceCriteria:
  - "A test with identity A at attach, one unavailable read before SIGTERM, then A again while status keeps failing shows respawns stays 0 after the refused stop and the next failed tick signals the server; it fails on the code before this task"
  - "A stop that went through still counts as the one respawn"
priority: "high"
source: "pr-review"
---
