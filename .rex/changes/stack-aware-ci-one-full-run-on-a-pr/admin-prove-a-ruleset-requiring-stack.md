---
id: "bc5a8383-d976-44c3-9726-1904f8b4504a"
type: "task"
title: "Admin: prove a ruleset requiring stack-verified on a scratch base branch, then add stack-verified (GitHub Actions 15368) as an extra required check on main"
slug: "admin-prove-a-ruleset-requiring-stack"
shortTitle: "Admin: require stack-verified on main"
summary: "An admin first proves on a throwaway branch that requiring the new check blocks and allows merges as designed, then adds it to main's required checks next to the existing ones."
description: "Done by a repository admin, never by an agent. The agent writes the exact steps and JSON; the admin applies them.\n\nPrerequisite: PR A merged, so main's ci.yml posts stack-verified.\n\n1. Scratch proof. Create base branch `scratch/stack-ci-base` from main. Create a test ruleset targeting `refs/heads/scratch/stack-ci-base` with one rule: required_status_checks = [{context: \"stack-verified\", integration_id: 15368}], strict off. Open a 2-PR stack onto it.\n   - Without any ci:run: merge of PR 1 is blocked (\"stack-verified expected\").\n   - ci:run on PR 2, run green: PR 1 and PR 2 both mergeable.\n   - Push to PR 1 after the run: PR 1 blocked again.\n   Delete the scratch ruleset, branch and PRs afterwards.\n2. Add `{\"context\": \"stack-verified\", \"integration_id\": 15368}` to the required_status_checks rule of ruleset 15662432, leaving the 16 existing checks and strict policy unchanged. Exact `gh api` PUT body to be written from a fresh `gh api repos/en-dash-consulting/n-dx/rulesets/15662432` read at the time."
acceptanceCriteria:
  - "Scratch ruleset proof shows block without the mark, allow with it, and block after a push to the lower PR"
  - "Ruleset 15662432 requires stack-verified from integration 15368 alongside the 16 existing checks"
  - "Scratch ruleset, branch and PRs are deleted"
priority: "medium"
tags:
  - "ci"
  - "stacked-prs"
  - "operator"
  - "admin"
blockedBy:
  - "f353ef02-1c33-47e3-a34e-8336a399407f"
---
