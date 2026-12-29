---
id: "906d0b46-8edf-4abd-87a2-27f45d493566"
type: "task"
title: "Prefer the verified core launcher's own Rex when resolving the Rex CLI in a mixed-version npm install"
slug: "prefer-the-verified-core-launcher-s"
shortTitle: "Resolve Rex from the core launcher first"
summary: "When a project has an older Rex installed next to n-dx, parts of n-dx could run that older Rex instead of the one n-dx ships with, so two tools could read the same plan differently. This makes them use n-dx's own Rex."
description: "Codex review of #1207 (must-fix, packages/sourcevision/src/analyzers/rex-cli.ts:164). In an npm layout with @n-dx/core and @n-dx/sourcevision 1.0.1 hoisted beside a project's direct @n-dx/rex 0.9.0, and core's rex 1.0.1 nested at node_modules/@n-dx/core/node_modules/@n-dx/rex, `resolveRexCli()` returns the hoisted 0.9.0 even with a valid NDX_CLI_PATH: the sibling candidate and the launcher's `dirname(cli.js)/../rex` candidate both win before `resolveFrom(launcher, ...)`. Reproduced; `resolveCoreRexCli()` in packages/core/pair-programming.js has the same order, and its comment says bin/rex.js follows it (check and fix it too if so). For installed packages, resolve Rex from the verified launcher's own dependency first (`resolveFrom` / `createRequire(launcher).resolve`); keep the workspace lookup for a source checkout. Add an npm-layout fixture (hoisted old rex, nested new rex) beside the existing pnpm fixture for resolveRexCli and resolveCoreRexCli (and bin/rex.js if changed). Patch changesets for @n-dx/sourcevision and @n-dx/core."
acceptanceCriteria:
  - "In the npm fixture (hoisted @n-dx/rex 0.9.0, core's nested 1.0.1), resolveRexCli with a valid NDX_CLI_PATH and resolveCoreRexCli both return core's nested 1.0.1"
  - "In a source checkout and in the existing pnpm fixture the resolved Rex is unchanged"
  - "bin/rex.js is checked and, if it shares the ordering, fixed and covered by the same fixture"
  - "Patch changesets for every published package changed; no existing test skipped, weakened or deleted, no timeout raised"
priority: "high"
tags:
  - "test-health"
  - "review-followup"
  - "rex-resolution"
---
