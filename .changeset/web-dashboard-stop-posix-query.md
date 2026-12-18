---
"@n-dx/web": patch
---

Test-only: on macOS and Linux, the dashboard test helper now stops the dashboard even when listing its processes fails, runs late or is refused by a sandbox, which used to leave test dashboards running for good.
