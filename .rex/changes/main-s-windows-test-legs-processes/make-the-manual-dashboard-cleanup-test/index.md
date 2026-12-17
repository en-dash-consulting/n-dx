---
id: "023c9e39-f9aa-49d1-b026-f3f42fcc5a54"
type: "task"
title: "Make the manual-dashboard cleanup test check liveness without relying on process IDs"
slug: "make-the-manual-dashboard-cleanup-test"
shortTitle: "Identity-safe liveness in dashboard cleanup test"
summary: "A cleanup test decides whether a helper program is still running by its process number, which Windows quickly gives to other programs. This makes the test recognise its own programs reliably and stops it from killing a stranger by mistake."
description: "Fixes packages/web/tests/integration/manual-dashboard-cleanup.test.ts \"leaves no agent or vendor child alive (termination API fails: false)\" (main run 49813552658: alive(vendorPid) still true after vi.waitFor 10s at line 107).\n\nCause (most likely): alive() is `process.kill(pid, 0)` and treats any error but ESRCH as alive. Windows reuses PIDs quickly on a busy runner; a reused PID belonging to another user's process answers EPERM (shown on macOS: process.kill(1, 0) gives EPERM and alive(1) gives true), and one of our own answers 0. The finally block also SIGKILLs vendorPid and agentPid by bare PID, which after reuse can kill an unrelated runner process. Real survival is not ruled out, because the failure cannot tell.\n\nFix (test only): each stand-in (agent, vendor) opens a TCP connection to a server the test starts (port via env) and sends its PID on it. A stand-in is dead when its connection closes, which the OS does at process death. Replace alive(pid) with that, and in finally kill only a process whose connection is still open. If the vendor really survives, the failure says its own connection is still open, which makes it a real product finding."
acceptanceCriteria:
  - "manual-dashboard-cleanup.test.ts has no liveness check or kill that relies on a bare PID alone"
  - "A failure names which stand-in (agent or vendor) still holds its connection"
  - "Both it.each cases keep their current assertions, including the Windows signalCode check"
  - "Fail-first: in tests/unit/helpers/manual-dashboard-cleanup.test.ts (or a sibling helper test), a liveness probe given a process that has exited while its PID answers EPERM through an injected kill must report it dead; the current alive() reports it alive"
  - "No timeout is raised"
priority: "medium"
tags:
  - "windows"
  - "web"
  - "flaky-test"
---
