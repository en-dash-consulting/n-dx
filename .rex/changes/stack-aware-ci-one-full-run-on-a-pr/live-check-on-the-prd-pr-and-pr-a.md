---
id: "f353ef02-1c33-47e3-a34e-8336a399407f"
type: "task"
title: "Live check on the PRD PR and PR A stack: marks land on the lower head, record github.sha's parents and whether labeled events carry pull_request.stack"
slug: "live-check-on-the-prd-pr-and-pr-a"
shortTitle: "Live check of marking on the PRD PR and PR A stack"
summary: "Before anything becomes required, run the new CI once on this change's own two-PR stack and confirm it vouches for the right commit. This also answers two open questions about what GitHub actually tests for a stacked PR."
description: "No admin needed. PR A is stacked on this change's PRD-only PR, so the pair is a 2-PR stack, and a pull_request run uses PR A's own ci.yml (same-repo PR).\n\nSteps:\n1. Add `ci:run` to PR A only. Wait for the run.\n2. Confirm \"Mark stack verified\" succeeded and its step summary lists the PRD PR as marked.\n3. `gh api repos/en-dash-consulting/n-dx/commits/<PRD PR head>/check-runs --jq '.check_runs[] | select(.name==\"stack-verified\") | {app: .app.id, conclusion}'` shows app 15368, success. Same on PR A's head.\n4. Record `github.sha`'s parents for that run (`gh api repos/en-dash-consulting/n-dx/commits/<github.sha> --jq '[.parents[].sha]'`): is the second parent main's tip, or the PRD PR's branch? Write the answer into docs/contributing/stack-ci.md (in PR A before approval, or PR B).\n5. Record whether the labeled event payload carried `pull_request.stack` (log it in the run, or read the event from the run's logs).\n6. Negative check: push an empty commit to the PRD PR branch, confirm its new head has no stack-verified, then reset it (or re-run step 1).\n\nNo PR is approved during this check, so no push rule is broken; if either PR is already approved, ask the owner before step 6."
acceptanceCriteria:
  - "stack-verified from app 15368 appears on the PRD PR's head and on PR A's head after one ci:run on PR A"
  - "github.sha's parents for a stacked PR run are recorded in the docs"
  - "Whether labeled events carry pull_request.stack is recorded"
  - "A new commit on the lower PR has no stack-verified until PR A runs again"
priority: "medium"
tags:
  - "ci"
  - "stacked-prs"
  - "operator"
blockedBy:
  - "b585129c-1a92-4462-aeb9-90baa29b15c7"
---
