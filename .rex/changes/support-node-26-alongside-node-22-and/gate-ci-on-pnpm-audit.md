---
id: "1e9e9575-7d47-41da-91ae-269b682c69d7"
type: "task"
title: "Gate CI on pnpm audit"
slug: "gate-ci-on-pnpm-audit"
description: "After the remediation task, pnpm audit reports no advisories; nothing keeps it that way. Dependency Review (dependency-review.yml, fail-on-severity: high) only checks what a PR's own diff adds, so an advisory published later against a version already in the lockfile goes unnoticed. Add a pnpm audit step to ci.yml's build job, Linux only, after Install dependencies, beside the existing security steps (Check supply-chain integrity, Check obfuscated code policy; follow their pattern, for example a security:audit script in the root package.json). Fail on high and critical, matching Dependency Review's threshold, so a newly published moderate advisory does not block unrelated PRs; lower ones still print in the log. Say in the step's comment what to do when it fails (raise a floor in pnpm.overrides, as the remediation task did) and how the step behaves if the registry's audit endpoint is unreachable. Guard it with a test like the other tests/e2e/ci-*.test.js."
acceptanceCriteria:
  - "ci.yml's build job runs pnpm audit on Linux and fails on high or critical advisories"
  - "The step runs on push to main, labeled PRs, the merge queue and manual runs, like the other Linux build steps"
  - "A tests/e2e test guards the step's presence and threshold"
  - "pnpm audit at that threshold passes on this branch"
priority: "medium"
blockedBy:
  - "5caa774a-2e1a-465b-a290-4a280e91bc9e"
---
