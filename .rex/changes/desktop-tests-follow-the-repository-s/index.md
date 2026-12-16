---
id: "d802fb97-0e76-4a1d-ac1f-aa0338a860dd"
type: "change"
title: "Desktop tests follow the repository's test rules and run in CI"
slug: "desktop-tests-follow-the-repository-s"
shortTitle: "Desktop tests run in CI"
summary: "The desktop package's own tests were never run by the automated checks, and its test setup skipped two shared rules. This brings it in line with every other package."
intent: "The first full CI run on en-dash-consulting/n-dx#1197 failed three root policy tests for `packages/desktop`: its vitest config does not hide spawned windows or cap workers, and no CI or release test group runs its suite."
touches:
  - "d364ce64-0c5a-4c60-b99c-91094a43d2c1"
priority: "high"
discoveredFrom: {"item":"8fbc23b1-709a-483c-89c7-e7beca1211a4"}
tags:
  - "desktop"
  - "ci"
  - "testing"
---
