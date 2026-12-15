---
id: "ff499182-4eb2-4266-b2fc-ee708a97cbe7"
type: "task"
title: "Declare the desktop package's files so no source maps are packed"
slug: "declare-the-desktop-package-s-files-so"
shortTitle: "Declare desktop package files to exclude source maps"
summary: "States which files the desktop package would ship, leaving out debugging files, so the automated publish check passes."
description: "CI step \"Check no source maps in publish\" (.github/workflows/ci.yml) fails because `pnpm pack --dry-run` in `packages/desktop` lists `dist/**/*.js.map`.\n\nFix: add a `files` list to `packages/desktop/package.json`, in the same position and form as `packages/hench/package.json`: `\"dist\"`, `\"!dist/**/*.map\"`. Nothing else: keep the package private, keep `sourceMap` on, do not touch the CI workflow. No changeset (the package is private and the branch already carries one).\n\nVerify: `pnpm --filter @n-dx/desktop build`, then in `packages/desktop` `pnpm pack --dry-run` prints no line ending `.map` and still lists `dist/main.js`, `dist/renderer/index.html` and the preloads. Then desktop typecheck and tests, and root `tests/e2e/fixed-group-versions.test.js`, `tests/e2e/open-source-scope.test.js`, `tests/e2e/architecture-policy.test.js`."
acceptanceCriteria:
  - "pnpm pack --dry-run in packages/desktop lists no .map file and still lists dist/main.js and the renderer page"
  - "Desktop typecheck and tests and the named root policy tests pass"
priority: "high"
tags:
  - "desktop"
  - "ci"
---
