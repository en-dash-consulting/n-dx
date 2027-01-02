---
"@n-dx/core": patch
"@n-dx/hench": patch
"@n-dx/web": patch
---

`ndx work --task=<id> --reset-deferred` now resets only that task and the change it belongs to, not everything else you had put off.

`--dry-run` and `--resolve` show the same. Without `--task`, every deferred or failing task is still reset. A build of a deferred task from the dashboard passes both flags, so it leaves your other deferred tasks alone too.

Soft freeze: with `--task`, `--reset-deferred` of `ndx work` resets fewer items than before.
