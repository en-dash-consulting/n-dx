---
"@n-dx/web": patch
---

Test-only: the manual-dashboard cleanup test judges the agent and vendor stand-ins dead when their connection to the test closes, not by process ID, so a PID Windows has reused no longer reads as a survivor or gets killed.
