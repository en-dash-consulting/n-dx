---
"@n-dx/web": patch
---

Test-only: on Windows, the dashboard test helper stops the dashboard by killing its process tree instead of waiting on a PowerShell process query, which could freeze a test for tens of seconds and time out the manual-dashboard cleanup test.
