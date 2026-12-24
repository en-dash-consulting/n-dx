---
id: "37e44841-8380-43d0-bd03-7172e5e094ff"
type: "task"
title: "A changeset:edit-ok label lets a pull request edit or delete changesets already on main"
slug: "a-changeset-edit-ok-label-lets-a-pull"
description: "The user chose an opt-out label. Without it the guards block legitimate work: PR #1160 edited 8 pending changesets to rewrite the 1.0.0 notes, and reverting a feature whose changeset is pending deletes it (3901c045b, 8fc01067e). Design: label 'changeset:edit-ok'. Under pull_request, 'Forbid edits to existing changesets' and 'Forbid deleting changesets outside the version PR' still list the files, but when the PR carries the label they print a ::notice:: naming the files and the label and exit 0. Read the label in the workflow as a boolean env, e.g. CHANGESET_EDIT_OK: ${{ contains(github.event.pull_request.labels.*.name, 'changeset:edit-ok') }}; never interpolate label or PR text into the shell. CI runs on the 'labeled' event for ci:run, whose payload carries the PR's current labels, so the opt-out label must be on the PR when ci:run is added; say so in the step comment and the message. merge_group carries no labels, so gate the edit guard to pull_request like the deletion guard (the PR's own run already enforced it and required checks must pass before the queue); push to main has an empty diff. The guard failure messages name the label as the deliberate way out. Update .claude/skills/ndx-release-notes/SKILL.md: add a new changeset; edit, rename or delete one on main only deliberately, with the changeset:edit-ok label (rewording notes before a release, reverting a feature). Re-record the prompt-token baseline if the skill grows (node scripts/prompt-census.mjs --write needs a clean tree: commit everything else first). Do not create the label on GitHub; the operator does."
acceptanceCriteria:
  - "Under pull_request with changeset:edit-ok, a PR that modifies, renames or deletes a changeset on main passes both guards and the log names the files and the label"
  - "Without the label both guards still fail and their messages name changeset:edit-ok as the way out"
  - "Both guards run only under pull_request; the e2e test rejects a ci.yml copy that runs either outside pull_request or interpolates label text into run:"
  - "The ndx-release-notes skill documents the label, and tests/e2e/prompt-census.test.js passes"
priority: "high"
source: "pr-review"
---
