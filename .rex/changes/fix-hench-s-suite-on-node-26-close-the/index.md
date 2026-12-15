---
id: "c6c4dedc-e2bf-4b6b-b2f8-9ffda28d22bc"
type: "change"
title: "Fix hench's suite on Node 26: close the file handle in the ENOSPC run-log test"
slug: "fix-hench-s-suite-on-node-26-close-the"
shortTitle: "hench suite clean on Node 26"
summary: "Node 26 turns a file left open for the garbage collector into an error. One hench test leaves such a file open, so the hench suite fails on Node 26 even though every test passes, which would fail CI's new Node 26 jobs."
intent: "Follow-up to the Node 26 change: its full test run on Node 26 found it. Test-only; hench's own code closes the file correctly."
acceptanceCriteria:
  - "The hench suite runs on Node 22 and on Node 26 with no unhandled errors"
touches:
  - "84562611-0193-412e-8642-7f5b0fab1d85"
priority: "high"
discoveredFrom: {"item":"e56a43b5-2ebd-4d58-86f8-7d089082cd97"}
source: "ndx-capture"
---
