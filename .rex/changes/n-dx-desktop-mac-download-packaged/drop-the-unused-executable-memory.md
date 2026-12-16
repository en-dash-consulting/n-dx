---
id: "5b4b5c86-12d8-47da-9213-11f4388d2057"
type: "task"
title: "Drop the unused executable-memory entitlement from the Mac app"
slug: "drop-the-unused-executable-memory"
summary: "The signed app should hold only the permissions it needs. Testing showed one of its two is not needed."
description: "The operator signed the packaged app with the hardened runtime and only `com.apple.security.cs.allow-jit` (plus `disable-library-validation`, needed only because a local ad-hoc signature has no team). The full smoke test passed on the arm64 build natively and on the x64 build under Rosetta.\n\n- Remove `com.apple.security.cs.allow-unsigned-executable-memory` and its comment from `packages/desktop/build/entitlements.mac.plist`. Keep the file's other comments, and add one line saying it was tested without it and how.\n- Update every mention: `packages/desktop/RELEASING.md` (One-time setup, step 5, says to try removing it: replace with what to do if a real Intel Mac fails to start), `AGENTS.md`, and any test.\n\nRun the desktop suite and `tests/unit/desktop-release-workflow.test.js`. Runs use --skip-test-gate."
acceptanceCriteria:
  - "The entitlements file grants only allow-jit"
  - "RELEASING.md says what was tested and what to do if an Intel Mac fails to start"
  - "The desktop suite and the release workflow test pass"
priority: "medium"
tags:
  - "desktop"
  - "security"
---
