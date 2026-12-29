---
id: "ed63e266-3588-4cd2-83b1-c6ed30e2af08"
type: "task"
title: "Refuse v1 projects in ndx, hench and the dashboard, and update the public surface doc"
slug: "refuse-v1-projects-in-ndx-hench-and"
summary: "Makes the main ndx commands, the agent and the dashboard all stop on an old-format project with the same \"run ndx migrate\" message, and updates the published compatibility promises to match."
description: "Stage 2, after rex refuses; it ships in 1.1.0.\n\n- **core** (`packages/core/cli.js`): replace `LEGACY_NOTICE_COMMANDS`, `noteLegacyLayoutOnce`, `LEGACY_LAYOUT_NOTICE` and `NDX_LEGACY_NOTICE` (also in `AGENT_RUN_ENV`) with one early refusal. Every command in that set refuses: ci, status, plan, add, recommend, refresh, work, analyze, self-heal, start, web, pair-programming and bicker, plus `graview` and init on an existing v1 project.\n  - Each prints rex's message once and exits non-zero before spawning anything.\n  - `ndx migrate` and migrate-chain.js keep working unchanged.\n  - Delegated `ndx rex …` gets rex's own refusal.\n  - Update help.js text that mentions the notice.\n- **hench:** `hench run` on a v1 tree exits with the refusal before building a brief. It never reaches the agent loop.\n- **graview:** `ndx graview emit|check|serve` on a v1 checkout reports rex's refusal as one clear line, not a stack trace from `loadPrdModel`. ba56b7e6 already removed graview's v1 snapshot tests; the v1 code goes in e66cf08b.\n- **web:** `ndx start` on a v1 project refuses at startup. A v1 project already registered with the hub shows the refusal on its project page; it does not render half-v1 views. Hub endpoints keep their shapes (frozen extension contract).\n- **No PRD yet.** The refusal fires only when v1 files exist (prd_tree/, prd.md or prd.json without product/), using rex's `prdLayout` \"none\" from ba56b7e6. A project that has not run `ndx init` keeps answers naming `ndx init`: `ndx status`, `ndx work`, `hench run` and `ndx graview` name `ndx init` there, never `ndx migrate`. `ndx start` still starts on such a project (`handleStart` has no init check, on purpose), and the dashboard shows the no-PRD empty states from 617bd5e3.\n- **docs/architecture/public-surface.md:**\n  - The `add_item` row becomes \"Add v2 work by `type`\" (`level` declared and refused).\n  - \"V2-only tools refuse a v1 tree\" becomes \"every tool except `get_capabilities` refuses a v1 tree, naming `ndx migrate`\".\n  - Note that `level` in v2 results is a deprecated projection of `type`, kept under the freeze.\n  - The Bundle section says a v1 bundle is still accepted by a v2 destination.\n  - Record the freeze exception: v1 refusal shipped in minor 1.1.0 by explicit user decision, because v1 should have gone before 1.0.0 and had no user base. It is not a precedent for other frozen surfaces.\n- **Changesets:** `minor` (not the repo's patch default) for `@n-dx/core`, `@n-dx/hench` and `@n-dx/web`. Each says v1 projects are refused with a pointer to `ndx migrate`, following .claude/skills/ndx-release-notes/SKILL.md."
acceptanceCriteria:
  - "On a v1 project, each ndx command in the former LEGACY_NOTICE_COMMANDS set, plus `ndx graview`, prints the refusal once naming `ndx migrate` and exits non-zero, spawning no hench run"
  - "`ndx migrate` on a v1 project converts it, and the same commands then succeed"
  - "`ndx start` refuses a v1 project at startup; hub extension endpoints keep their response shapes"
  - "NDX_LEGACY_NOTICE and the deprecation-line code are gone from core and rex"
  - "The notice tests (tests/e2e/cli-legacy-notice-once.test.js, web start-legacy-notice and start-legacy-notice-env) are rewritten to assert the refusal, not deleted; new tests cover hench run refusing before a brief, ndx graview and ndx start refusing a v1 project"
  - "public-surface.md describes v1 as refused (get_capabilities excepted), keeps the v1-bundle import promise, calls `level` in v2 results a deprecated projection, and records the 1.1.0 freeze exception and its reasoning"
  - "`minor` changesets (not patch) for @n-dx/core, @n-dx/hench and @n-dx/web; the full workspace suite, cli-dev.test.js and scheduler-startup.test.js pass"
  - "On a project with no PRD, ndx status, ndx work, hench run and ndx graview name `ndx init`, never `ndx migrate`, and `ndx start` still starts"
priority: "high"
run: {"models":{"claude":"claude-opus-5-5"},"review":true,"reviewModels":{"claude":"claude-opus-5-5"}}
tags:
  - "v1-removal"
  - "core"
  - "hench"
  - "web"
  - "docs"
  - "breaking"
blockedBy:
  - "ba56b7e6-d7d6-44fc-ba74-195001b88eeb"
---
