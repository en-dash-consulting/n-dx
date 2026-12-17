---
id: "95e9c0a2-ec39-408f-a3cf-94d067e41b8a"
type: "task"
title: "Narrow confined test traffic on macOS where Seatbelt can enforce it"
slug: "restrict-confined-test-traffic-to"
shortTitle: "Narrow macOS loopback reach"
summary: "Where the macOS sandbox allows it, keep a test's local traffic to its own services rather than every local service on the machine. Linux already isolates each run."
description: "Implement the approved boundary in the validation path only. Preserve ordinary agent privileges and the existing gate decision rules. Provide bounded fixture startup and cleanup for child processes."
acceptanceCriteria:
  - "Exercise a required listener and client on an ephemeral endpoint. Verify actual handshake and application assertions; record whether the fixture is unreachable outside the run on macOS as met or unsupported (Linux already gives each run a private loopback)."
  - "Tests deny unrelated host services, sibling jobs and external network access wherever the backend can enforce it. Confirm unchanged Git, credential and filesystem protections."
  - "On interruption, cancellation, timeout or setup failure, release processes, endpoints and the validation slot. Unsupported confinement fails promptly with an actionable reason and no fallback to host execution."
priority: "high"
tags:
  - "hench"
  - "worktrees"
  - "validation"
  - "loopback"
source: "ndx-capture"
blockedBy:
  - "3da7b2db-7d27-40ab-bd11-ccc33fad680e"
---
