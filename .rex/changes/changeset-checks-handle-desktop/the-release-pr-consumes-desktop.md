---
id: "d2f9980a-a221-4ca4-a0c6-fe82dbeceb52"
type: "task"
title: "The release PR consumes desktop changesets"
slug: "the-release-pr-consumes-desktop"
summary: "Release notes for the desktop app are left behind when a release is prepared, which makes the release pull request fail its checks and leaves the desktop version unchanged. After this, every release uses up those notes and raises the desktop version, as the release guide already promises."
description: "@changesets/cli 3.2.0 skips private packages by default, so `changeset version` leaves a changeset that names only @n-dx/desktop in .changeset/ and never bumps packages/desktop/package.json. That contradicts packages/desktop/RELEASING.md (\"Version scheme\"), and classifyVersionPr in scripts/changeset-pr-checks.mjs then rejects the release PR because changesets remain (seen on PR #1192 at d2e83f41f: desktop-preview-update-check.md and desktop-unsigned-preview-page.md).\n\nFix: add \"privatePackages\": {\"version\": true, \"tag\": false} to .changeset/config.json. tag stays false: the desktop release workflow makes its own desktop-v<version> tag, and Changesets must create no tag for a private package. Do not loosen classifyVersionPr, do not edit or delete any existing changeset, and keep @n-dx/desktop out of the fixed group.\n\nTest: prefer behaviour over text. In a temporary git repository with a small workspace (one public and one private package) and this repository's real privatePackages value, run the installed changesets CLI's `version` and check that a changeset naming only the private package is consumed and the package is bumped. Also check the real config. Follow the style of tests/e2e/ci-changeset-checks.test.js and prove the test fails without the setting. Keep it fast, offline and working on Windows. Check tests/unit/desktop-release-workflow.test.js still passes.\n\nDocs: in RELEASING.md, one or two sentences on the setting and its effect: a desktop-only code change now needs a changeset that names @n-dx/desktop, because `changeset status` counts it. No changeset for this work. Do not run the full test suite."
acceptanceCriteria:
  - "With the repository's .changeset/config.json, changeset version consumes a changeset that names only a private package and bumps that package"
  - "Changesets is configured to create no tag for private packages, and @n-dx/desktop stays outside the fixed group"
  - "A test fails when privatePackages.version is removed or false, or privatePackages.tag is true"
  - "classifyVersionPr is unchanged and no existing changeset is edited or deleted"
  - "RELEASING.md states that the release versions the private desktop package and that desktop code changes need a changeset"
priority: "high"
---
