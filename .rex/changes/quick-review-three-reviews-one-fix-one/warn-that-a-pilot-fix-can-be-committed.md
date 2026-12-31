---
id: "24a1694e-cd8c-425f-976f-614a8f8dd7ed"
type: "task"
title: "Warn that a pilot fix can be committed without a test or a check"
slug: "warn-that-a-pilot-fix-can-be-committed"
shortTitle: "Warn when pilot fix commits without test or check"
summary: "In this repository a quick review fix can be committed when neither the tests nor the last reviewer looked at it. The pilot's notes now say when that happens and how to spot it."
description: "Review comment on PR 6, docs only: the last point under \"Limits\" in `docs/analysis/quick-review-trials.md`. It says that when a run skips the gate \"nothing but the last reviewer checks it\". It can be less than that: this repository sets no `rex.test` and has `autoCommit` on, and hench keeps a fix when the check cannot run (a cost limit, the token budget, an interrupt, a failed call). With `--skip-test-gate`, such a fix is then committed although no test ran and no reviewer finished a check; validation only saw that something changed.\n\nRewrite that point so a teammate who runs tasks here understands:\n\n- when a fix gets neither (all three: no `rex.test`, `--skip-test-gate`, a check that did not run), and that it is committed anyway;\n- how to see it: the run summary says the fix was not checked, and the run record has the reason in `quickReview.fix.checks[].notRun`;\n- what to do then: read the fix's commit yourself before you rely on it.\n\nThree or four short sentences. Check the facts in `checkFix` (`packages/hench/src/agent/lifecycle/quick-review-step.ts`) and in `validateCompletion` first. Correct \"The pilot has started\" near the top or the pilot's text in `docs/guide/configuration.md` only where they now contradict it. No changeset. Run the docs tests that cover this page."
acceptanceCriteria:
  - "The page says when a fix can be committed with neither a test nor a finished check"
  - "The page points to quickReview.fix.checks[].notRun and says to read such a fix"
priority: "medium"
tags:
  - "quick-review"
  - "review-fixes"
  - "pr-6"
  - "docs"
source: "ndx-capture"
---
