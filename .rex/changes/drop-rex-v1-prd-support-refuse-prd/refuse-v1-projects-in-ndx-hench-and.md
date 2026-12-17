---
id: "ed63e266-3588-4cd2-83b1-c6ed30e2af08"
type: "task"
title: "Refuse v1 projects in ndx, hench and the dashboard, and update the public surface doc"
slug: "refuse-v1-projects-in-ndx-hench-and"
summary: "Makes the main ndx commands, the agent and the dashboard all stop on an old-format project with the same \"run ndx migrate\" message, and updates the published compatibility promises to match."
description: "Stage 2, after rex refuses.\n\n- **core** (`packages/core/cli.js`): replace `LEGACY_NOTICE_COMMANDS`, `noteLegacyLayoutOnce`, `LEGACY_LAYOUT_NOTICE` and `NDX_LEGACY_NOTICE` (also in `AGENT_RUN_ENV`) with one early refusal. Every command in that set (ci, status, plan, add, recommend, refresh, work, analyze, self-heal, start, web, pair-programming, bicker), plus init on an existing v1 project, prints rex's message once and exits non-zero before spawning anything. `ndx migrate` and migrate-chain.js keep working unchanged. Delegated `ndx rex …` gets rex's own refusal. Update help.js text that mentions the notice.\n- **hench:** `hench run` on a v1 tree exits with the refusal before building a brief. It never reaches the agent loop.\n- **web:** `ndx start` on a v1 project refuses at startup. A v1 project already registered with the hub shows the refusal on its project page; it does not render half-v1 views. Hub endpoints keep their shapes (frozen extension contract).\n- **docs:** in docs/architecture/public-surface.md, the `add_item` row becomes \"Add v2 work by `type`\" (`level` declared and refused), \"V2-only tools refuse a v1 tree\" becomes \"every tool refuses a v1 tree, naming `ndx migrate`\", and the Bundle section says a v1 bundle is still accepted by a v2 destination. Record the bump decision there if it is an exception to the freeze rule.\n- **changesets:** for @n-dx/core, @n-dx/hench and @n-dx/web, at the recorded bump."
acceptanceCriteria:
  - "On a v1 project, each ndx command in the former LEGACY_NOTICE_COMMANDS set prints the refusal once naming `ndx migrate` and exits non-zero, spawning no hench run"
  - "`ndx migrate` on a v1 project converts it, and the same commands then succeed"
  - "`ndx start` refuses a v1 project at startup; hub extension endpoints keep their response shapes"
  - "NDX_LEGACY_NOTICE and the deprecation-line code are gone from core and rex"
  - "The notice tests (tests/e2e/cli-legacy-notice-once.test.js, web start-legacy-notice and start-legacy-notice-env) are rewritten to assert the refusal, not deleted; new tests cover hench run refusing before a brief and ndx start refusing a v1 project"
  - "public-surface.md describes v1 as refused and keeps the v1-bundle import promise"
  - "Changesets for @n-dx/core, @n-dx/hench and @n-dx/web at the recorded bump; cli-dev.test.js and scheduler-startup.test.js pass"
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
