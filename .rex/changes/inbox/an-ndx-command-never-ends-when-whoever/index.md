---
id: "fe388f6e-fded-494c-8fcc-8a4eccedaae1"
type: "change"
title: "An ndx command never ends when whoever reads its output stops reading"
slug: "an-ndx-command-never-ends-when-whoever"
summary: "When the output of any ndx command is cut off early, for example with head, the command doesn't end and keeps a whole processor core busy until somebody stops it."
intent: "Any `ndx` command whose output and error output go into the same pipe never ends when that pipe is closed early, and it uses a whole processor core: `ndx --help 2>&1 | head -1`. Two `ndx trust status` checks stayed like that for minutes. With the error output elsewhere the command ends.\n\nIn `packages/core/cli.js` the `uncaughtException` handler reports the failed write (`EPIPE`) with `console.error`, into the same closed pipe. That fails as well and calls the handler again, without end. Seen on main as of the 1.0.3 line with Node 22 on a Mac; the other packages' commands were not tried.\n\nWhen a write to the output or the error output fails with `EPIPE`, nobody reads anymore: end quietly, and report nothing into that pipe. Look at the handlers of rex, sourcevision and hench for the same thing."
acceptanceCriteria:
  - "`ndx --help 2>&1 | head -1` prints one line and the command ends by itself"
  - "A command that fails for another reason still says why and has its exit code"
source: "ndx-capture"
---
