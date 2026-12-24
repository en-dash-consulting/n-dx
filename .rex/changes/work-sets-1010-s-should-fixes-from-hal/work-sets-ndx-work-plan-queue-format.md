---
id: "236a56f9-b2c2-4b52-b134-9210cb09a916"
type: "task"
title: "Work sets: ndx work --plan-queue --format=json reports a blocked set and exits 1"
slug: "work-sets-ndx-work-plan-queue-format"
description: "Gap from Hal's 2026-12-11 review of #1010. In packages/hench/src/cli/commands/plan-queue.ts the JSON branch returns before the workSet check that sets process.exitCode = 1, so a blocked work set prints an empty plan with no blocked field and exits 0. The text path already reports the set and exits 1. Make the JSON output carry the blocked units with their reasons (the same shape rex next --format=json uses) and exit 1 when the set is blocked; a finished set stays exit 0 and may say it is finished."
acceptanceCriteria:
  - "--plan-queue --format=json on a blocked work set prints a blocked field listing each unit and its reasons, and exits 1"
  - "--plan-queue --format=json on a finished work set, or with no work set, still exits 0; tests cover blocked and finished"
  - "A patch changeset for @n-dx/hench describes it"
priority: "medium"
---
