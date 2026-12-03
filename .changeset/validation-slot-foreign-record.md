---
"@n-dx/hench": patch
---

An older `ndx work` build now waits on the host validation slot when a newer build holds it, instead of taking the slot and running its tests at the same time.

A slot record this build cannot read in full (another protocol version, or a field it does not know) is judged by the holder pid, child pid and boot time it still carries: kept while either process runs, reclaimed once both are gone or the machine has rebooted. Only a record that names no holder pid is reclaimed outright. A nested validation also recognises such a holder's token. The repository's own test runner applies the same rule.
