---
"@n-dx/graview": patch
"@n-dx/hench": patch
"@n-dx/rex": patch
"@n-dx/sourcevision": patch
---

Test-only: every package e2e test now starts the n-dx CLIs through the hermetic test harness, so none of them read the developer's home folder, `PATH` or network.

The last 19 files on the spawn policy's exemption list are converted and the list is gone. The policy test now fails any package e2e file that starts a CLI with the worker's own environment.
