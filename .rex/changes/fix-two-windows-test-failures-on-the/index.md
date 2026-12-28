---
id: "8847a71e-ef92-41f2-a0bb-bdd96243a14e"
type: "change"
title: "Fix two Windows test failures on the release PR exemption"
slug: "fix-two-windows-test-failures-on-the"
summary: "Two tests failed on Windows CI. One could not read a workflow file with Windows line endings; the other sometimes could not delete its temporary folder. Neither affects users of n-dx."
intent: "Test-only. Change only the two test files named here; no product code, no workflow file.\n\n1. tests/e2e/ci-merge-queue-trigger.test.js reads .github/workflows/ci.yml at module level and splits on LF. A Windows checkout has CRLF, so 'exempts only the release PR branch from ...' gets undefined for both cases (deterministic). Normalize CRLF to LF where the file is read (.replace(/\\r\\n/g, '\\n')) with a one-line comment saying why. Do not add a .gitattributes pin.\n\n2. packages/hench/tests/integration/codex-scratch.test.ts afterEach removes its temp dir with a bare rm. On Windows the exited child's handle can outlive the test: EBUSY: resource busy or locked, rmdir (intermittent, same class as #875). Spread the existing RM_RETRY from ../helpers/index.js into that rm, with a one-line comment naming the Windows handle-release cause. Do not define new retry constants.\n\nNo changeset: tests only."
acceptanceCriteria:
  - "ci-merge-queue-trigger.test.js passes when ci.yml has CRLF line endings and when it has LF"
  - "codex-scratch.test.ts afterEach rm uses RM_RETRY from the shared hench test helpers"
  - "Only those two test files change, apart from the PRD record"
touches:
  - "3181cbc2-b8b7-45cf-98cc-abccadfe7352"
priority: "high"
source: "PR #1259 CI run 51659084788"
---
