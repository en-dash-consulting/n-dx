---
id: "919b0e78-cc53-409f-9b65-d7468f85c311"
type: "task"
title: "The changeset checks fail when ci.yml stops passing their env vars, and the e2e test pins the exports"
slug: "the-changeset-checks-fail-when-ci-yml"
description: "Severity medium, verdict should-fix (adversarial review of PR #1108). Failure: scripts/changeset-pr-checks.mjs envPaths() reads an unset variable as empty, so if the 'export CHANGESET_EDITED' line is dropped from ci.yml's 'Forbid edits to existing changesets' step, no-changeset-edits answers 'edits no changeset' and passes every PR; if 'export CHANGESET_ADDED CHANGESET_DELETED' is dropped from 'Validate changesets', is-version-pr never matches and the Version Packages PR fails again. tests/e2e/ci-changeset-checks.test.js does not notice either: its needles are 'git diff', '--diff-filter=MR', 'origin/main...HEAD', 'no-changeset-edits' and 'is-version-pr', none of them the export. Fix: each command exits 2 with a usage error naming the variable when a variable it reads is undefined (an empty string is valid: no paths); add the export lines to the e2e needles, with a mutation test proving a copy without them is rejected; unit-test the undefined-variable exit."
acceptanceCriteria:
  - "no-changeset-edits exits 2 and names CHANGESET_EDITED when that variable is undefined; an empty value still exits 0"
  - "is-version-pr exits 2 and names the missing variable when CHANGESET_ADDED or CHANGESET_DELETED is undefined"
  - "tests/e2e/ci-changeset-checks.test.js rejects a ci.yml copy with either export line removed (mutation test)"
  - "tests/unit/changeset-pr-checks.test.js and tests/e2e/ci-changeset-checks.test.js pass"
priority: "medium"
source: "ndx-adversarial-review"
---
