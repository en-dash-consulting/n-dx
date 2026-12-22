---
id: "49463226-72c7-40a9-bfb6-0495f1b3dea3"
type: "task"
title: "The loopback docs do not say that with dashboard auth off a confined macOS process can drive the dashboard"
slug: "the-loopback-docs-do-not-say-that-with"
shortTitle: "Document loopback reach with dashboard auth off"
description: "Verdict: should-fix (docs). Severity medium. Widened by #1227, which made loopback the default for every tool child, the test gate and git hooks (the vendor CLI already had it).\n\nTrigger (macOS): the operator runs `ndx start --no-auth` or sets web.auth:false. requestAccess then grants every request. A confined tool child edits the `dev` script in package.json and sends POST http://127.0.0.1:3117/p/<id>/api/run-commands/start; the server spawns the script unconfined. The same reach covers POST /api/trust/accept. With auth on, the token lives in ndx home, which the profile denies, so this path is closed.\n\nSecond gap: README and SECURITY say other hosts stay denied under loopback; a local forward proxy or SOCKS tunnel on localhost reaches them.\n\nFix: (a, recommended) SECURITY.md and README say that with dashboard auth off any confined process on macOS can drive the dashboard, including running detected commands and accepting trust, and that a local proxy on loopback reaches other hosts. (b) Optional: `ndx start --no-auth` on darwin prints that warning when the tool network is loopback."
acceptanceCriteria:
  - "SECURITY.md and README state that on macOS with dashboard auth off a confined process can reach the dashboard's write routes over loopback"
  - "SECURITY.md and README state that a proxy listening on loopback lets a confined process reach other hosts"
priority: "medium"
tags:
  - "ndx-adversarial-review"
  - "severity:medium"
source: "ndx-adversarial-review"
---
