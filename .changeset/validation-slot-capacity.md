---
"@n-dx/hench": patch
"@n-dx/core": patch
---

`NDX_VALIDATION_SLOTS` lets the host validation slot (`hench.testGate.hostSlot`) admit several test runs at once on one machine, instead of queueing every worktree's gate behind one.

Set it once per machine in your shell profile, a whole number from 1 to 64, for example `export NDX_VALIDATION_SLOTS=3` beside `export NDX_TEST_MAX_WORKERS=4` on a 10-core machine. Unset or empty keeps today's one run at a time. Any other value (`0`, `-1`, `2.5`, `abc`, `65`) prints a warning once and is read as 1. Hench passes the variable to the test commands it runs and to the vendor CLI session.

Run 2 and up each hold a `lane-<k>/holder.json` under the slot directory; the first still holds the slot directory's own `holder.json`, so an older n-dx build on the same machine counts as one of the runs and never shares it. With more than one slot, a waiting run prints `Waiting for one of <N> validation slots, held by …` and lists every holder. `ndx config --help` documents the variable next to `hench.testGate.hostSlot`.
