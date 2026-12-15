---
id: "b025dc18-2127-4267-bbac-df6487a639c7"
type: "task"
title: "Resolve the desktop test temp folder with realpathSync.native"
slug: "resolve-the-desktop-test-temp-folder"
summary: "Makes three desktop tests compare the same form of a folder's name on every system."
description: "In `packages/desktop/tests/unit/project-id.test.ts`, `tempDir()` uses `realpathSync(...)`, which keeps Windows short names (`RUNNER~1`), while `src/main/project-id.ts` uses `realpathSync.native`, which expands them. Change `tempDir()` to `realpathSync.native(...)`, as `tests/e2e/cli-start-auth-token.test.js` does. Change nothing else.\n\nRun the desktop suite and typecheck. Windows itself is checked by CI after the push; do not mark that as missing work. Runs use --skip-test-gate."
acceptanceCriteria:
  - "tempDir() resolves with realpathSync.native"
  - "The desktop suite and typecheck pass"
  - "No app code changes"
priority: "high"
tags:
  - "desktop"
  - "testing"
---
