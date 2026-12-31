---
id: "1080d576-0cd8-4779-bae7-5615d1e4e6fd"
type: "task"
title: "Escape backslashes when matching the repository's path"
slug: "escape-backslashes-when-matching-the"
summary: "A code scanner flags one line of the live run page's server because it escapes special characters but not backslashes. Nothing goes wrong today; the change clears the warning so the pull request can pass."
description: "CodeQL reports `js/incomplete-sanitization` on `packages/web/src/server/routes-live-task.ts`, in `repoPathStripper`: the character class that escapes each part of the path leaves out the backslash. No part can hold one, because the path was split on `\\` and `/` just before, so this changes no behaviour. It makes the escaping complete on its own.\n\nIn that one `replace`, add the backslash to the character class: `/[.*+?^${}()|[\\]\\\\]/g`. Change nothing else in the file.\n\nThe tests in `packages/web/tests/integration/server/routes-live-task.test.ts` already cover what the function does (\"makes a path under the repository relative wherever a text holds one\"), and must pass unchanged. A new test cannot tell the two versions apart, so do not add one. No changeset: no behaviour changes, and the feature's own changeset is in this pull request."
acceptanceCriteria:
  - "The character class escapes a backslash as well as the characters it escapes today"
  - "Nothing else in the file changes and the existing live task tests pass unchanged"
priority: "medium"
tags:
  - "quick-review"
  - "pr-4"
source: "ndx-capture"
---
