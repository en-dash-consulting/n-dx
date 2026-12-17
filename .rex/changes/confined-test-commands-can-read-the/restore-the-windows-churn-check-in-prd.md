---
id: "1751b03c-ad84-4ff0-9b2e-33532b2ab94f"
type: "task"
title: "Restore the Windows churn check in prd-line-endings without writing the PRD"
slug: "restore-the-windows-churn-check-in-prd"
shortTitle: "Restore prd-line-endings Windows churn check"
summary: "Restores a check that catches spurious line-ending changes on Windows checkouts. A recent sandbox change weakened it by accident, and the test must still run where the plan is read-only."
description: "In f43277e01 (task ec8bf951), the test \"an LF write to a tracked PRD file produces no git churn\" in tests/e2e/prd-line-endings.test.js changed method. Before: it wrote LF to a clean tracked PRD file and checked `git status --porcelain`. After: it compares `git hash-object --stdin --path=<file>` of the LF content with the index blob `:<file>`.\n\nThe two agree except in the case the test exists for (#283): no eol pin, core.autocrlf=true (the GitHub Windows runner default), an LF blob in the index and CRLF on disk. There `git status` reports the file modified after an LF write, because the size changed and git treats a size change as a modification without rehashing. The old test failed there; the hash comparison passes. The separate check-attr test still catches a removed pin, but this test lost its teeth on Windows.\n\nKeep the no-write approach (the PRD is read-only inside hench's tool sandbox, and writing races a concurrent PRD writer) and add the missing half: the file's bytes on disk must equal its LF form, alongside the hash check. Together those are what keep `git status` clean after the write. Update the test's comment to say so."
acceptanceCriteria:
  - "The test asserts that the probe file's bytes on disk equal its LF form and that `git hash-object --path` of the LF content equals the index blob; it still writes no file."
  - "A test against a temporary git repository with no eol pin, core.autocrlf=true, LF in the index and CRLF on disk shows the check reports churn; with an eol=lf pin it reports none."
  - "tests/e2e/prd-line-endings.test.js passes outside the sandbox and inside hench's tool sandbox (the gate's execRepoShellCmd path)."
  - "No test is skipped, excluded or weakened and no timeout is raised."
priority: "high"
tags:
  - "sandbox"
  - "tests"
source: "ndx-capture"
---
