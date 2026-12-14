---
id: "63128fab-b9a7-47f7-8034-8d28b3eeae9a"
type: "task"
title: "Make rex recommend name the untested subject in criteria and retire the generic 'Add unit tests for critical code paths'"
slug: "make-rex-recommend-name-the-untested"
shortTitle: "rex recommend names untested subjects"
summary: "Recommendations about missing tests say exactly which file and functions need tests, instead of a generic reminder."
description: "rex reads zones.json as a file and must not import sourcevision (domain-isolation tests enforce it). Two places:\n- `packages/rex/src/cli/commands/recommend.ts` (`readFindings` / `mapFindingsToRecommendations`): today tasks carry only a description. For a finding whose text starts with the untested prefix sourcevision writes (`Untested: <file> exports …`), give the task `acceptanceCriteria` that name the subject, e.g. `Tests reach <file>` and `Tests exercise <fn>` for each named export (keep the first few, then `and <n> more`); for tier-mismatch findings, `<test> no longer <behaviour> at the unit tier, or moves to tests/integration`. Parse with the anchors/related fields first and the text prefix as fallback; keep the parser beside the scanner code, not a shared copy of sourcevision types. Check that the default severity filter includes the warning-severity untested findings.\n- `packages/rex/src/analyze/scanners.ts` `generateFixSuggestion`: remove the generic `\"Add unit tests for critical code paths\"` (and its TDD sibling) and, for untested findings, emit the subject-naming criterion instead. Grep for any test or fixture asserting the old string and update it to the new behaviour (do not delete coverage).\n\nTests: extend the existing recommend and scanner tests with an untested finding fixture asserting the criteria name the file and functions, and asserting the generic criterion never appears. Patch changeset for `@n-dx/rex`."
acceptanceCriteria:
  - "`rex recommend` turns an untested finding into a task whose acceptance criteria name the untested file and functions, shown by a test"
  - "rex no longer emits the generic 'Add unit tests for critical code paths' criterion anywhere, shown by a test"
  - "rex still imports nothing from sourcevision (domain-isolation tests pass)"
  - "A patch changeset for @n-dx/rex is added"
priority: "high"
tags:
  - "rex"
  - "testing"
  - "recommend"
blockedBy:
  - "57def60c-3aee-4245-878c-e6e00668fdf7"
---
