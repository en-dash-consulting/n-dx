---
id: "63128fab-b9a7-47f7-8034-8d28b3eeae9a"
type: "task"
title: "Make rex recommend name the untested subject in criteria and retire the generic 'Add unit tests for critical code paths'"
slug: "make-rex-recommend-name-the-untested"
shortTitle: "rex recommend names untested subjects"
summary: "Recommendations about missing tests say exactly which file and functions need tests, instead of a generic reminder."
description: "rex reads zones.json as a file and must not import sourcevision (domain-isolation tests enforce it).\n\nWhat rex does with info findings today (as of the stack base): `rex recommend` (`packages/rex/src/cli/commands/recommend.ts`, `runRecommend`) calls `readFindings(dir, [\"warning\", \"critical\"])`, so info findings never become recommendations. The scanner (`packages/rex/src/analyze/scanners.ts`, `scanSourceVision`) skips `info` findings except `move-file`. Keep both filters: the new info kinds (depth>1-only files, candidate redundant clusters, per-zone tier summary, real-sleep and wall-clock summaries) must not turn into a pile of tasks.\n\nTwo places change:\n- `recommend.ts` (`readFindings` / `mapFindingsToRecommendations`): today tasks carry only a description. For a finding whose text starts with the untested prefix sourcevision writes (`Untested: <file> exports …`), give the task `acceptanceCriteria` that name the subject, e.g. `Tests reach <file>` and `Tests exercise <fn>` for each named export (keep the first few, then `and <n> more`); for tier-mismatch findings, `<test> no longer <behavior> at the unit tier, or moves to tests/integration`. Parse the anchors/related fields first and the text prefix as fallback; keep the parser beside the rex code that uses it, not a shared copy of sourcevision types.\n- `scanners.ts` `generateFixSuggestion`: remove the generic `\"Add unit tests for critical code paths\"` (and its TDD sibling) and, for untested findings, emit the subject-naming criterion instead. Grep for any test or fixture asserting the old string and update it to the new behaviour (do not delete coverage).\n\nTests: extend the existing recommend and scanner tests with a zones.json fixture holding one finding of every new kind (untested warning, tier-mismatch warning, and each info kind). Assert: the untested finding becomes a task whose criteria name the file and functions; none of the info kinds becomes a task or recommendation; the generic criterion never appears. Patch changeset for `@n-dx/rex`."
acceptanceCriteria:
  - "`rex recommend` turns an untested finding into a task whose acceptance criteria name the untested file and functions, shown by a test"
  - "None of the new info-level test findings, including the per-zone line for unit tests whose mocks the analysis cannot see, becomes a task or recommendation, shown by a test over a fixture holding every new kind"
  - "rex no longer emits the generic 'Add unit tests for critical code paths' criterion anywhere, shown by a test"
  - "rex still imports nothing from sourcevision (domain-isolation tests pass); a patch changeset for @n-dx/rex is added"
priority: "high"
tags:
  - "rex"
  - "testing"
  - "recommend"
blockedBy:
  - "57def60c-3aee-4245-878c-e6e00668fdf7"
---
