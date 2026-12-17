---
id: "e1ae5f96-27db-40f8-932a-779a13089b05"
type: "task"
title: "PR B: contributor docs for the stack flow and clean-up the stack-verified ruleset allows, with the ruleset JSON for dropping the 16 matrix checks"
slug: "pr-b-contributor-docs-for-the-stack"
shortTitle: "PR B: stack flow docs and clean-up"
summary: "Tells contributors the new routine (run CI on the top PR only, and again after any restack) and tidies up CI comments and tests that only existed to protect the old required check names."
description: "After stack-verified is required and proven on a real stack.\n\n- CONTRIBUTING.md \"Running CI on a pull request\": the stack flow. Add `ci:run` to the top PR only; it marks every PR below whose commit it tested. Add it again after any restack, force push or update from main anywhere in the stack. Lower PRs show \"stack-verified expected\" until then. Fork PRs: a maintainer path (see docs/contributing/stack-ci.md).\n- docs/contributing/stack-ci.md: record the live-check and real-stack results; move from \"proposed\" to \"in force\".\n- ci.yml comments that call the matrix names \"load-bearing for branch protection\" (build header, test header, the Node 22 runner note) and tests/e2e/ci-merge-queue-trigger.test.js / ci-node-versions.test.js assertions that pin required names: reword to say stack-verified is the required check and the names are kept stable for history and dashboards. Keep the tests that still guard real behaviour; drop only the \"required by branch protection\" framing. Do not remove the 16 checks from the ruleset here.\n- Write the exact ruleset change for rollout step 7 into the PR description (and docs): a fresh `gh api repos/en-dash-consulting/n-dx/rulesets/15662432` read, and the PUT body whose required_status_checks list is only `{\"context\":\"stack-verified\",\"integration_id\":15368}`, strict policy unchanged. The agent never applies it.\n- No changeset unless packages/ changes. Run the CI policy suites, cli-dev and scheduler-startup, and pnpm docs:build."
acceptanceCriteria:
  - "CONTRIBUTING.md describes labelling only the top PR and re-labelling after any restack, force push or update from main"
  - "ci.yml comments and CI policy tests no longer describe the matrix names as required by branch protection"
  - "The PR description carries the exact ruleset PUT body for dropping the 16 checks, unapplied"
  - "CI policy suites, cli-dev, scheduler-startup and docs:build pass"
priority: "medium"
run: {"tier":"light"}
tags:
  - "ci"
  - "stacked-prs"
  - "docs"
blockedBy:
  - "5c231b01-4d3b-4367-afa0-a3cd8e98ae70"
---
