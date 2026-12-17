---
id: "d59a8bc4-0700-4028-b5be-db6ae149400e"
type: "change"
title: "The loopback docs say the Unix-socket path limit is macOS-only"
slug: "the-loopback-docs-say-the-unix-socket"
shortTitle: "Loopback docs: Unix-socket limit is macOS-only"
summary: "Corrects the security notes so they no longer promise, on Linux, a limit on local sockets that only macOS enforces. Reviewers and operators then know exactly what the sandbox's default network setting allows on each system."
intent: "Follow-up to change 5d2f01d8 from review comment 4957695038 on #1227 (should fix). The docs say `loopback` allows Unix sockets only inside the project and scratch directories. Seatbelt enforces that path restriction on macOS (seatbeltLoopbackRules). On Linux, bwrap's --unshare-net makes IP networking and the abstract Unix socket namespace private to the run, but pathname sockets follow filesystem visibility and permissions, so a child can bind and connect one anywhere the mount plan makes writable, including the shared host validation slot. The user chose to qualify the documents rather than enforce the restriction on Linux. Touches the same capability as 5d2f01d8."
touches:
  - "dde6d1c4-a1bd-4dfe-9af8-0ec057addf16"
priority: "high"
discoveredFrom: {"item":"5d2f01d8-b803-4af3-8538-075a12c09468"}
tags:
  - "sandbox"
  - "docs"
  - "review-fix"
source: "ndx-capture"
---
