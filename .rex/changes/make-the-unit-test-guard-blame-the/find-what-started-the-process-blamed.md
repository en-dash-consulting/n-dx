---
id: "99305280-ccc9-4f3e-8aed-8c5eeb7a2ad1"
type: "task"
title: "Find what started the process blamed on provider-session"
slug: "find-what-started-the-process-blamed"
summary: "A test was blamed for starting a program it does not appear to start. Finding the real source comes first, so the fix is based on evidence."
description: "Reproduce CI run 52400629757 on Linux: llm-client suite, shared worker, `ps -A` charged to provider-session.test.ts. Log the owning file and the active file for each terminateProcessTree call and each process-table read. The same logging on macOS found no kill that outlived its file, so test Linux before assuming a leak. tests/integration/vendor-session.test.ts is one candidate: it interrupts running CLIs and ran in the shared project before the blamed file."
acceptanceCriteria:
  - "The file and call that started the process are named, with the log that shows it, or the attempts and their results are recorded if it cannot be reproduced"
  - "If a test or product function leaves work running after it returns, that is fixed or captured as its own task"
priority: "medium"
tags:
  - "trust-in-ci"
source: "ndx-capture"
---
