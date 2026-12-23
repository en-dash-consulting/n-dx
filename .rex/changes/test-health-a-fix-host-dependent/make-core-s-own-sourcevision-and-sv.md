---
id: "4576494d-64f9-4f7e-8973-e3529b99ab62"
type: "task"
title: "Make core's own sourcevision and sv commands find rex under pnpm"
slug: "make-core-s-own-sourcevision-and-sv"
shortTitle: "Core's sv bin finds rex under pnpm"
summary: "With n-dx installed by pnpm, running sourcevision directly leaves PRD work out of its output even though rex is installed. This makes the direct command read the PRD the same way ndx sv does."
description: "Hal's stack review, must fix (https://github.com/en-dash-consulting/n-dx/pull/1207, thread on packages/sourcevision/src/analyzers/rex-cli.ts). packages/core/bin/sourcevision.js spawns the sourcevision script with the inherited environment and never sets NDX_CLI_PATH / N_DX_CLI_PATH; only cli.js does. Under pnpm's store no rex sits beside sourcevision, so resolveRexCli returns null and pr-markdown prints 'No rex CLI in this install, so the PRD was not read'. Reproduced in a store-style layout: bin/sourcevision.js fails, cli.js sv works, and the bin works once NDX_CLI_PATH names core's cli.js. Set both variables to core's own cli.js in the child env, overriding an inherited value as cli.js does. isOwnLauncher already guards a foreign launcher. npm flat, the SEA runtime and the monorepo all resolve the sibling, so the test needs a store-style layout."
acceptanceCriteria:
  - "packages/core/bin/sourcevision.js starts sourcevision with NDX_CLI_PATH and N_DX_CLI_PATH set to core's own cli.js, whatever the inherited values are"
  - "A test runs bin/sourcevision.js pr-markdown in a pnpm store-style layout, where rex is reachable only from core, and shows the PRD was read; it fails without the fix"
  - "The rex-cli.ts header, .changeset/sourcevision-own-rex.md and any doc that says how to run sv describe the sv and sourcevision commands of @n-dx/core as reading the PRD, and keep the limit for @n-dx/sourcevision installed without core"
  - "No assertion is dropped, no test is skipped, no timeout is raised, and no row is added to tests/unit-tier-register.md"
priority: "high"
---
