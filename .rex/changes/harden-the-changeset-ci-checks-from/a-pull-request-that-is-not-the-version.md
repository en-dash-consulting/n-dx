---
id: "d01b2c86-1d21-447c-8ad9-c6931d65abc1"
type: "task"
title: "A pull request that is not the version PR fails when it deletes a changeset already on main"
slug: "a-pull-request-that-is-not-the-version"
description: "Severity low, verdict should-fix (adversarial review of PR #1108). Failure: 'Forbid edits to existing changesets' passes every deletion, and changeset status passes while any changeset remains, so a normal PR (for example a bad merge resolution) can delete another PR's pending changeset and its release note is lost without a signal; reproduced in a scratch repo. No ordinary PR needs to delete one: editing is already forbidden, and a malformed changeset never reaches main because Validate changesets fails its own PR. Fix: under pull_request only, the guard also fails a PR that deletes a changeset on main unless classifyVersionPr says it is the version PR (deletes at least one, adds none, leaves none), naming the files. Do NOT apply the deletion rule under merge_group: there HEAD holds every earlier queue entry, so a normal PR queued behind the version PR would see the version PR's deletions and fail. Push to main has an empty diff. Keep the pure-function split: git runs in the ci.yml step, the script spawns nothing."
acceptanceCriteria:
  - "Under pull_request, a branch that deletes a changeset on main and is not the version PR fails the guard with a message naming each deleted file"
  - "The version PR (deletes at least one, adds none, leaves none) still passes the guard"
  - "Under merge_group and push the guard does not apply the deletion rule"
  - "Unit tests cover the deletion verdict, and the e2e test rejects a ci.yml copy that applies the deletion rule outside pull_request"
priority: "low"
source: "ndx-adversarial-review"
---
