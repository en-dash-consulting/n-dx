---
id: "3bade976-e345-4e65-8ce1-3cce3d550b99"
type: "task"
title: "Test that a lasting Windows lock gives a warning"
slug: "test-that-a-lasting-windows-lock-gives"
summary: "When Windows will not let go of a temporary folder, our cleanup now warns and moves on. The test is updated to check for that warning, so a leftover folder is still never silent."
description: "packages/hench/tests/unit/helpers/cleanup-project-dir.test.ts, test \"surfaces a lock it cannot wait out instead of swallowing it\": on win32 it expects cleanupProjectDir(dir) to reject with EBUSY|EPERM|ENOTEMPTY. cleanupProjectDir now delegates to removeTempDir (tests/temp-dir.mjs), which by design warns on Windows, naming the directory, and resolves. The behaviour is intended; the test is out of date.\n\nKeep the real lock (process.chdir into the directory) and change the win32 branch: spy on console.warn, expect cleanupProjectDir(dir) to resolve, expect exactly one warning that contains the directory path and a lock code (EBUSY, EPERM or ENOTEMPTY), and expect the directory still exists while locked. After chdir back, the final cleanup must remove it; assert it is gone. Restore the spy in finally. On POSIX keep the resolves assertion and also expect no warning. Update the test's name and comments to match (the lock is reported as a warning; it must give up in bounded time). On macOS the warning path may contain a /private prefix difference: only assert the path on win32, and on Windows compare in a way that tolerates the path form the error or helper prints (the helper prints the dir argument verbatim).\n\nTest-only: do not change tests/temp-dir.mjs or packages/hench/tests/helpers/index.ts. No changeset. The win32 branch cannot run on this machine; say so rather than claiming it passed. tests/unit/temp-dir.test.js already covers the helper with a simulated platform; do not duplicate it."
acceptanceCriteria:
  - "On win32 the test expects one warning naming the directory and a lock code, a resolved promise, and the directory still present while locked"
  - "The directory is asserted gone after the lock is released"
  - "On POSIX the test expects removal with no warning"
  - "tests/temp-dir.mjs and the hench helper are unchanged"
priority: "high"
tags:
  - "trust-in-ci"
source: "ndx-capture"
---
