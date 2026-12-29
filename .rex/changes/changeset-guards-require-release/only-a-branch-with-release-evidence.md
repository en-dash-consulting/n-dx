---
id: "c45808d3-f41c-4432-aeb1-ead27e92297b"
type: "task"
title: "Only a branch with release evidence counts as the Changesets version PR"
slug: "only-a-branch-with-release-evidence"
description: "Must-fix (PR #1108 review, scripts/changeset-pr-checks.mjs:57): classifyVersionPr({added:[], deleted:['.changeset/x.md'], remaining:[]}) returns versionPr=true, so an ordinary PR that removes the last pending changeset skips 'changeset status' in Validate changesets and passes the deletion guard, even when it changes publishable packages. Fix: also require release evidence in the branch's diff against origin/main: at least one packages/*/package.json whose \"version\" value changed, and for every such package a changed packages/<pkg>/CHANGELOG.md. ci.yml computes the evidence with git (for example 'git -c core.quotePath=false diff --name-only origin/main...HEAD' for the CHANGELOG paths and a version-line diff of each changed package.json) and exports it in new env vars; the script stays pure, spawns nothing, and exits 2 when a variable it reads is unset (same rule as the existing ones). Every step that calls is-version-pr or the deletion guard exports the new vars. Keep it working under pull_request and merge_group (fetch-depth 0). Real version commit for a fixture: 9e75e3f03 (chore: version packages #1054) against its parent."
acceptanceCriteria:
  - "classifyVersionPr returns versionPr=false for a branch that deletes the last changeset but bumps no package version (reason names the missing evidence)"
  - "classifyVersionPr returns versionPr=true for the 0.10.5 release shape: 147 consumed, none added or left, versions bumped with matching CHANGELOG changes"
  - "A package.json version bump without its CHANGELOG change is not release evidence"
  - "Unit tests cover an ordinary deletion and a genuine release; the e2e test rejects a ci.yml copy where a step calling is-version-pr or no-changeset-deletions stops exporting the evidence vars, and covers the merge_group path (no pull_request gate on Validate changesets)"
priority: "high"
source: "pr-review"
---
