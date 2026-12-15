---
id: "4d2d934b-e1ba-405e-9663-bf739e75360a"
type: "task"
title: "Make the new desktop tests pass on Windows"
slug: "make-the-new-desktop-tests-pass-on"
summary: "The desktop tests run on Windows in the project's checks, and a few new ones assume Mac-style folder paths. This makes them work on every system."
description: "Test files only; no app code. Found by running the suite with `node:path` replaced by `path.win32`.\n\n1. `packages/desktop/tests/unit/ndx-locate.test.ts`: \"finds an nvm install through the login shell…\" and \"finds a pnpm global install whose node lives elsewhere…\" compare `spawnPath` entries with `/`-style constants, but the code gets them from `dirname(join(...))`, which uses `\\` on Windows. Normalize the constants once (`NVM`, `BREW`, `PNPM` through `normalize()` from `node:path`), so every comparison holds on both.\n2. `packages/desktop/tests/unit/app-icon.test.ts`: `dockIconPath(dist)` is compared with a `/`-style string. Build the expected value with `join(...)`, and check the other assertions in that block.\n3. Same file: the committed `build/icon.svg` is compared with the generated text. If nothing in `.gitattributes` keeps it at LF, a Windows checkout may hold CRLF: normalize `\\r\\n` to `\\n` when reading it.\n\nRun the desktop suite and typecheck. CI checks Windows itself after the push; do not count that as missing work. Runs use --skip-test-gate."
acceptanceCriteria:
  - "The named tests compare paths in the form the running system uses"
  - "The icon drift test ignores checkout line endings"
  - "The desktop suite and typecheck pass, and no app code changes"
priority: "high"
tags:
  - "desktop"
  - "testing"
  - "ci"
---
