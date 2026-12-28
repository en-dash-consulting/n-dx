---
id: "58b4dd68-0f52-4bcf-8018-41d59b4b105c"
type: "change"
title: "Work sets: move #1010's git-spawning unit tests to integration under main's unit-tier rule"
slug: "work-sets-move-1010-s-git-spawning"
shortTitle: "#1010 unit tests that start git move to integration"
summary: "Main now forbids unit tests that start other programs. Three test files from the branch work-set feature start git, so they move to the integration tests, where that is allowed, without losing any test."
intent: "#1258 (merged 2026-12-24) enforces the unit-tier rule: a test under tests/unit/ may not spawn a process unless tests/unit-tier-register.md lists it, and that register only shrinks. After merging main aabfd7a52 into feat/work-sets-record (9e7fe14d1), rex's unit tier fails 6 tests in 3 files with UnitTierViolation spawns-git: tests/unit/core/work-set-earlier-use-spawns.test.ts (1), tests/unit/store/branch-naming-git-timeout.test.ts (1), and the \"findNextWorkTask with a workspace\" describe in tests/unit/core/change-next-task.test.ts (4). Ryan approved the move on 2026-12-28."
acceptanceCriteria:
  - "rex's unit tier passes with the guard on, with no new register rows"
  - "Every moved test still runs and passes under tests/integration/; nothing skipped, weakened or deleted, and no time limit raised"
  - "No product code changes"
touches:
  - "7de075e7-b519-4f53-a17d-d0eea465530b"
priority: "high"
discoveredFrom: {"item":"4e43773a-0b7c-4d13-9dc4-023580ac7585"}
tags:
  - "rex"
  - "work-sets"
  - "tests"
source: "main-merge"
---
